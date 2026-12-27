import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WalletKit } from "@/components/deploy/wallet-kit";
import { LanternModule } from "@/components/deploy/lantern-module";
import { connectSelectedWallet } from "@/components/deploy/selected-wallet-connection";
import { selectWallet } from "@/components/deploy/select-wallet";
import { friendlyError } from "@/lib/friendly-error";
import { signWithRecovery, type SigningAttempt } from "@/lib/wallet-signing-recovery";

// The real connection and Lantern module over made-up extensions; not real-wallet acceptance.
vi.mock("@/components/deploy/select-wallet", () => ({ selectWallet: vi.fn() }));
const signer = Keypair.random();
const A = signer.publicKey();
const B = Keypair.random().publicKey();
type WalletId = "freighter" | "lantern";
const wallets = ["freighter", "lantern"] as const;
/** The same refusal as each extension's own API reports it. */
const refusal = (id: WalletId) =>
  id === "freighter" ? { code: -4, message: "The user rejected" } : { code: "user_rejected" };
const locked = (id: WalletId) =>
  id === "freighter" ? { code: -3, message: "not allowed" } : { code: "internal" };

beforeEach(() => vi.stubGlobal("window", new EventTarget()));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fixture(id: WalletId) {
  const xdr = new TransactionBuilder(new Account(A, "1"), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.payment({ destination: B, amount: "1", asset: Asset.native() }))
    .setTimeout(180)
    .build()
    .toXDR();
  const answer = async () => ({ address: A });
  const read = vi.fn<() => Promise<{ address: string }>>(answer);
  const network = vi.fn(async () => ({ network: "TESTNET", networkPassphrase: Networks.TESTNET }));
  const sign = vi.fn(async (unsigned: string) => {
    const tx = TransactionBuilder.fromXDR(unsigned, Networks.TESTNET);
    tx.sign(signer);
    return { signedTxXdr: tx.toXDR(), signerAddress: A };
  });
  const provider = {
    isLantern: true,
    apiVersion: 1,
    isConnected: async () => ({ isConnected: true, apiVersion: 1 }),
    requestAccess: () => read(),
    getAddress: () => read(),
    getNetwork: network,
    signTransaction: sign,
    on: () => {},
    off: () => {},
  };
  Object.assign(window, { self: window, top: window, lantern: provider });
  const lantern = id === "lantern" ? new LanternModule("testnet") : undefined;
  const kit = Object.assign(
    lantern
      ? {
          getAddress: (options?: object) => lantern.getAddress(options),
          getNetwork: () => lantern.getNetwork(),
          signTransaction: (...args: Parameters<LanternModule["signTransaction"]>) =>
            lantern.signTransaction(...args),
        }
      : { getAddress: () => read(), getNetwork: network, signTransaction: sign },
    { setWallet: () => {} },
  );
  let record: SigningAttempt | null = null;
  const controller = new AbortController();
  const save = vi.fn((attempt: SigningAttempt) => {
    record = attempt;
  });
  const connect = async () => {
    vi.mocked(selectWallet).mockResolvedValueOnce({ id, name: id } as never);
    return (await connectSelectedWallet(
      { kit, lantern } as unknown as WalletKit,
      "testnet",
      controller.signal,
    ))!;
  };
  const run = (connection: Awaited<ReturnType<typeof connect>>) =>
    signWithRecovery({
      network: "testnet",
      xdr,
      address: A,
      networkPassphrase: Networks.TESTNET,
      check: () => controller.signal.throwIfAborted(),
      confirmAccount: connection.confirmAccount,
      save,
      read: () => record,
      clearRejected: () => {
        record = null;
      },
      sign: () =>
        connection.signTransaction(xdr, { address: A, networkPassphrase: Networks.TESTNET }),
    });
  /** Run `change` in the gap between the check and the request. */
  const onSave = (change: () => void) =>
    save.mockImplementationOnce((attempt) => {
      record = attempt;
      change();
    });
  return {
    answer,
    read,
    network,
    sign,
    save,
    onSave,
    connect,
    run,
    controller,
    record: () => record,
  };
}
const other = async () => ({ address: B });

