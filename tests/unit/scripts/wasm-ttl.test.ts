import {
  Account,
  Keypair,
  Networks,
  SorobanDataBuilder,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import {
  ExtendTtlTimeoutError,
  codeKey,
  extendCodeToMax,
  maxExtendTo,
} from "../../../scripts/wasm-ttl";

const HASH = "ab".repeat(32);
const MAX_ENTRY_TTL = 3_110_400;
const LATEST = 6_000_000;
const kp = Keypair.random();

function archivalEntry() {
  return {
    val: {
      configSetting: () => ({
        stateArchivalSettings: () => ({ maxEntryTtl: () => MAX_ENTRY_TTL }),
      }),
    },
  };
}

/** A fake RPC server: getLedgerEntries answers the config-setting key with the
 *  archival settings and the code key with `codeLiveUntil` (null = absent). */
function fakeServer(codeLiveUntil: (call: number) => number | null) {
  let codeReads = 0;
  const sent: string[] = [];
  const server = {
    getLedgerEntries: vi.fn(async (key: xdr.LedgerKey) => {
      if (key.switch() === xdr.LedgerEntryType.configSetting())
        return { entries: [archivalEntry()] };
      const live = codeLiveUntil(codeReads++);
      return { entries: live === null ? [] : [{ liveUntilLedgerSeq: live }] };
    }),
    getLatestLedger: vi.fn(async () => ({ sequence: LATEST })),
    getAccount: vi.fn(async () => new Account(kp.publicKey(), "100")),
    simulateTransaction: vi.fn(async () => ({
      id: "1",
      latestLedger: LATEST,
      events: [],
      _parsed: true,
      minResourceFee: "1000",
      transactionData: new SorobanDataBuilder().setReadOnly([codeKey(HASH)]).setResourceFee(1000),
    })),
    sendTransaction: vi.fn(async (tx: { toXDR(): string; hash(): Buffer }) => {
      sent.push(tx.toXDR());
      return { status: "PENDING", hash: tx.hash().toString("hex") };
    }),
    getTransaction: vi.fn(async () => ({ status: rpc.Api.GetTransactionStatus.SUCCESS })),
  };
  return { server: server as unknown as rpc.Server, sent, raw: server };
}

describe("wasm-ttl", () => {
  it("caps extendTo one ledger below the network's maxEntryTtl", async () => {
    const { server } = fakeServer(() => 0);
    await expect(maxExtendTo(server)).resolves.toBe(MAX_ENTRY_TTL - 1);
  });

  it("extends a freshly uploaded code entry to the maximum", async () => {
    const before = LATEST + 120_960; // fresh upload: minimum persistent TTL
    const after = LATEST + MAX_ENTRY_TTL - 1;
    const { server, sent } = fakeServer((call) => (call === 0 ? before : after));

    const result = await extendCodeToMax(server, kp, Networks.TESTNET, HASH);

    expect(result).toMatchObject({ status: "extended", before, after });
    expect(sent).toHaveLength(1);
    const tx = TransactionBuilder.fromXDR(sent[0]!, Networks.TESTNET);
    if (!("operations" in tx)) throw new Error("expected a plain transaction");
    expect(tx.operations).toHaveLength(1);
    const op = tx.operations[0]!;
    expect(op.type).toBe("extendFootprintTtl");
    if (op.type !== "extendFootprintTtl") throw new Error("unexpected operation");
    expect(op.extendTo).toBe(MAX_ENTRY_TTL - 1);
    const readOnly = tx
      .toEnvelope()
      .v1()
      .tx()
      .ext()
      .sorobanData()
      .resources()
      .footprint()
      .readOnly();
    expect(readOnly.map((k) => k.toXDR("hex"))).toEqual([codeKey(HASH).toXDR("hex")]);
  });

  it("skips an entry that already lives to the maximum", async () => {
    const { server, raw } = fakeServer(() => LATEST + MAX_ENTRY_TTL);
    await expect(extendCodeToMax(server, kp, Networks.TESTNET, HASH)).resolves.toEqual({
      status: "skipped",
      before: LATEST + MAX_ENTRY_TTL,
    });
    expect(raw.sendTransaction).not.toHaveBeenCalled();
  });

  it("reports a missing code entry without submitting", async () => {
    const { server, raw } = fakeServer(() => null);
    await expect(extendCodeToMax(server, kp, Networks.TESTNET, HASH)).resolves.toEqual({
      status: "missing",
    });
    expect(raw.sendTransaction).not.toHaveBeenCalled();
  });

  it("skips exactly at the target and extends one ledger below it", async () => {
    const target = LATEST + MAX_ENTRY_TTL - 1;

    const atTarget = fakeServer(() => target);
    await expect(
      extendCodeToMax(atTarget.server, kp, Networks.TESTNET, HASH),
    ).resolves.toMatchObject({ status: "skipped" });
    expect(atTarget.raw.sendTransaction).not.toHaveBeenCalled();

    const below = fakeServer((call) => (call === 0 ? target - 1 : target));
    await expect(extendCodeToMax(below.server, kp, Networks.TESTNET, HASH)).resolves.toMatchObject({
      status: "extended",
      before: target - 1,
    });
    expect(below.raw.sendTransaction).toHaveBeenCalledTimes(1);
  });

  it("reports the assembled fee before sending", async () => {
    const { server, raw } = fakeServer((call) => (call === 0 ? LATEST + 1 : LATEST + 2));
    const fees: string[] = [];
    await extendCodeToMax(server, kp, Networks.TESTNET, HASH, (fee) => {
      expect(raw.sendTransaction).not.toHaveBeenCalled();
      fees.push(fee);
    });
    expect(fees).toHaveLength(1);
    expect(BigInt(fees[0]!)).toBeGreaterThan(1000n); // base fee + simulated resource fee
  });

  it("raises a distinct error when confirmation times out", async () => {
    vi.useFakeTimers();
    try {
      const { server, raw } = fakeServer(() => LATEST + 1);
      raw.getTransaction.mockResolvedValue({ status: rpc.Api.GetTransactionStatus.NOT_FOUND });
      const pending = extendCodeToMax(server, kp, Networks.TESTNET, HASH);
      const assertion = expect(pending).rejects.toBeInstanceOf(ExtendTtlTimeoutError);
      await vi.runAllTimersAsync();
      await assertion;
      expect(raw.getTransaction).toHaveBeenCalledTimes(20);
    } finally {
      vi.useRealTimers();
    }
  });

  it("surfaces a failed extension", async () => {
    const { server, raw } = fakeServer(() => LATEST + 120_960);
    raw.getTransaction.mockResolvedValueOnce({ status: rpc.Api.GetTransactionStatus.FAILED });
    await expect(extendCodeToMax(server, kp, Networks.TESTNET, HASH)).rejects.toThrow(
      /transaction failed/,
    );
  });
});
