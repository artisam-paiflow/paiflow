/**
 * `GET /api/deployments/:id/tx-status` for protected swap payments (#1396). The route, its
 * admission and the stored intents run for real against PostgreSQL; only RPC is mocked. The
 * browser lets a payer pay again on a final answer, so a wrong one could cost a second payment.
 */
import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import type { Prisma, PrismaClient, WalletControlState } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "@/tests/unit/api/v1/execute-fixtures";
import { scratchDatabase } from "@/tests/helpers/scratch-database";

const mock = vi.hoisted(() => ({
  client: null as unknown as PrismaClient,
  dbDown: false,
  rpc: { getTransaction: vi.fn(), getLatestLedger: vi.fn(), getLedgers: vi.fn() },
}));
vi.mock("@/lib/db", () => ({
  db: new Proxy(
    {},
    {
      get(_target, key) {
        if (mock.dbDown && key === "walletControlIntent")
          return { findFirst: () => Promise.reject(new Error("db down")) };
        const value = Reflect.get(mock.client, key);
        return typeof value === "function" ? value.bind(mock.client) : value;
      },
    },
  ),
}));
vi.mock("@/lib/redis", () => ({ redis: () => null }));
// The route is public: nothing here has a session.
vi.mock("@/lib/auth", () => ({
  requireSession: () => Promise.reject(new Error("A public route asked for a session")),
  getSessionUser: async () => null,
}));
vi.mock("@/lib/stellar/client", () => ({ sorobanRpc: () => mock.rpc, horizon: vi.fn() }));
vi.mock("@/lib/stellar/events", () => ({
  pollEventsFor: vi.fn(async () => 1),
  recordAllowanceEvent: vi.fn(async () => undefined),
}));
import { GET } from "@/app/api/deployments/[id]/tx-status/route";

const scratch = scratchDatabase();
/** Long past, so only the ledger decides. */
const MAX_TIME = 1_797_900_072 - 1_000_000_000;
const PREPARED_AT_LEDGER = 5_000;
/** Everything the proof needs: a ledger closed after the limit, and the whole window kept. */
const proof = {
  status: "NOT_FOUND",
  latestLedger: 5_020,
  latestLedgerCloseTime: String(MAX_TIME + 1),
  oldestLedger: PREPARED_AT_LEDGER,
  oldestLedgerCloseTime: String(MAX_TIME - 60),
};
let db: PrismaClient;
let id: string;
let otherId: string;
let requests = 0;

beforeAll(async () => {
  mock.client = db = await scratch.start();
  const { id: ownerId } = await db.user.create({
    data: { username: "swap-status", passwordHash: "x" },
  });
  const flow = await db.flow.create({
    data: { ownerId, name: "Swap", templateKind: "SWAPPER", graph: {}, parameters: {} },
  });
  const deploy = async () =>
    (
      await db.deployment.create({
        data: {
          ownerId,
          flowId: flow.id,
          network: "testnet",
          status: "CONFIRMED",
          graphSnapshot: {},
          paramsSnapshot: {},
        } as Prisma.DeploymentUncheckedCreateInput,
      })
    ).id;
  id = await deploy();
  otherId = await deploy();
}, 120_000);
afterAll(() => scratch.stop());
beforeEach(() => {
  vi.resetAllMocks();
  mock.dbDown = false;
  mock.rpc.getTransaction.mockResolvedValue(proof);
  mock.rpc.getLatestLedger.mockResolvedValue({ sequence: 5_020 });
  mock.rpc.getLedgers.mockResolvedValue({
    ledgers: [{ sequence: 5_020, ledgerCloseTime: String(MAX_TIME + 1) }],
  });
});

async function store(
  state: WalletControlState,
  data: Partial<Prisma.WalletControlIntentUncheckedCreateInput> = {},
) {
  const row = await db.walletControlIntent.create({
    data: {
      deploymentId: id,
      network: "testnet",
      nodeId: "in",
      contractAddress: "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
      action: "swap.execute",
      walletAddress: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      txHash: randomBytes(32).toString("hex"),
      maxTime: String(MAX_TIME),
      preparationLedger: PREPARED_AT_LEDGER,
      state,
      ...data,
    },
  });
  return row.txHash;
}
async function ask(txHash: string, target = id) {
  const req = new Request(
    `https://paiflow.test/api/deployments/${target}/tx-status?txHash=${txHash}`,
    { headers: { "x-forwarded-for": `198.51.100.${++requests}` } },
  ) as unknown as NextRequest;
  const response = await GET(req, ctx(target));
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(200);
  return body.data;
}
const expectNoProofAttempt = () => {
  expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(1);
  expect(mock.rpc.getLatestLedger).not.toHaveBeenCalled();
};

