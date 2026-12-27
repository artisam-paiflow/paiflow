import { Account, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  deployment: vi.fn(),
  server: { getTransaction: vi.fn(), getLatestLedger: vi.fn(), getLedgers: vi.fn() },
}));
vi.mock("@/lib/db", () => ({
  db: {
    walletSubmissionPreparation: { findUnique: mocks.find },
    deployment: { findUnique: mocks.deployment },
  },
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
  mocks.deployment.mockResolvedValue(null);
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

// Deploys write no WalletSubmissionPreparation row (#1362): the deployment row is the record.
describe("walletSubmissionHasExpired for the deploy transaction", () => {
  const envelope = (maxTime: number) =>
    new TransactionBuilder(new Account(Keypair.random().publicKey(), "1"), {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.bumpSequence({ bumpTo: "2" }))
      .setTimebounds(0, maxTime)
      .build();
  const tx = envelope(1000);
  const hash = tx.hash().toString("hex");
  const deployment = {
    network: "testnet",
    unsignedXdr: tx.toXDR(),
    createdAt: new Date(1_120_500),
  };
  beforeEach(() => {
    mocks.find.mockResolvedValue(null);
    mocks.deployment.mockResolvedValue(deployment);
  });

  it("proves expiry from the deployment's own envelope", async () => {
    expect(await walletSubmissionHasExpired(deploymentId, hash)).toBe(true);
    expect(mocks.deployment).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: deploymentId } }),
    );
    expect(mocks.server.getTransaction).toHaveBeenCalledWith(hash);
  });

  it.each([
    ["no deployment", null],
    ["no stored envelope", { ...deployment, unsignedXdr: null }],
    ["an unreadable envelope", { ...deployment, unsignedXdr: "broken" }],
    ["another network", { ...deployment, network: "mainnet" }],
    ["a different transaction", { ...deployment, unsignedXdr: envelope(1000).toXDR() }],
  ])("holds for %s without reading the chain", async (_name, value) => {
    mocks.deployment.mockResolvedValue(value);
    expect(await walletSubmissionHasExpired(deploymentId, hash)).toBe(false);
    expect(mocks.server.getLatestLedger).not.toHaveBeenCalled();
  });

  it.each([0, Math.floor(Date.now() / 1000) + 180])(
    "holds for time limit %s without reading the chain",
    async (maxTime) => {
      const open = envelope(maxTime);
      mocks.deployment.mockResolvedValue({ ...deployment, unsignedXdr: open.toXDR() });
      expect(await walletSubmissionHasExpired(deploymentId, open.hash().toString("hex"))).toBe(
        false,
      );
      expect(mocks.server.getLatestLedger).not.toHaveBeenCalled();
    },
  );

  it("holds a deploy that landed just before its limit", async () => {
    mocks.server.getTransaction.mockResolvedValue({
      ...notFound,
      status: "SUCCESS",
      ledger: 99,
      createdAt: 999,
    });
    expect(await walletSubmissionHasExpired(deploymentId, hash)).toBe(false);
  });

  it("holds until a closed ledger passes the limit", async () => {
    mocks.server.getLedgers.mockResolvedValue({
      ledgers: [{ sequence: 100, ledgerCloseTime: "1000" }],
    });
    expect(await walletSubmissionHasExpired(deploymentId, hash)).toBe(false);
  });

  it("holds when history starts after the preparation, or the RPC fails", async () => {
    mocks.server.getTransaction.mockResolvedValue({ ...notFound, oldestLedgerCloseTime: "821" });
    expect(await walletSubmissionHasExpired(deploymentId, hash)).toBe(false);
    mocks.server.getTransaction.mockRejectedValue(new Error("rpc down"));
    expect(await walletSubmissionHasExpired(deploymentId, hash)).toBe(false);
  });

  it("never falls back when the hash was prepared for another deployment", async () => {
    mocks.find.mockResolvedValue({ ...row, deploymentId: "11111111-1111-4111-8111-111111111111" });
    expect(await walletSubmissionHasExpired(deploymentId, hash)).toBe(false);
    expect(mocks.deployment).not.toHaveBeenCalled();
  });
});
