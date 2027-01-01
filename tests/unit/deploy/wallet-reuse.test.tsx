import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WalletKit } from "@/components/deploy/wallet-kit";
import { readSavedWallet, saveWallet, type SavedWallet } from "@/components/deploy/saved-wallet";
import { connectSelectedWallet } from "@/components/deploy/selected-wallet-connection";
import { classifyError } from "@/lib/analytics/classify-error";
import { friendlyError } from "@/lib/friendly-error";
import { LanternWalletError } from "@/lib/stellar/lantern-wallet-error";

const toast = vi.hoisted(() => ({ info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/stellar/wallet-signature", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/stellar/wallet-signature")>()),
  assertSignedWalletTransaction: vi.fn(),
}));

const A = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const B = "GAUF2ILE2UGAAFJZBUSICBTRMOL5TDGBZRXHYO4O5P5RMAPJ24YCV2XQ";
const TESTNET = "Test SDF Network ; September 2015";
const PUBLIC = "Public Global Stellar Network ; September 2015";
const signing = { address: A, networkPassphrase: TESTNET };
let controller: AbortController;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  controller = new AbortController();
});
afterEach(async () => {
  await act(async () => controller.abort());
  cleanup();
  vi.restoreAllMocks();
});
const connect = (shared: unknown, shown: SavedWallet | null, required?: string) =>
  connectSelectedWallet(shared as WalletKit, "testnet", controller.signal, { shown, required });