describe.each(wallets)("%s account changes around signing (#1384)", (id) => {
  it("saves nothing when it changed before the check, and signs again at once", async () => {
    const f = fixture(id);
    const connection = await f.connect();
    f.read.mockImplementation(other);
    await expect(f.run(connection)).rejects.toThrow(/account changed/);
    expect(f.save).not.toHaveBeenCalled();
    expect(f.sign).not.toHaveBeenCalled();
    f.read.mockImplementation(f.answer);
    // A changed account ends Lantern's grant, so it needs a new connection.
    await f.run(id === "lantern" ? await f.connect() : connection);
    expect(f.sign).toHaveBeenCalledOnce();
  });

  it("releases the record when it changes between the check and the request", async () => {
    const f = fixture(id);
    const connection = await f.connect();
    f.onSave(() => f.read.mockImplementation(other));
    await expect(f.run(connection)).rejects.toThrow(/account changed/);
    expect(f.save).toHaveBeenCalledOnce();
    expect(f.sign).not.toHaveBeenCalled();
    expect(f.record()).toBeNull();
  });

  it.each(["account", "network", "lost", "refused account read", "refused network read"])(
    "keeps the record once asked: %s",
    async (change) => {
      const f = fixture(id);
      const connection = await f.connect();
      const signed = f.sign.getMockImplementation()!;
      f.sign.mockImplementation(async (xdr) => {
        const result = await signed(xdr);
        if (change === "account") f.read.mockImplementation(other);
        if (change === "network")
          f.network.mockResolvedValue({ network: "PUBLIC", networkPassphrase: Networks.PUBLIC });
        if (change === "lost") throw new Error("connection lost");
        if (change === "refused account read") f.read.mockRejectedValue(refusal(id));
        if (change === "refused network read") f.network.mockRejectedValue(refusal(id));
        return result;
      });
      await expect(f.run(connection)).rejects.toThrow();
      expect(f.sign).toHaveBeenCalledOnce();
      expect(f.record()).toMatchObject({ phase: "signing" });
    },
  );

  it("still releases the record when the wallet itself refuses", async () => {
    const f = fixture(id);
    const connection = await f.connect();
    f.sign.mockRejectedValue(refusal(id));
    await expect(f.run(connection)).rejects.toBeTruthy();
    expect(f.record()).toBeNull();
  });

  it.each(["locked", "silent"])("saves nothing when it is %s", async (state) => {
    const f = fixture(id);
    const connection = await f.connect();
    vi.useFakeTimers();
    if (state === "locked") f.read.mockRejectedValue(locked(id));
    else f.read.mockReturnValue(new Promise(() => {}));
    const outcome = f.run(connection).catch((error: Error) => error);
    await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(5_000);
    // The screens show either the error's own message or its friendly text.
    const text =
      id === "lantern"
        ? "Lantern didn’t confirm its account. Unlock it and connect again. No signature was requested."
        : "Freighter didn’t confirm its account. Unlock it and try again, or connect again. No signature was requested.";
    const error = (await outcome) as Error;
    expect([error.message, friendlyError(error).message]).toEqual([text, text]);
    expect(f.save).not.toHaveBeenCalled();
    expect(f.sign).not.toHaveBeenCalled();
  });

  it("never asks after giving up on a slow answer, and releases the record", async () => {
    const f = fixture(id);
    const connection = await f.connect();
    let late!: (value: { address: string }) => void;
    vi.useFakeTimers();
    f.onSave(() => f.read.mockReturnValueOnce(new Promise((resolve) => (late = resolve))));
    const outcome = f.run(connection).catch((error: Error) => error);
    await vi.waitFor(() => expect(late).toBeDefined());
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await outcome).toBeInstanceOf(Error);
    late({ address: A });
    await vi.advanceTimersByTimeAsync(100);
    expect(f.sign).not.toHaveBeenCalled();
    expect(f.record()).toBeNull();
  });

  it("leaves everything as it was when the attempt ends during either read", async () => {
    const first = fixture(id);
    const connection = await first.connect();
    first.read.mockImplementation(async () => {
      first.controller.abort();
      return { address: B };
    });
    await expect(first.run(connection)).rejects.toThrow();
    expect(first.save).not.toHaveBeenCalled();
    const second = fixture(id);
    const held = await second.connect();
    second.onSave(() =>
      second.read.mockImplementation(async () => {
        second.controller.abort();
        return { address: B };
      }),
    );
    await expect(second.run(held)).rejects.toThrow();
    expect(second.sign).not.toHaveBeenCalled();
    expect(second.record()).toMatchObject({ phase: "signing" });
  });
});

it("releases the record when only Lantern's own last check sees the change", async () => {
  const f = fixture("lantern");
  const connection = await f.connect();
  f.onSave(() => f.read.mockImplementationOnce(f.answer).mockImplementation(other));
  await expect(f.run(connection)).rejects.toMatchObject({ code: "LANTERN_WRONG_ACCOUNT" });
  expect(f.sign).not.toHaveBeenCalled();
  expect(f.record()).toBeNull();
});

it.each([
  ["timeout", "Lantern didn’t confirm its account. Unlock it and connect again."],
  ["connection_lost", "Lantern didn’t confirm its account. Unlock it and connect again."],
  ["internal", "Lantern didn’t confirm its account. Unlock it and connect again."],
  ["user_rejected", "Lantern didn’t confirm its account. Unlock it and connect again."],
  [
    "not_allowed",
    "Connect Lantern on TESTNET, or enable websites in Lantern Settings, then reconnect.",
  ],
  [
    "account_mismatch",
    "The Lantern account changed. Reconnect the intended account before signing.",
  ],
])("says no signature was requested when Lantern's last check fails: %s", async (code, reason) => {
  const f = fixture("lantern");
  const connection = await f.connect();
  f.onSave(() => f.read.mockImplementationOnce(f.answer).mockRejectedValue({ code }));
  const error = (await f.run(connection).catch((e: unknown) => e)) as Error;
  const text = `${reason} No signature was requested.`;
  expect([error.message, friendlyError(error).message]).toEqual([text, text]);
  expect(f.sign).not.toHaveBeenCalled();
  expect(f.record()).toBeNull();
});

it.each([
  ["timeout", /outcome is unknown; check the transaction status/],
  ["connection_lost", /outcome is unknown; check the transaction status/],
  ["internal", /Check any pending transaction before signing again/],
])("still calls the outcome unknown once Lantern was asked: %s", async (code, text) => {
  for (const failing of ["request", "read after signing"]) {
    const f = fixture("lantern");
    const connection = await f.connect();
    if (failing === "request") f.sign.mockRejectedValue({ code });
    else {
      const signed = f.sign.getMockImplementation()!;
      f.sign.mockImplementation(async (xdr) => {
        f.read.mockRejectedValue({ code });
        return signed(xdr);
      });
    }
    const error = (await f.run(connection).catch((e: unknown) => e)) as Error;
    expect(error.message).toMatch(text);
    expect(friendlyError(error).message).toMatch(text);
    expect(`${error.message} ${friendlyError(error).message}`).not.toContain("No signature");
    expect(f.sign).toHaveBeenCalledOnce();
    expect(f.record()).toMatchObject({ phase: "signing" });
  }
});