describe("a stored result answers when RPC no longer finds the payment", () => {
  it("SUCCESS and FAILED, with no further RPC call", async () => {
    const paid = await store("SUCCESS", { ledger: 5_005 });
    expect(await ask(paid)).toEqual({ status: "SUCCESS", txHash: paid });
    expectNoProofAttempt();
    const reverted = await store("FAILED", { ledger: 5_005 });
    expect(await ask(reverted)).toEqual({
      status: "FAILED",
      txHash: reverted,
      errorMessage: "Transaction failed on the network",
    });
  });
  it("EXPIRED, with no further RPC call", async () => {
    const txHash = await store("EXPIRED");
    expect(await ask(txHash)).toEqual({ status: "EXPIRED", txHash });
    expectNoProofAttempt();
  });
  it.each([
    ["SUCCESS", null],
    ["SUCCESS", 0],
    ["FAILED", null],
    ["FAILED", -1],
  ] as const)("%s with ledger %s proves nothing", async (state, ledger) => {
    expect((await ask(await store(state, { ledger }))).status).toBe("PENDING");
    expectNoProofAttempt();
  });
});

describe.each(["PREPARED", "SUBMITTING"] as const)("an open intent, %s", (state) => {
  it("is EXPIRED once the ledger proves it can never land, and nothing is written", async () => {
    const txHash = await store(state);
    const before = await db.walletControlIntent.findUniqueOrThrow({ where: { txHash } });
    expect(await ask(txHash)).toEqual({ status: "EXPIRED", txHash });
    expect(await db.walletControlIntent.findUniqueOrThrow({ where: { txHash } })).toEqual(before);
  });
  it("before its time limit is PENDING, with no proof attempted", async () => {
    const maxTime = String(Math.floor(Date.now() / 1000) + 50);
    expect((await ask(await store(state, { maxTime }))).status).toBe("PENDING");
    expectNoProofAttempt();
  });
  it.each(["0", "soon", ""])("with the time limit %j is PENDING", async (maxTime) => {
    expect((await ask(await store(state, { maxTime }))).status).toBe("PENDING");
    expectNoProofAttempt();
  });
  it("is PENDING until a ledger closes after the limit", async () => {
    mock.rpc.getLedgers.mockResolvedValue({
      ledgers: [{ sequence: 5_020, ledgerCloseTime: String(MAX_TIME) }],
    });
    expect((await ask(await store(state))).status).toBe("PENDING");
  });
  it.each<[string, object]>([
    ["starts after the preparation", { oldestLedger: PREPARED_AT_LEDGER + 1 }],
    ["has no start", { oldestLedger: undefined }],
    ["is behind the closed ledger", { latestLedger: 5_019 }],
    ["ends at the limit", { latestLedgerCloseTime: String(MAX_TIME) }],
  ])("is PENDING when RPC's history %s", async (_name, part) => {
    mock.rpc.getTransaction.mockResolvedValue({ ...proof, ...part });
    expect((await ask(await store(state))).status).toBe("PENDING");
  });
  it("without a usable preparation ledger is PENDING", async () => {
    expect((await ask(await store(state, { preparationLedger: 0 }))).status).toBe("PENDING");
  });
  it("is PENDING when RPC fails during the proof", async () => {
    mock.rpc.getLatestLedger.mockRejectedValue(new Error("rpc down"));
    expect((await ask(await store(state))).status).toBe("PENDING");
    mock.rpc.getLatestLedger.mockResolvedValue({ sequence: 5_020 });
    mock.rpc.getTransaction.mockResolvedValueOnce(proof).mockRejectedValue(new Error("rpc down"));
    expect((await ask(await store(state))).status).toBe("PENDING");
  });
  it.each(["SUCCESS", "FAILED"])(
    "that lands as %s during the proof is never EXPIRED, and the next check reports it",
    async (status) => {
      const txHash = await store(state);
      mock.rpc.getTransaction
        .mockResolvedValueOnce(proof)
        .mockResolvedValue({ status, ledger: 5_019, createdAt: MAX_TIME });
      expect((await ask(txHash)).status).toBe("PENDING");
      expect((await ask(txHash)).status).toBe(status);
    },
  );
});

describe("a payment that is not this deployment's swap payment gets no final answer", () => {
  const states = [
    ["SUCCESS", { ledger: 5_005 }],
    ["EXPIRED", {}],
    ["PREPARED", {}],
    ["SUBMITTING", {}],
  ] as const;
  it.each(states)("asked for another deployment, %s", async (state, data) => {
    const txHash = await store(state, data);
    expect((await ask(txHash, otherId)).status).toBe("PENDING");
    expectNoProofAttempt();
  });
  it.each(states)("stored for another network, %s", async (state, data) => {
    expect((await ask(await store(state, { ...data, network: "mainnet" }))).status).toBe("PENDING");
    expectNoProofAttempt();
  });
  it.each(states)("another kind of intent, %s", async (state, data) => {
    const txHash = await store(state, { ...data, action: "payment.execute" });
    expect((await ask(txHash)).status).toBe("PENDING");
    expectNoProofAttempt();
  });
  it("an unknown hash", async () => {
    expect((await ask("ab".repeat(32))).status).toBe("PENDING");
    expectNoProofAttempt();
  });
});

it("a database failure is PENDING, not an answer", async () => {
  const txHash = await store("EXPIRED");
  mock.dbDown = true;
  expect((await ask(txHash)).status).toBe("PENDING");
});

it.each(["SUCCESS", "FAILED"])("RPC's own %s wins over a stored EXPIRED", async (status) => {
  const txHash = await store("EXPIRED");
  mock.rpc.getTransaction.mockResolvedValue({ status, ledger: 5_005, createdAt: MAX_TIME });
  expect((await ask(txHash)).status).toBe(status);
});
