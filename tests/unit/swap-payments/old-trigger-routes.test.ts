/**
 * The app's old `trigger` and `submit-trigger` routes never prepare or first-send a plain
 * `deposit` to a protected swap deployment (#1399). The routes, their admission and PostgreSQL run
 * for real; only the RPC client is made up. A payment page opened before the release uses exactly
 * these two routes and `tx-status`.
 */
import { Keypair, Networks, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import type { Prisma, PrismaClient, TemplateKind } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEDGER,
  OLD_HASHES,
  OWNER,
  RECIPIENT,
  ROUTER,
  SWAP_AMOUNT,
  deployRpc,
  edge,
  native,
  pay,
  receive,
  swapDeployment,
  swapGraph,
  usdc,
  type SwapFixture,
} from "@/tests/fixtures/protected-swap";
import { ctx, request, signedEnvelope } from "@/tests/unit/api/v1/execute-fixtures";
import { paymentAccountResponse } from "@/tests/unit/stellar/payment-account-fixture";
import { scratchDatabase } from "@/tests/helpers/scratch-database";

const mock = vi.hoisted(() => ({
  client: null as unknown as PrismaClient,
  session: vi.fn(),
  qr: vi.fn(),
  rpc: {
    _getLedgerEntries: vi.fn(),
    simulateTransaction: vi.fn(),
    sendTransaction: vi.fn(),
    getTransaction: vi.fn(),
    getLatestLedger: vi.fn(),
    getLedgers: vi.fn(),
  },
}));
vi.mock("@/lib/db", () => ({
  db: new Proxy(
    {},
    {
      get(_target, key) {
        const value = Reflect.get(mock.client, key);
        return typeof value === "function" ? value.bind(mock.client) : value;
      },
    },
  ),
}));
vi.mock("@/lib/redis", () => ({ redis: () => null }));
vi.mock("@/lib/auth", () => ({ requireSession: mock.session, getSessionUser: mock.session }));
vi.mock("@/lib/stellar/client", async (original) => ({
  ...(await original<typeof import("@/lib/stellar/client")>()),
  sorobanRpc: () => mock.rpc,
  horizon: vi.fn(),
}));
vi.mock("@/lib/stellar/events", () => ({
  pollEventsFor: vi.fn(async () => 1),
  recordAllowanceEvent: vi.fn(async () => undefined),
}));
vi.mock("@/lib/api/v1/events-freshness", () => ({
  refreshEventsIfStale: vi.fn(async () => undefined),
}));
vi.mock("@/lib/stellar/config", () => ({
  getFactoryAddress: async () => "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
}));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  soroswapRouterAddress: () => ROUTER,
}));
vi.mock("qrcode", () => ({ default: { toString: mock.qr } }));

import { POST as triggerRoute } from "@/app/api/deployments/[id]/trigger/route";
import { POST as submitRoute } from "@/app/api/deployments/[id]/submit-trigger/route";
import { GET as statusRoute } from "@/app/api/deployments/[id]/tx-status/route";
import { GET as ownerQr } from "@/app/api/deployments/[id]/qr/route";
import { GET as embedQr } from "@/app/api/deployments/[id]/embed/qr/route";
import { registerLegacyPreparation } from "@/lib/stellar/legacy-submission";

const scratch = scratchDatabase();
const NOW = 1_797_900_022;
let db: PrismaClient;
let ownerId: string;
let protectedFixture: SwapFixture;
let PAYER: Keypair;
let contract: string;
let id: string;

async function build(...args: Parameters<typeof swapDeployment>) {
  mock.rpc._getLedgerEntries.mockResolvedValue(deployRpc.account());
  mock.rpc.simulateTransaction.mockResolvedValue(deployRpc.simulation());
  return swapDeployment(...args);
}
async function use(
  fixture: SwapFixture,
  snapshots: object = {},
  templateKind: TemplateKind = "SWAPPER",
) {
  contract = fixture.contracts.trigger;
  // Unique, so the previous test's deployment gives it up.
  await db.deployment.updateMany({ data: { contractAddress: null } });
  const flow = await db.flow.create({
    data: { ownerId, name: "Flow", templateKind, graph: {}, parameters: {} },
  });
  const row = await db.deployment.create({
    data: {
      ownerId,
      flowId: flow.id,
      network: "testnet",
      status: "CONFIRMED",
      ...({ ...fixture.deployment, id: undefined, ...snapshots } as object),
      contractAddress: contract,
    } as Prisma.DeploymentUncheckedCreateInput,
  });
  id = row.id;
  mock.rpc._getLedgerEntries.mockResolvedValue(paymentAccountResponse(PAYER.publicKey()));
  mock.rpc.simulateTransaction.mockResolvedValue(deployRpc.simulation());
  mock.rpc.sendTransaction.mockImplementation(async (tx: Transaction) => ({
    status: "PENDING",
    hash: tx.hash().toString("hex"),
  }));
  mock.rpc.getTransaction.mockResolvedValue({ status: "NOT_FOUND" });
}
/** A record that no longer matches its flow, so recognition answers `refused`. */
function mismatched(fixture: SwapFixture) {
  const pipelineSnapshot = structuredClone(
    fixture.deployment.pipelineSnapshot,
  ) as Prisma.JsonObject[];
  pipelineSnapshot.at(-1)!.nodeId = "elsewhere";
  return { pipelineSnapshot };
}

