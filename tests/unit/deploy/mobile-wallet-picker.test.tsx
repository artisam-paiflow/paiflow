import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WalletKit } from "@/components/deploy/wallet-kit";
import { connectSelectedWallet } from "@/components/deploy/selected-wallet-connection";

vi.mock("@/lib/stellar/wallet-signature", () => ({
  assertWalletNetwork: vi.fn(),
  assertSignedWalletTransaction: vi.fn(),
}));

const address = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const options = { address, networkPassphrase: "Test SDF Network ; September 2015" };
const DEEPLINK = "WALLETCONNECT_DEEPLINK_CHOICE";
let open: ReturnType<typeof vi.spyOn>;
let controller: AbortController;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function fixture(expiresIn = 300) {
  const uri = `wc:pairing@2?expiryTimestamp=${Math.floor(Date.now() / 1000) + expiresIn}&symKey=k`;
  const session = {
    topic: "approved",
    expiry: Date.now() / 1000 + 3600,
    namespaces: {
      stellar: { accounts: [`stellar:testnet:${address}`], methods: ["stellar_signXDR"] },
    },
  };
  const approval = deferred<typeof session>();
  const sessions: (typeof session)[] = [];
  const client = {
    session: { values: sessions },
    connect: vi.fn(async () => ({ uri, approval: () => approval.promise })),
    disconnect: vi.fn(async () => {}),
    request: vi.fn(),
  };
  const listeners = new Set<(state: { open: boolean }) => void>();
  const modal = {
    subscribeModal: vi.fn((listener: (state: { open: boolean }) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    openModal: vi.fn(async () => listeners.forEach((listener) => listener({ open: true }))),
    closeModal: vi.fn(),
  };
  const kit = { openModal: vi.fn() };
  const shared = { kit, client, modal, module: {}, mobile: true } as unknown as WalletKit;
  const approve = async () => {
    sessions.push(session);
    await act(async () => approval.resolve(session));
  };
  const closeOther = () => listeners.forEach((listener) => listener({ open: false }));
  return { shared, client, modal, kit, uri, approve, closeOther };
}
async function start(f: ReturnType<typeof fixture>) {
  let result!: ReturnType<typeof connectSelectedWallet>;
  await act(async () => {
    result = connectSelectedWallet(f.shared, "testnet", controller.signal);
    void result.catch(() => {});
  });
  // Wrapped: an async function would otherwise wait for the connection itself.
  return { result };
}
const tap = (name: RegExp | string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

beforeEach(() => {
  localStorage.clear();
  controller = new AbortController();
  open = vi.spyOn(window, "open").mockImplementation(() => null);
});
afterEach(async () => {
  await act(async () => controller.abort());
  cleanup();
  vi.restoreAllMocks();
});

describe("phone wallet connection on shared signing surfaces", () => {
  it("names the wallets and opens Freighter through its own link in the tap itself", async () => {
    localStorage.setItem(DEEPLINK, JSON.stringify({ href: "wc:", name: "" }));
    const f = fixture();
    const { result } = await start(f);
    expect(f.kit.openModal).not.toHaveBeenCalled();
    expect(f.modal.openModal).not.toHaveBeenCalled();
    for (const name of ["Freighter", "LOBSTR", "xBull"])
      expect(screen.getByRole("button", { name })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Freighter" }));
    // Checked before anything can be awaited: Android ignores a later navigation.
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![0]).toBe(
      `freighterwallet://wc-redirect/wc?uri=${encodeURIComponent(f.uri)}`,
    );
    expect(open.mock.calls[0]![1]).toBe("_self");
    expect(localStorage.getItem(DEEPLINK)).toBeNull();

    await f.approve();
    expect(await result).toMatchObject({ address, walletId: "freighter" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers the way back to the wallet while it holds the request", async () => {
    const f = fixture();
    const { result } = await start(f);
    await tap("Freighter");
    await f.approve();
    const connection = (await result)!;
    const signing = deferred<{ signedXDR: string }>();
    f.client.request.mockReturnValue(signing.promise);
    localStorage.setItem(DEEPLINK, JSON.stringify({ href: "wc:", name: "" }));
    let signed!: ReturnType<typeof connection.signTransaction>;
    await act(async () => {
      signed = connection.signTransaction("unsigned", options);
    });
    expect(localStorage.getItem(DEEPLINK)).toBeNull();
    open.mockClear();
    await tap(/open freighter to sign/i);
    expect(open).toHaveBeenCalledWith(
      "freighterwallet://wc-redirect",
      "_self",
      "noreferrer noopener",
    );
    await act(async () => signing.resolve({ signedXDR: "signed" }));
    expect(await signed).toEqual({ signedTxXdr: "signed" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("hides the signing prompt without cancelling the request", async () => {
    const f = fixture();
    const { result } = await start(f);
    await tap("Freighter");
    await f.approve();
    const signing = deferred<{ signedXDR: string }>();
    f.client.request.mockReturnValue(signing.promise);
    const connection = (await result)!;
    let signed!: ReturnType<typeof connection.signTransaction>;
    await act(async () => {
      signed = connection.signTransaction("unsigned", options);
    });
    await tap("Hide");
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => signing.resolve({ signedXDR: "signed" }));
    expect(await signed).toEqual({ signedTxXdr: "signed" });
  });

  it.each(["Cancel", "Escape"])("ends cleanly on %s and drops a late approval", async (how) => {
    const f = fixture();
    const { result } = await start(f);
    if (how === "Cancel") await tap("Cancel");
    else
      await act(async () => {
        fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      });
    expect(await result).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    await f.approve();
    expect(f.client.disconnect).toHaveBeenCalledWith(
      expect.objectContaining({ topic: "approved" }),
    );
  });

  it("closes when the action behind it is abandoned", async () => {
    const f = fixture();
    const { result } = await start(f);
    await act(async () => controller.abort());
    await expect(result).rejects.toThrow();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not hand a wallet an expired connection request", async () => {
    const f = fixture(10);
    await start(f);
    await tap("Freighter");
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Connection request expired" })).toBeTruthy();
  });

  it("keeps WalletConnect's own sheet for other wallets and QR codes", async () => {
    const f = fixture();
    const { result } = await start(f);
    await tap(/another wallet or qr code/i);
    expect(f.modal.openModal).toHaveBeenCalledWith({ uri: f.uri });
    expect(screen.queryByRole("dialog")).toBeNull();
    await f.approve();
    expect(await result).toMatchObject({ address, walletId: "wallet_connect" });
    expect(f.modal.closeModal).toHaveBeenCalled();
  });

  it("treats closing that sheet as a cancellation", async () => {
    const f = fixture();
    const { result } = await start(f);
    await tap(/another wallet or qr code/i);
    await act(async () => f.closeOther());
    expect(await result).toBeNull();
  });
});

describe("a wallet that refuses the connection, as Freighter does while starting (#1356)", () => {
  const REFUSED = { code: 5000, message: "User rejected." };
  const title = "Freighter didn’t accept the connection";
  const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
  function pairings() {
    const f = fixture();
    const made: {
      uri: string;
      ready: () => Promise<void>;
      fail: (error: unknown) => Promise<void>;
      approve: (topic: string, chain?: string) => Promise<void>;
      refuse: () => Promise<void>;
      expire: () => Promise<void>;
    }[] = [];
    f.client.connect.mockImplementation((() => {
      const uri = `wc:pairing${made.length}@2?expiryTimestamp=${Math.floor(Date.now() / 1000) + 300}`;
      const connected = deferred<unknown>();
      const approval = deferred<unknown>();
      made.push({
        uri,
        ready: () => act(async () => connected.resolve({ uri, approval: () => approval.promise })),
        fail: (error) => act(async () => connected.reject(error)),
        refuse: () => act(async () => approval.reject(REFUSED)),
        expire: () => act(async () => approval.reject({ code: 0, message: "Proposal expired" })),
        approve: (topic, chain = "stellar:testnet") =>
          act(async () => {
            const session = {
              topic,
              expiry: Date.now() / 1000 + 3600,
              namespaces: {
                stellar: { accounts: [`${chain}:${address}`], methods: ["stellar_signXDR"] },
              },
            };
            f.client.session.values.push(session);
            approval.resolve(session);
          }),
      });
      return connected.promise;
    }) as never);
    return { ...f, made };
  }
  async function refusedOnce() {
    const f = pairings();
    const { result } = await start(f);
    await f.made[0]!.ready();
    await tap("Freighter");
    open.mockClear();
    await f.made[0]!.refuse();
    return { f, result };
  }

  it("keeps a dialog, then opens the same wallet with a new pairing in the tap itself", async () => {
    const { f, result } = await refusedOnce();
    expect(screen.getByRole("dialog", { name: title }).textContent).toContain("Nothing was signed");
    expect(button("Try again").disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("Preparing");
    await f.made[1]!.ready();
    expect(screen.getByRole("status").textContent).toBe("Ready to open Freighter.");
    // Never without a tap.
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(button("Try again"));
    expect(open).toHaveBeenCalledExactlyOnceWith(
      `freighterwallet://wc-redirect/wc?uri=${encodeURIComponent(f.made[1]!.uri)}`,
      "_self",
      "noreferrer noopener",
    );
    await act(async () => {});
    expect(screen.getByRole("dialog", { name: "Waiting for Freighter…" })).toBeTruthy();
    await f.made[1]!.approve("second");
    expect(await result).toMatchObject({ address, walletId: "freighter" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(f.client.disconnect).not.toHaveBeenCalled();
  });

  it("offers it again after a second refusal", async () => {
    const { f, result } = await refusedOnce();
    await f.made[1]!.ready();
    await tap("Try again");
    await f.made[1]!.refuse();
    expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
    await f.made[2]!.ready();
    await tap("Try again");
    expect(open.mock.calls[1]![0]).toContain(encodeURIComponent(f.made[2]!.uri));
    await f.made[2]!.approve("third");
    expect(await result).toMatchObject({ address });
  });

  it.each(["while preparing", "when ready", "after trying again"])(
    "cancels cleanly %s and discards a late approval",
    async (when) => {
      const { f, result } = await refusedOnce();
      if (when !== "while preparing") await f.made[1]!.ready();
      if (when === "after trying again") await tap("Try again");
      await tap("Cancel");
      expect(await result).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
      if (when === "while preparing") await f.made[1]!.ready();
      await f.made[1]!.approve("late");
      expect(f.client.disconnect).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ topic: "late" }),
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      // The pairing is released for the next action.
      const next = await start(f);
      await f.made[2]!.ready();
      await tap("Cancel");
      expect(await next.result).toBeNull();
    },
  );

  it("closes when the action behind it is abandoned", async () => {
    const { result } = await refusedOnce();
    await act(async () => controller.abort());
    await expect(result).rejects.toThrow();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says so when a new pairing can't be made, and prepares another on request", async () => {
    const { f, result } = await refusedOnce();
    await f.made[1]!.fail(new Error("Failed to publish payload, please try again. id:1 tag:1100"));
    expect(screen.getByRole("status").textContent).toContain("Could not reach the wallet network");
    await tap("Prepare again");
    expect(open).not.toHaveBeenCalled();
    await f.made[2]!.ready();
    await tap("Try again");
    expect(open.mock.calls[0]![0]).toContain(encodeURIComponent(f.made[2]!.uri));
    await f.made[2]!.approve("third");
    expect(await result).toMatchObject({ address });
  });

  it("replaces a pairing that went stale instead of opening the wallet with it", async () => {
    const { f, result } = await refusedOnce();
    await f.made[1]!.ready();
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 280_000);
    await tap("Try again");
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("expired");
    expect(button("Try again").disabled).toBe(true);
    clock.mockRestore();
    await f.made[1]!.approve("stale");
    expect(f.client.disconnect).toHaveBeenCalledWith(expect.objectContaining({ topic: "stale" }));
    await f.made[2]!.ready();
    await tap("Try again");
    await f.made[2]!.approve("third");
    expect(await result).toMatchObject({ address });
  });

  it("offers the wallet again when it never answered", async () => {
    const f = pairings();
    const { result } = await start(f);
    await f.made[0]!.ready();
    await tap("Freighter");
    await f.made[0]!.expire();
    expect(screen.getByRole("dialog", { name: "No answer from Freighter yet" })).toBeTruthy();
    await f.made[1]!.ready();
    await tap("Try again");
    await f.made[1]!.approve("second");
    expect(await result).toMatchObject({ address });
  });

  it("prepares again by itself when the new pairing expires before the tap", async () => {
    const { f, result } = await refusedOnce();
    await f.made[1]!.ready();
    await f.made[1]!.expire();
    expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("expired");
    await f.made[2]!.ready();
    await tap("Try again");
    await f.made[2]!.approve("third");
    expect(await result).toMatchObject({ address });
  });

  it("ends with the real reason when the second try fails for another one", async () => {
    const { f, result } = await refusedOnce();
    await f.made[1]!.ready();
    await tap("Try again");
    await f.made[1]!.approve("wrong", "stellar:pubnet");
    await expect(result).rejects.toThrow("does not authorize");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("doesn't offer a wallet it can't open after a refusal through WalletConnect's sheet", async () => {
    const f = pairings();
    const { result } = await start(f);
    await f.made[0]!.ready();
    await tap(/another wallet or qr code/i);
    await f.made[0]!.refuse();
    await expect(result).rejects.toThrow("Nothing was signed");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(f.client.connect).toHaveBeenCalledOnce();
  });
});
