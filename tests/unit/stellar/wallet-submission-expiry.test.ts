import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  server: { getTransaction: vi.fn(), getLatestLedger: vi.fn(), getLedgers: vi.fn() },
}));
vi.mock("@/lib/db", () => ({
  db: { walletSubmissionPreparation: { findUnique: mocks.find } },
}));
vi.mock("@/lib/stellar/client", () => ({ sorobanRpc: () => mocks.server }));
vi.mock("@/lib/log", () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
import { walletSubmissionHasExpired } from "@/lib/stellar/wallet-submission-expiry";

const deploymentId = "44c3ed53-9b6d-4be0-bade-e5fcc6c7a0eb";
const txHash = "a".repeat(64);
const row = {
  deploymentId,
  network: "testnet",
  maxTime: "1000",
  createdAt: new Date(1_120_500),
};
const notFound = {
  status: "NOT_FOUND",
  latestLedger: 100,
  latestLedgerCloseTime: "1001",
  oldestLedger: 80,
  oldestLedgerCloseTime: "800",
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.find.mockResolvedValue(row);
  mocks.server.getTransaction.mockResolvedValue(notFound);
  mocks.server.getLatestLedger.mockResolvedValue({ sequence: 100 });
  mocks.server.getLedgers.mockResolvedValue({
    ledgers: [{ sequence: 100, ledgerCloseTime: "1001" }],
  });
});

describe("walletSubmissionHasExpired", () => {
  it("accepts a closed ledger past the limit with history back to the preparation", async () => {
    expect(await walletSubmissionHasExpired(deploymentId, txHash)).toBe(true);
    expect(mocks.find).toHaveBeenCalledWith(expect.objectContaining({ where: { txHash } }));
  });

  it.each([
    ["no recorded preparation", null],
    ["another deployment", { ...row, deploymentId: "11111111-1111-4111-8111-111111111111" }],
    ["another network", { ...row, network: "mainnet" }],
    ["an unbounded limit", { ...row, maxTime: "0" }],
    ["a malformed limit", { ...row, maxTime: "soon" }],
    ["a limit still ahead", { ...row, maxTime: String(Math.floor(Date.now() / 1000) + 60) }],
  ])("keeps the outcome unknown for %s without reading the chain", async (_name, value) => {
    mocks.find.mockResolvedValue(value);
    expect(await walletSubmissionHasExpired(deploymentId, txHash)).toBe(false);
    expect(mocks.server.getLatestLedger).not.toHaveBeenCalled();
  });

  it.each(["999", "1000"])("holds while the ledger clock is only at %s", async (time) => {
    mocks.server.getLedgers.mockResolvedValue({
      ledgers: [{ sequence: 100, ledgerCloseTime: time }],
    });
    expect(await walletSubmissionHasExpired(deploymentId, txHash)).toBe(false);
  });

  it.each(["SUCCESS", "FAILED"])("never expires one that landed as %s", async (status) => {
    mocks.server.getTransaction.mockResolvedValue({ status, ledger: 99 });
    expect(await walletSubmissionHasExpired(deploymentId, txHash)).toBe(false);
  });

  it.each([
    { oldestLedgerCloseTime: "821" },
    { oldestLedgerCloseTime: undefined },
    { latestLedger: 99 },
    { latestLedgerCloseTime: "1000" },
  ])("holds when the lookup can't cover the whole window: %j", async (part) => {
    mocks.server.getTransaction.mockResolvedValue({ ...notFound, ...part });
    expect(await walletSubmissionHasExpired(deploymentId, txHash)).toBe(false);
  });

  it("accepts history starting exactly at the clock margin before preparation", async () => {
    mocks.server.getTransaction.mockResolvedValue({ ...notFound, oldestLedgerCloseTime: "820" });
    expect(await walletSubmissionHasExpired(deploymentId, txHash)).toBe(true);
  });

  it("holds when the database or RPC is unavailable", async () => {
    mocks.server.getLatestLedger.mockRejectedValue(new Error("rpc down"));
    expect(await walletSubmissionHasExpired(deploymentId, txHash)).toBe(false);
    mocks.find.mockRejectedValue(new Error("db down"));
    expect(await walletSubmissionHasExpired(deploymentId, txHash)).toBe(false);
  });
});