const prepare = () =>
  triggerRoute(
    request(`/api/deployments/${id}/trigger`, {
      body: { amount: SWAP_AMOUNT, userAddress: PAYER.publicKey() },
    }),
    ctx(id),
  );
const invokeQr = async () => {
  await db.deployment.update({ where: { id }, data: { sourceAccount: OWNER } });
  mock.rpc._getLedgerEntries.mockResolvedValue(paymentAccountResponse(OWNER));
  mock.session.mockResolvedValue({ id: ownerId, role: "USER" });
  mock.qr.mockResolvedValue("<svg/>");
  return ownerQr(
    new NextRequest(
      `https://paiflow.test/api/deployments/${id}/qr?action=invoke&amount=${SWAP_AMOUNT}`,
    ),
    ctx(id),
  );
};
const submit = (signedXdr: string) =>
  submitRoute(request(`/api/deployments/${id}/submit-trigger`, { body: { signedXdr } }), ctx(id));
async function answer(response: Response, status = 200) {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  return status === 200 ? body.data : body.error;
}
const decode = (value: string) =>
  TransactionBuilder.fromXDR(value, Networks.TESTNET) as Transaction;
const hashOf = (value: string) => decode(value).hash().toString("hex");
function expectNoRpc() {
  for (const fn of Object.values(mock.rpc)) expect(fn).not.toHaveBeenCalled();
}
const journals = () => db.signedTransaction.count({ where: { deploymentId: id } });
/** A plain deposit as an old page signed it, prepared before the release. */
async function preparedBefore() {
  const signedXdr = signedEnvelope({ signer: PAYER, contract });
  const unsigned = decode(signedXdr);
  unsigned.signatures.length = 0;
  await registerLegacyPreparation({
    deployment: await db.deployment.findUniqueOrThrow({ where: { id }, include: { flow: true } }),
    kind: "TRIGGER",
    unsignedXdr: unsigned.toXDR(),
    sourceAddress: PAYER.publicKey(),
    contractAddress: contract,
    method: "deposit",
    amount: "10000000",
  });
  return { signedXdr, txHash: hashOf(signedXdr) };
}
/** What `submit-trigger` stored before it sent a deposit. */
const record = (txHash: string, data: Partial<Prisma.SignedTransactionUncheckedCreateInput> = {}) =>
  db.signedTransaction.create({
    data: {
      txHash,
      signerAddress: PAYER.publicKey(),
      kind: "TRIGGER",
      network: "testnet",
      deploymentId: id,
      ...data,
    },
  });

beforeAll(async () => {
  mock.client = db = await scratch.start();
  ownerId = (await db.user.create({ data: { username: "old-routes", passwordHash: "x" } })).id;
  protectedFixture = await build();
}, 120_000);
afterAll(() => scratch.stop());
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW * 1000 });
  mock.session.mockResolvedValue(null);
  PAYER = Keypair.random();
});
afterEach(() => vi.useRealTimers());

