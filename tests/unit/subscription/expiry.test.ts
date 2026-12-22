import { beforeEach, describe, expect, it, vi } from "vitest";
const server = vi.hoisted(() => ({
  getTransaction: vi.fn(),
  getLatestLedger: vi.fn(),
  getLedgers: vi.fn(),
}));
vi.mock("@/lib/stellar/client", () => ({ sorobanRpc: () => server }));
import {
  allowanceHasExpired,
  lookUpExpiry,
  readLatestLedger,
} from "@/lib/stellar/allowance-status";
const tx = { txHash: "a".repeat(64), maxTime: "1000", preparationLedger: 90 };
const notFound = {
  status: "NOT_FOUND",
  latestLedger: 100,
  latestLedgerCloseTime: "1001",
  oldestLedger: 80,
  oldestLedgerCloseTime: "800",
};
/** Each one makes the last lookup unable to prove expiry. */
const lacksCoverage = [
  { latestLedger: 89, latestLedgerCloseTime: "990" },
  { latestLedger: 99 },
  { latestLedgerCloseTime: "1000" },
  { oldestLedger: 91 },
  { oldestLedger: 101, oldestLedgerCloseTime: "1002" },
  { oldestLedgerCloseTime: "1500000" },
  { oldestLedgerCloseTime: "1001" },
  { latestLedger: undefined },
  { oldestLedger: undefined },
  { latestLedger: 100.5 },
  { oldestLedger: 0 },
  { latestLedgerCloseTime: undefined },
  { latestLedgerCloseTime: 1001 },
  { oldestLedgerCloseTime: "bad" },
  { oldestLedgerCloseTime: "" },
  { oldestLedgerCloseTime: 800 },
  { latestLedgerCloseTime: "18446744073709551616" },
];
beforeEach(() => {
  vi.resetAllMocks();
  server.getTransaction.mockResolvedValue(notFound);
  server.getLatestLedger.mockResolvedValue({ sequence: 100 });
  server.getLedgers.mockResolvedValue({ ledgers: [{ sequence: 100, ledgerCloseTime: "1001" }] });
});
describe("uncertain allowance expiration", () => {
  it("permits another approval only after ledger-time expiry and a final NOT_FOUND read", async () => {
    expect(await allowanceHasExpired(tx)).toBe(true);
    expect(server.getTransaction).toHaveBeenCalledTimes(2);
  });
  it.each(lacksCoverage)(
    "retains uncertainty when the final lookup lacks coverage: %j",
    async (metadata) => {
      server.getTransaction
        .mockResolvedValueOnce(notFound)
        .mockResolvedValueOnce({ ...notFound, ...metadata });
      await expect(allowanceHasExpired(tx)).rejects.toMatchObject({ code: "UPSTREAM_RPC" });
    },
  );
  it("retains uncertainty for legacy intents without a preparation ledger", async () => {
    await expect(
      allowanceHasExpired({ txHash: tx.txHash, maxTime: tx.maxTime }),
    ).rejects.toMatchObject({ code: "UPSTREAM_RPC" });
  });
  it("accepts coverage starting at the preparation ledger", async () => {
    server.getTransaction.mockResolvedValue({ ...notFound, oldestLedger: 90 });
    expect(await allowanceHasExpired(tx)).toBe(true);
  });
  it.each(["SUCCESS", "FAILED"])("does not call a %s transaction expired", async (status) => {
    server.getTransaction.mockResolvedValue({ status });
    expect(await allowanceHasExpired(tx)).toBe(false);
    expect(server.getLatestLedger).not.toHaveBeenCalled();
  });
  it.each(["999", "1000"])("retains protection at close time %s", async (time) => {
    server.getLedgers.mockResolvedValue({ ledgers: [{ sequence: 100, ledgerCloseTime: time }] });
    expect(await allowanceHasExpired(tx)).toBe(false);
  });
  it("handles confirmation arriving during the ledger read", async () => {
    server.getTransaction
      .mockResolvedValueOnce(notFound)
      .mockResolvedValueOnce({ status: "SUCCESS" });
    expect(await allowanceHasExpired(tx)).toBe(false);
  });
  it.each(
    [
      [],
      [{ sequence: 99, ledgerCloseTime: "1001" }],
      [{ sequence: 100, ledgerCloseTime: 1001 }],
      [{ sequence: 100, ledgerCloseTime: "bad" }],
      [{ sequence: 100, ledgerCloseTime: "18446744073709551616" }],
    ].map((ledgers) => ({ ledgers })),
  )("retains protection on malformed ledgers %j", async ({ ledgers }) => {
    server.getLedgers.mockResolvedValue({ ledgers });
    await expect(allowanceHasExpired(tx)).rejects.toMatchObject({ code: "UPSTREAM_RPC" });
  });
  it.each([0, -1, 1.1, NaN, 0x1_0000_0000])(
    "retains protection on invalid latest ledger %s",
    async (sequence) => {
      server.getLatestLedger.mockResolvedValue({ sequence });
      await expect(allowanceHasExpired(tx)).rejects.toMatchObject({ code: "UPSTREAM_RPC" });
    },
  );
  it.each(["getTransaction", "getLatestLedger", "getLedgers"] as const)(
    "retains protection if %s is unavailable",
    async (method) => {
      server[method].mockRejectedValue(new Error("SDK/RPC unavailable"));
      await expect(allowanceHasExpired(tx)).rejects.toMatchObject({ code: "UPSTREAM_RPC" });
    },
  );
});