/** Start connecting and stop at whatever the user is asked. */
async function start(shared: unknown, shown: SavedWallet | null, required?: string) {
  let result!: ReturnType<typeof connect>;
  await act(async () => {
    result = connect(shared, shown, required);
    result.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  return { result };
}
const tap = (name: RegExp | string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

describe("reusing a WalletConnect connection", () => {
  const saved = { topic: "approved", walletId: "freighter", address: A };
  const session = (topic = "approved") => ({
    topic,
    expiry: Date.now() / 1000 + 3600,
    peer: { metadata: { name: "Freighter" } },
    namespaces: {
      stellar: { accounts: [`stellar:testnet:${A}`], methods: ["stellar_signXDR"] },
    },
  });
  function fixture(mobile = true) {
    const listeners = new Set<(event: object) => void>();
    const client = {
      session: { values: [session()] },
      // A new pairing never settles here; these tests stop at the question to the user.
      connect: vi.fn(async () => ({
        uri: "wc:new@2?symKey=k",
        approval: () => new Promise(() => {}),
      })),
      disconnect: vi.fn(async () => {}),
      request: vi.fn(async () => ({ signedXDR: "signed" })),
      on: (_name: string, listener: (event: object) => void) => listeners.add(listener),
      off: (_name: string, listener: (event: object) => void) => listeners.delete(listener),
    };
    const kit = { openModal: vi.fn(async () => {}), setWallet: vi.fn() };
    const modal = { subscribeModal: () => () => {}, openModal: vi.fn(), closeModal: vi.fn() };
    saveWallet("testnet", saved);
    return {
      shared: { kit, client, modal, module: {}, mobile },
      client,
      kit,
      listeners,
      sent: (xdr: string, topic = "approved") =>
        act(async () => {
          for (const listener of [...listeners]) listener({ topic, request: { params: { xdr } } });
        }),
    };
  }

  it.each(["phone", "desktop"])("signs again on a %s with no new connection", async (device) => {
    const f = fixture(device === "phone");
    const connection = (await (await start(f.shared, saved)).result)!;
    expect(connection).toMatchObject({ address: A, walletId: "freighter" });
    await act(async () => {
      expect(await connection.signTransaction("unsigned", signing)).toEqual({
        signedTxXdr: "signed",
      });
    });
    expect(f.client.request).toHaveBeenCalledExactlyOnceWith({
      topic: "approved",
      chainId: "stellar:testnet",
      request: { method: "stellar_signXDR", params: { xdr: "unsigned" } },
    });
    expect(f.client.connect).not.toHaveBeenCalled();
    expect(f.kit.openModal).not.toHaveBeenCalled();
  });

  it("offers the wallet app only once the request has been sent, and opens it in the tap", async () => {
    const f = fixture();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    let answer!: (value: { signedXDR: string }) => void;
    f.client.request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const connection = (await (await start(f.shared, saved)).result)!;
    let signed!: ReturnType<typeof connection.signTransaction>;
    await act(async () => {
      signed = connection.signTransaction("unsigned", signing);
    });
    const dialog = screen.getByRole("dialog", { name: "Approve in Freighter" });
    expect(dialog.textContent).toContain("Freighter GBBD47…FLA5");
    expect(screen.queryByRole("button", { name: /to sign/i })).toBeNull();
    await f.sent("another request");
    await f.sent("unsigned", "another topic");
    expect(screen.queryByRole("button", { name: /to sign/i })).toBeNull();
    await f.sent("unsigned");
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /open freighter to sign/i }));
    expect(open).toHaveBeenCalledOnce();
    // Only the screen that asks for advice in this dialog gets it.
    expect(dialog.textContent).not.toMatch(/nothing to approve/i);
    expect(connection.signingNote).toBeUndefined();
    await act(async () => answer({ signedXDR: "signed" }));
    await signed;
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(f.listeners.size).toBe(0);
  });

  it("offers Hide once the request is sent, or if sending is slow, and never loses the way back", async () => {
    const f = fixture();
    f.client.request.mockReturnValue(new Promise(() => {}));
    const connection = (await (await start(f.shared, saved)).result)!;
    vi.useFakeTimers();
    try {
      await act(async () => {
        connection.signTransaction("unsigned", signing).catch(() => {});
        await vi.advanceTimersByTimeAsync(100);
      });
      const hide = () => screen.getByRole("button", { name: "Hide" }) as HTMLButtonElement;
      expect(hide().disabled).toBe(true);
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.getByRole("dialog")).toBeTruthy();
      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      expect(screen.getByRole("dialog").textContent).toContain("taking longer than usual");
      await act(async () => fireEvent.click(hide()));
      expect(screen.queryByRole("dialog")).toBeNull();
      await f.sent("unsigned");
      expect(screen.getByRole("button", { name: /open freighter to sign/i })).toBeTruthy();
      expect(hide().disabled).toBe(false);
      await act(async () => fireEvent.click(hide()));
      await f.sent("unsigned");
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("points to the phone when the wallet was connected by QR code", async () => {
    const f = fixture(false);
    const qr = { ...saved, walletId: "wallet_connect" };
    saveWallet("testnet", qr);
    f.client.request.mockReturnValue(new Promise(() => {}));
    const connection = (await (await start(f.shared, qr)).result)!;
    await act(async () => {
      connection.signTransaction("unsigned", signing).catch(() => {});
    });
    await f.sent("unsigned");
    expect(screen.getByRole("dialog", { name: "Approve in your wallet app" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /open/i })).toBeNull();
  });

  it.each(["expired", "disconnected", "wrong network", "missing method", "changed account"])(
    "forgets a connection that is %s and asks to connect again",
    async (state) => {
      const f = fixture();
      const [live] = f.client.session.values;
      if (state === "expired") live!.expiry = Date.now() / 1000;
      // Same account and wallet name on another topic: it must not be picked up instead.
      if (state === "disconnected") f.client.session.values = [session("same-account")];
      if (state === "wrong network") live!.namespaces.stellar.accounts = [`stellar:pubnet:${A}`];
      if (state === "missing method") live!.namespaces.stellar.methods = ["stellar_signAndSubmit"];
      if (state === "changed account") live!.namespaces.stellar.accounts = [`stellar:testnet:${B}`];
      const { result } = await start(f.shared, saved);
      expect(toast.info).toHaveBeenCalledWith(
        "Your wallet connection ended. Connect again to continue.",
      );
      expect(readSavedWallet("testnet")).toBeNull();
      expect(f.client.connect).toHaveBeenCalledOnce();
      expect(screen.getByRole("dialog", { name: "Select Wallet" }).textContent).toContain(
        "Step 1 of 2: approve the connection, then come back here to sign.",
      );
      await tap("Cancel");
      expect(await result).toBeNull();
      expect(f.client.request).not.toHaveBeenCalled();
      // Only forgotten here; the wallet app keeps its connection.
      expect(f.client.disconnect).not.toHaveBeenCalled();
    },
  );

  it.each(["before", "during"])("refuses when the connection ends %s signing", async (when) => {
    const f = fixture();
    const connection = (await (await start(f.shared, saved)).result)!;
    const end = () => (f.client.session.values = []);
    if (when === "before") end();
    else
      f.client.request.mockImplementation(async () => {
        end();
        return { signedXDR: "signed" };
      });
    await act(async () => {
      await expect(connection.signTransaction("unsigned", signing)).rejects.toThrow(
        /ended or changed/,
      );
    });
    expect(f.client.request).toHaveBeenCalledTimes(when === "before" ? 0 : 1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks again when another tab forgot or replaced the wallet shown", async () => {
    const f = fixture();
    localStorage.clear();
    const forgotten = await start(f.shared, saved);
    await tap("Cancel");
    expect(await forgotten.result).toBeNull();
    const newer = { ...saved, topic: "newer", address: B };
    saveWallet("testnet", newer);
    await start(f.shared, saved);
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining("changed in another tab"));
    expect(readSavedWallet("testnet")).toEqual(newer);
    expect(f.client.connect).toHaveBeenCalledTimes(2);
  });

  it("keeps a connection this tab can't see because another tab made it", async () => {
    const f = fixture();
    const elsewhere = { ...saved, topic: "other-tab" };
    saveWallet("testnet", elsewhere);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "paiflow_mobile_wallet:testnet",
        newValue: JSON.stringify(elsewhere),
      }),
    );
    await start(f.shared, elsewhere);
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining("Reload this page"));
    expect(readSavedWallet("testnet")).toEqual(elsewhere);
  });

  it("never reuses a wallet the screen didn't show", async () => {
    const f = fixture();
    await start(f.shared, null);
    expect(screen.getByRole("dialog", { name: "Select Wallet" })).toBeTruthy();
    expect(f.client.connect).toHaveBeenCalledOnce();
  });

  it("refuses to finish something another account started", async () => {
    const f = fixture();
    const { result } = await start(f.shared, saved, B);
    await expect(result).rejects.toThrow(/GAUF2I…V2XQ.*Freighter is using GBBD47…FLA5/);
    expect(f.client.connect).not.toHaveBeenCalled();
    expect(readSavedWallet("testnet")).toEqual(saved);
  });
});