const protectedKinds: Array<[string, () => Promise<void>]> = [
  ["candidate", () => use(protectedFixture)],
  ["refused", () => use(protectedFixture, mismatched(protectedFixture))],
];
describe.each(protectedKinds)("a protected swap deployment (%s)", (_kind, setUp) => {
  beforeEach(setUp);

  it("trigger prepares nothing and asks for a reload, with no RPC call", async () => {
    const error = await answer(await prepare(), 422);
    expect(error).toMatchObject({
      code: "VALIDATION",
      message:
        "This payment page is out of date. Reload the page before you pay. This request signed and sent nothing.",
    });
    expectNoRpc();
    expect(await db.walletSubmissionPreparation.count({ where: { deploymentId: id } })).toBe(0);
  });

  it("submit-trigger never sends a deposit signed before the release", async () => {
    const { signedXdr, txHash } = await preparedBefore();
    for (let attempt = 0; attempt < 2; attempt++) {
      const error = await answer(await submit(signedXdr), 422);
      expect(error.code).toBe("VALIDATION");
      expect(error.message).toMatch(/Reload the page before you pay\. This request sent nothing\./);
      expect(error.message).toContain(`check transaction ${txHash} before paying again`);
    }
    expectNoRpc();
    expect(await journals()).toBe(0);
  });

  it("that signed deposit is then proven expired, which frees the old page", async () => {
    const { signedXdr, txHash } = await preparedBefore();
    await answer(await submit(signedXdr), 422);
    const status = async () =>
      answer(
        await statusRoute(request(`/api/deployments/${id}/tx-status?txHash=${txHash}`), ctx(id)),
      );
    expect(await status()).toEqual({ status: "PENDING", txHash });
    const maxTime = Number(decode(signedXdr).timeBounds!.maxTime);
    vi.setSystemTime((maxTime + 10) * 1000);
    mock.rpc.getLatestLedger.mockResolvedValue({ sequence: LEDGER + 40 });
    mock.rpc.getLedgers.mockResolvedValue({
      ledgers: [{ sequence: LEDGER + 40, ledgerCloseTime: String(maxTime + 5) }],
    });
    mock.rpc.getTransaction.mockResolvedValue({
      status: "NOT_FOUND",
      latestLedger: LEDGER + 40,
      latestLedgerCloseTime: String(maxTime + 5),
      oldestLedger: 1,
      // The database's own clock wrote the preparation time, so the window starts well before it.
      oldestLedgerCloseTime: "1",
    });
    expect(await status()).toEqual({ status: "EXPIRED", txHash });
    expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
  });

  describe("a deposit already submitted reports its result and is never sent again", () => {
    it.each([
      ["CONFIRMED", null, 200, { status: undefined }],
      ["FAILED", "ONCHAIN_FAILED", 502, { message: "Transaction failed on-chain" }],
    ] as const)("%s, from the database", async (outcome, failureCode, status, expected) => {
      const { signedXdr, txHash } = await preparedBefore();
      await record(txHash, { outcome, failureCode, ledger: LEDGER });
      const body = await answer(await submit(signedXdr), status);
      if (status === 200) expect(body).toEqual({ txHash });
      else expect(body).toMatchObject(expected);
      expectNoRpc();
    });
    it("landed since", async () => {
      const { signedXdr, txHash } = await preparedBefore();
      await record(txHash, { outcome: "ACCEPTED", acceptedAt: new Date() });
      mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER });
      expect(await answer(await submit(signedXdr))).toEqual({ txHash });
      expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
    });
    it.each([
      { outcome: "ACCEPTED" as const, acceptedAt: new Date() },
      {},
      { outcome: "REJECTED" as const },
    ])("not found on the network: still pending, not refused (%j)", async (data) => {
      const { signedXdr, txHash } = await preparedBefore();
      await record(txHash, data);
      expect(await answer(await submit(signedXdr))).toEqual({ txHash, status: "PENDING" });
      expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
    });
    it("a failed lookup is an error, not a refusal", async () => {
      const { signedXdr, txHash } = await preparedBefore();
      await record(txHash);
      mock.rpc.getTransaction.mockRejectedValue(new Error("down"));
      expect((await answer(await submit(signedXdr), 502)).code).toBe("UPSTREAM_RPC");
      expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
    });
    it("a deposit submitted to another deployment does not count", async () => {
      const { signedXdr, txHash } = await preparedBefore();
      const elsewhere = id;
      await record(txHash, { outcome: "CONFIRMED", ledger: LEDGER });
      await setUp();
      expect(id).not.toBe(elsewhere);
      await answer(await submit(signedXdr), 422);
      expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
    });
  });

  it("the owner's invoke QR code holds no deposit and points to the payment page", async () => {
    const response = await invokeQr();
    expect(response.status).toBe(422);
    expect(await response.text()).toMatch(/^Use the payment page to pay this deployment/);
    expect(mock.qr).not.toHaveBeenCalled();
    expectNoRpc();
  });

  it("the QR code and the embed's QR code open the payment page", async () => {
    mock.session.mockResolvedValue({ id: ownerId, role: "USER" });
    mock.qr.mockResolvedValue("<svg/>");
    const get = (path: string) =>
      new NextRequest(`https://paiflow.test/api/deployments/${id}/${path}`);
    expect((await ownerQr(get("qr?action=trigger"), ctx(id))).status).toBe(200);
    expect((await embedQr(get("embed/qr"), ctx(id))).status).toBe(200);
    const paths = mock.qr.mock.calls.map(([url]) => new URL(url as string).pathname);
    expect(paths).toEqual([`/trigger/${id}`, `/trigger/${id}`]);
    expectNoRpc();
  });
});