/** The proof a batch uses: the ledger is read once, then one lookup a transaction. */
describe("expiry from one lookup, against a ledger read before it", () => {
  const closed = { sequence: 100, closeTime: 1001n };
  it("proves expiry with a single call", async () => {
    expect(await lookUpExpiry(tx, closed)).toEqual({ state: "EXPIRED" });
    expect(server.getTransaction).toHaveBeenCalledExactlyOnceWith(tx.txHash);
    expect(server.getLatestLedger).not.toHaveBeenCalled();
    expect(server.getLedgers).not.toHaveBeenCalled();
  });
  it.each(lacksCoverage)("proves nothing when the lookup lacks coverage: %j", async (metadata) => {
    server.getTransaction.mockResolvedValue({ ...notFound, ...metadata });
    await expect(lookUpExpiry(tx, closed)).rejects.toThrow();
  });
  it("proves nothing when the lookup's clock is behind the ledger read", async () => {
    await expect(lookUpExpiry(tx, { ...closed, closeTime: 1002n })).rejects.toThrow();
  });
  it("proves nothing from a history that starts after it ends", async () => {
    server.getTransaction.mockResolvedValue({ ...notFound, oldestLedger: 101 });
    await expect(lookUpExpiry({ ...tx, preparationLedger: 105 }, closed)).rejects.toThrow();
  });
  it("proves nothing without a preparation ledger", async () => {
    await expect(
      lookUpExpiry({ txHash: tx.txHash, maxTime: tx.maxTime }, closed),
    ).rejects.toThrow();
  });
  it("proves nothing from an unknown status or a failed lookup", async () => {
    server.getTransaction.mockResolvedValueOnce({ ...notFound, status: "PENDING" });
    await expect(lookUpExpiry(tx, closed)).rejects.toThrow();
    server.getTransaction.mockRejectedValueOnce(new Error("unavailable"));
    await expect(lookUpExpiry(tx, closed)).rejects.toThrow();
  });
  it.each([999n, 1000n])("asks nothing while the ledger closed at %s", async (closeTime) => {
    expect(await lookUpExpiry(tx, { ...closed, closeTime })).toEqual({ state: "OPEN" });
    expect(server.getTransaction).not.toHaveBeenCalled();
  });
  it.each(["SUCCESS", "FAILED"])("reports a %s transaction with its ledger", async (status) => {
    server.getTransaction.mockResolvedValue({ status, ledger: 95 });
    expect(await lookUpExpiry(tx, closed)).toEqual({ state: status, ledger: 95 });
  });
});

describe("the ledger read of a batch", () => {
  it("takes the sequence and close time from one answer", async () => {
    server.getLatestLedger.mockResolvedValue({ sequence: 100, closeTime: "1001" });
    expect(await readLatestLedger()).toEqual({ sequence: 100, closeTime: 1001n });
    expect(server.getLedgers).not.toHaveBeenCalled();
  });
  it.each([
    { sequence: 0, closeTime: "1001" },
    { sequence: 100.5, closeTime: "1001" },
    { sequence: 0x1_0000_0000, closeTime: "1001" },
    { sequence: 100 },
    { sequence: 100, closeTime: 1001 },
    { sequence: 100, closeTime: "bad" },
    { sequence: 100, closeTime: "18446744073709551616" },
  ])("refuses an unclear answer: %j", async (answer) => {
    server.getLatestLedger.mockResolvedValue(answer);
    await expect(readLatestLedger()).rejects.toThrow();
  });
});