describe("reusing a browser extension", () => {
  const saved = { walletId: "freighter", address: A };
  function fixture(address = A, passphrase = TESTNET) {
    let picker: { onWalletSelected: (wallet: object) => void } | undefined;
    const kit = {
      openModal: vi.fn(async (options: typeof picker) => {
        picker = options;
      }),
      setWallet: vi.fn(),
      getAddress: vi.fn(async (_options?: object) => ({ address })),
      getNetwork: vi.fn(async () => ({ networkPassphrase: passphrase })),
      signTransaction: vi.fn(async (_xdr: string, _options: { address: string }) => ({
        signedTxXdr: "signed",
      })),
    };
    saveWallet("testnet", saved);
    return {
      shared: { kit, module: null, client: null, modal: null, mobile: false },
      kit,
      choose: (id: string) => act(async () => picker!.onWalletSelected({ id, name: id })),
    };
  }

  it("never signs with a first connection it could not check the network of", async () => {
    const { shared, kit, choose } = fixture();
    kit.getNetwork.mockRejectedValue(new Error("No network"));
    const { result } = await start(shared, null);
    await choose("freighter");
    await expect(result).rejects.toThrow("No network");
  });

  it("skips the picker and reads the current account and network", async () => {
    const { shared, kit } = fixture();
    const connection = (await (await start(shared, saved)).result)!;
    expect(kit.openModal).not.toHaveBeenCalled();
    expect(kit.getNetwork).toHaveBeenCalledOnce();
    expect(kit.getAddress.mock.calls).toEqual([[]]);
    expect(await connection.signTransaction("unsigned", signing)).toEqual({
      signedTxXdr: "signed",
    });
  });

  it("shows a changed account and signs with it only after the user agrees", async () => {
    const { shared, kit } = fixture(B);
    const { result } = await start(shared, saved);
    const dialog = screen.getByRole("dialog", { name: "Freighter account changed" });
    expect(dialog.textContent).toContain(A);
    expect(dialog.textContent).toContain(B);
    expect(readSavedWallet("testnet")).toEqual(saved);
    await tap(/continue with GAUF2I…V2XQ/i);
    const connection = (await result)!;
    expect(connection.address).toBe(B);
    expect(readSavedWallet("testnet")).toEqual({ walletId: "freighter", address: B });
    // Nothing the wallet was asked ever mentioned the saved account.
    await connection.signTransaction("unsigned", { ...signing, address: B });
    expect(
      JSON.stringify([kit.getAddress.mock.calls, kit.signTransaction.mock.calls]),
    ).not.toContain(A);
  });

  it("stops if the account changes again after the user agreed", async () => {
    const { shared, kit } = fixture(B);
    const { result } = await start(shared, saved);
    await tap(/continue with/i);
    const connection = (await result)!;
    kit.getAddress.mockResolvedValue({ address: A });
    await expect(
      connection.signTransaction("unsigned", { ...signing, address: B }),
    ).rejects.toThrow(/account changed/);
    expect(kit.signTransaction).not.toHaveBeenCalled();
  });

  it("cancels, or goes to the picker, when the user doesn't want the changed account", async () => {
    const { shared, kit, choose } = fixture(B);
    const first = await start(shared, saved);
    await tap("Cancel");
    expect(await first.result).toBeNull();
    expect(readSavedWallet("testnet")).toEqual(saved);
    const second = await start(shared, saved);
    await tap("Use another wallet");
    expect(readSavedWallet("testnet")).toBeNull();
    expect(kit.openModal).toHaveBeenCalledOnce();
    await choose("freighter");
    expect((await second.result)?.address).toBe(B);
  });

  it("falls back to the picker when the extension is missing, locked or refuses", async () => {
    const { shared, kit, choose } = fixture();
    kit.getAddress.mockRejectedValueOnce({ code: -1, message: "Freighter is not connected" });
    const { result } = await start(shared, saved);
    expect(readSavedWallet("testnet")).toBeNull();
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining("Freighter didn’t connect"));
    await choose("freighter");
    expect((await result)?.address).toBe(A);
    expect(readSavedWallet("testnet")).toEqual(saved);
  });

  it("asks to switch network, on the first connection as on a later one", async () => {
    const { shared, kit, choose } = fixture(A, PUBLIC);
    const { result } = await start(shared, saved);
    await expect(result).rejects.toThrow(
      /^Freighter is on another network. Switch it to testnet, then try again.$/,
    );
    expect(readSavedWallet("testnet")).toBeNull();
    expect(kit.openModal).not.toHaveBeenCalled();
    const first = await start(shared, null);
    await choose("freighter");
    await expect(first.result).rejects.toThrow(/^Freighter is on another network. Switch it to t/);
    // Not saved either, or the screen would offer a wallet that can't sign here.
    expect(readSavedWallet("testnet")).toBeNull();
    expect(kit.signTransaction).not.toHaveBeenCalled();
  });

  it.each<[string, string, unknown, RegExp]>([
    [
      "Freighter's own module after a refusal",
      "freighter",
      { code: -3, message: "Getting the address is not allowed, please request access first." },
      /^Freighter didn’t accept the connection. Nothing was signed./,
    ],
    [
      "a refusal by its code",
      "freighter",
      { code: -4, message: "The user rejected this request." },
      /^Freighter didn’t accept the connection/,
    ],
    [
      "Lantern's refusal",
      "lantern",
      new LanternWalletError("LANTERN_REJECTED"),
      /^Lantern didn’t accept the connection/,
    ],
    [
      "another failure, as it is",
      "freighter",
      { code: -1, message: "Freighter is not connected" },
      /^Freighter is not connected$/,
    ],
    [
      "Lantern's other failures, as they are",
      "lantern",
      new LanternWalletError("LANTERN_BUSY"),
      /^Lantern is handling another request/,
    ],
  ])("says in plain words why a first connection failed: %s", async (_name, id, error, text) => {
    const { shared, kit, choose } = fixture();
    localStorage.clear();
    kit.getAddress.mockRejectedValue(error);
    const { result } = await start(shared, null);
    await choose(id);
    const failure = await result.catch((e: unknown) => e);
    expect(friendlyError(failure).message).toMatch(text);
    if (text.source.includes("accept"))
      expect(classifyError(failure).errorClass).toBe("user_rejected");
    expect(readSavedWallet("testnet")).toBeNull();
  });

  it("refuses another account for an earlier transaction without offering to swap", async () => {
    const { shared } = fixture(B);
    const { result } = await start(shared, saved, A);
    await expect(result).rejects.toThrow(/Only the account that started this/);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not bring back a wallet forgotten elsewhere while it was being read", async () => {
    const { shared, kit } = fixture();
    kit.getNetwork.mockImplementation(async () => {
      localStorage.clear();
      return { networkPassphrase: TESTNET };
    });
    await (
      await start(shared, saved)
    ).result;
    expect(readSavedWallet("testnet")).toBeNull();
  });

  it("holds on to the Lantern grant it just read, and passes on its network error", async () => {
    const { shared, kit } = fixture();
    const lantern = { walletId: "lantern", address: A };
    let generation = 1;
    const withLantern = {
      ...shared,
      lantern: {
        get connectionGeneration() {
          return generation;
        },
        assertConnectionGeneration: (expected: number) => {
          if (expected !== generation) throw new Error("Lantern grant changed");
        },
      },
    };
    saveWallet("testnet", lantern);
    const connection = (await (await start(withLantern, lantern)).result)!;
    generation++;
    await expect(connection.signTransaction("unsigned", signing)).rejects.toThrow("grant changed");
    expect(kit.signTransaction).not.toHaveBeenCalled();
    kit.getAddress.mockRejectedValue(new LanternWalletError("LANTERN_WRONG_NETWORK"));
    const { result } = await start(withLantern, lantern);
    await expect(result).rejects.toThrow(/wrong network/);
    expect(readSavedWallet("testnet")).toBeNull();
  });
});