describe("every other flow still prepares and submits, with the same RPC calls", () => {
  const xlmPay = pay("pay", { fullAmount: true, asset: native });
  const root = (templateKind: string, nodeId = "in") => ({
    pipelineSnapshot: [
      { nodeId, templateKind, contractAddress: protectedFixture.contracts.trigger },
      { nodeId: "pay", templateKind: "PAYER", contractAddress: protectedFixture.contracts.payer },
    ],
  });
  const unchanged: Array<[string, string, () => Promise<void>]> = [
    [
      "Receive → Pay",
      "deposit",
      async () =>
        use(await build({ nodes: [receive(), xlmPay], edges: [edge("in", "pay")] }), {}, "PAYER"),
    ],
    [
      "Swap → Split",
      "deposit",
      () => {
        // The fixture has no splitter contract; the graph alone decides this.
        const recipients = [RECIPIENT, OWNER].map((address) => ({
          address,
          mode: "percentage",
          bps: 5_000,
        }));
        const split = { id: "pay", type: "split", config: { asset: usdc, recipients } };
        const { nodes, edges } = swapGraph();
        return use(protectedFixture, {
          graphSnapshot: { nodes: [nodes[0]!, nodes[1]!, split], edges },
        });
      },
    ],
    ["an old swap deployment", "deposit", async () => use(await build(swapGraph(), OLD_HASHES))],
    [
      "webhook",
      "deposit",
      () =>
        use(
          protectedFixture,
          {
            graphSnapshot: {
              nodes: [{ id: "in", type: "web2_webhook", config: { asset: native } }, xlmPay],
              edges: [edge("in", "pay")],
            },
            ...root("WEBHOOK"),
          },
          "WEBHOOK",
        ),
    ],
    [
      "streamer",
      "top_up",
      () =>
        use(
          protectedFixture,
          {
            graphSnapshot: {
              nodes: [
                {
                  id: "in",
                  type: "on_schedule",
                  config: { intervalUnit: "day", startsAt: "2026-11-01T00:00:00Z" },
                },
                xlmPay,
              ],
              edges: [edge("in", "pay")],
            },
            ...root("STREAMER"),
          },
          "STREAMER",
        ),
    ],
  ];
  it.each(unchanged)("%s", async (_name, method, setUp) => {
    await setUp();
    for (const fn of Object.values(mock.rpc)) fn.mockClear();
    const { xdr } = await answer(await prepare());
    // The payer's account, then one simulation. Recognition adds nothing.
    expect(mock.rpc._getLedgerEntries).toHaveBeenCalledTimes(1);
    expect(mock.rpc.simulateTransaction).toHaveBeenCalledTimes(1);
    const tx = decode(xdr);
    const operation = tx.operations[0]!;
    if (operation.type !== "invokeHostFunction") throw new Error("Not a contract call");
    expect(operation.func.invokeContract().functionName().toString()).toBe(method);
    tx.sign(PAYER);
    for (const fn of Object.values(mock.rpc)) fn.mockClear();
    expect(await answer(await submit(tx.toXDR()))).toEqual({
      txHash: hashOf(xdr),
      status: "PENDING",
    });
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
    expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(1);
    expect(mock.rpc._getLedgerEntries).not.toHaveBeenCalled();
    expect(mock.rpc.simulateTransaction).not.toHaveBeenCalled();
    expect(await journals()).toBe(1);
  });

  it.each(unchanged.slice(0, 3))("%s: the invoke QR code still holds it", async (_n, _m, setUp) => {
    await setUp();
    expect((await invokeQr()).status).toBe(200);
    const [uri] = mock.qr.mock.calls[0] as [string];
    const tx = decode(new URL(uri).searchParams.get("xdr")!);
    const operation = tx.operations[0]!;
    if (operation.type !== "invokeHostFunction") throw new Error("Not a contract call");
    expect(operation.func.invokeContract().functionName().toString()).toBe("deposit");
  });

  it.each<[string, object, RegExp]>([
    [
      "policy-v1",
      { graphSnapshot: { ...swapGraph(), fieldPolicies: { version: 1, nodes: [] } } },
      /exact execution preparation flow/,
    ],
    [
      "conditional",
      { paramsSnapshot: { version: 2, generation: "conditional-v2" } },
      /explicit version2 execution preparation/,
    ],
  ])("%s keeps its own answer: these routes never took it", async (_name, snapshots, message) => {
    await use(protectedFixture, snapshots);
    expect((await answer(await prepare(), 422)).message).toMatch(message);
    const signedXdr = signedEnvelope({ signer: PAYER, contract });
    expect((await answer(await submit(signedXdr), 422)).message).toMatch(message);
    expectNoRpc();
  });
});
