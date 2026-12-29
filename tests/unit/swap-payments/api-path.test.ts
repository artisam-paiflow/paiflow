/**
 * Protected swaps on `POST /api/v1/deployments/:id/execute` and `…/execute/submit` (#1333).
 * The routes, token auth, intent storage, claim and audit run for real against PostgreSQL;
 * only the RPC client is mocked. A refusal test changes one thing and is named after the
 * first check that catches it. SOW §6.1 D2, API path.
 */
import { randomUUID } from "node:crypto";
import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import type { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEDGER,
  OLD_HASHES,
  OWNER,
  ROUTER,
  SWAP_AMOUNT,
  address,
  altered,
  answerSwapRpc,
  deployRpc,
  edge,
  native,
  otherContract,
  pay,
  receive,
  revertedSimulation,
  swap,
  swapDeployment,
  swapGraph,
  swapResources,
  swapSimulation,
  usdc,
  type SwapFixture,
} from "@/tests/fixtures/protected-swap";
import { ctx, request, signedEnvelope } from "@/tests/unit/api/v1/execute-fixtures";
import { scratchDatabase } from "@/tests/helpers/scratch-database";

const mock = vi.hoisted(() => ({
  client: null as unknown as PrismaClient,
  rpc: {
    _getLedgerEntries: vi.fn(),
    simulateTransaction: vi.fn(),
    sendTransaction: vi.fn(),
    getTransaction: vi.fn(),
  },
  deposit: vi.fn(),
  policyPrepare: vi.fn(),
  policySubmit: vi.fn(),
  conditionalPrepare: vi.fn(),
  conditionalSubmit: vi.fn(),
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
vi.mock("@/lib/stellar/client", () => ({ sorobanRpc: () => mock.rpc, horizon: vi.fn() }));
vi.mock("@/lib/stellar/events", () => ({ pollEventsFor: vi.fn(async () => 1) }));
vi.mock("@/lib/stellar/config", () => ({
  getFactoryAddress: async () => "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
}));
vi.mock("@/lib/stellar/trigger", () => ({ prepareTriggerTx: mock.deposit }));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  soroswapRouterAddress: () => ROUTER,
  stellarRelayerAddress: () => OWNER,
}));
vi.mock("@/lib/api/v1/execution-payments", () => ({
  prepareExecutionPayment: mock.policyPrepare,
  submitExecutionPayment: mock.policySubmit,
}));
vi.mock("@/lib/api/v1/conditional-execution-payments", () => ({
  prepareConditionalExecutionPayment: mock.conditionalPrepare,
  submitConditionalExecutionPayment: mock.conditionalSubmit,
}));

import { POST as prepareRoute } from "@/app/api/v1/deployments/[id]/execute/route";
import { POST as submitRoute } from "@/app/api/v1/deployments/[id]/execute/submit/route";
import { acquireWaitSlot } from "@/lib/api/v1/wait-slots";
import { hashApiToken } from "@/lib/auth/api-token";
import { peekRateLimit } from "@/lib/rate-limit";
import { buildProtectedSwapTransaction } from "@/lib/stellar/prepare-protected-swap";
import { SwapIntentSchema, type SwapIntent } from "@/lib/swap-payments/schema";
import { recogniseSwapSnapshots } from "@/lib/swap-payments/recognition";
import { prepareSwapPayment, submitSwapPayment } from "@/lib/swap-payments/service";
import { paymentMethods } from "@/packages/sdk/src/payment";
import type { PaiflowTransport } from "@/packages/sdk/src/transport";

const PREREQUISITES =
  "`from` must be a funded account on this network: it pays the deposit and the fee, and signs the envelope. For issued assets, the sender and payout recipients must hold trustlines for the assets they transfer; a missing trustline reverts the whole pipeline.";
const scratch = scratchDatabase();
const NOW = 1_797_900_022;
/** New for each test: one transaction hash belongs to one deployment. */
let PAYER: Keypair;
let db: PrismaClient;
let ownerId: string;
let flowId: string;
let protectedFixture: SwapFixture;
/** This test's deployment and its token. */
let fixture: SwapFixture;
let id: string;
let token: string;

type Snapshots = Partial<
  Record<"graphSnapshot" | "paramsSnapshot" | "pipelineSnapshot", unknown>
> & { unsignedXdr?: string | null };

async function deploy(snapshots: Snapshots = {}) {
  const row = await db.deployment.create({
    data: {
      ownerId,
      flowId,
      network: "testnet",
      status: "CONFIRMED",
      ...({ ...fixture.deployment, id: undefined, ...snapshots } as object),
    } as Prisma.DeploymentUncheckedCreateInput,
  });
  const plaintext = `pfk_${randomUUID().replaceAll("-", "")}${randomUUID().replaceAll("-", "")}`;
  await db.deploymentApiToken.create({
    data: {
      deploymentId: row.id,
      createdById: ownerId,
      tokenHash: hashApiToken(plaintext),
      tokenPrefix: plaintext.slice(0, 12),
    },
  });
  return { id: row.id, token: plaintext };
}
async function use(built: SwapFixture, snapshots?: Snapshots) {
  // A copy, so a test can change one live contract.
  fixture = {
    ...built,
    instances: Object.fromEntries(
      Object.entries(built.instances).map(([role, { hash, storage }]) => [
        role,
        { hash, storage: { ...storage } },
      ]),
    ) as SwapFixture["instances"],
  };
  answerSwapRpc(mock.rpc, fixture);
  ({ id, token } = await deploy(snapshots));
}
async function build(...args: Parameters<typeof swapDeployment>) {
  mock.rpc._getLedgerEntries.mockResolvedValue(deployRpc.account());
  mock.rpc.simulateTransaction.mockResolvedValue(deployRpc.simulation());
  const built = await swapDeployment(...args);
  return built;
}

const callPrepare = (body: object = {}, query = "") =>
  prepareRoute(
    request(`/api/v1/deployments/${id}/execute${query}`, {
      token,
      body: { amount: SWAP_AMOUNT, from: PAYER.publicKey(), ...body },
    }),
    ctx(id),
  );
const callSubmit = (signedXdr: string, query = "?wait=false", body: object = {}) =>
  submitRoute(
    request(`/api/v1/deployments/${id}/execute/submit${query}`, {
      token,
      body: { signedXdr, ...body },
    }),
    ctx(id),
  );
const json = async (response: Response, status = 200) => {
  const body = await response.json();
  expect(body, JSON.stringify(body)).toMatchObject(status === 200 ? { data: {} } : { error: {} });
  expect(response.status).toBe(status);
  return body;
};
const decode = (value: string) =>
  TransactionBuilder.fromXDR(value, Networks.TESTNET) as Transaction;
/** A signed copy: signing changes the transaction it is given. */
function sign(tx: Transaction | string, ...signers: Keypair[]) {
  const copy = decode(typeof tx === "string" ? tx : tx.toXDR());
  for (const signer of signers.length ? signers : [PAYER]) copy.sign(signer);
  return copy.toXDR();
}
const intents = () =>
  db.walletControlIntent.findMany({
    where: { deploymentId: id },
    orderBy: { createdAt: "asc" },
  });
const audits = async (action?: string) =>
  (await db.auditLog.findMany({ where: { ...(action ? { action } : {}) } })).filter(
    (row) => (row.metadata as { deploymentId?: string } | null)?.deploymentId === id,
  );

/** One prepared payment, with RPC's call history cleared. */
async function prepared() {
  const { data } = await json(await callPrepare());
  const row = (await intents()).at(-1)!;
  for (const fn of Object.values(mock.rpc)) fn.mockClear();
  return {
    row,
    tx: decode(data.xdr),
    signed: sign(data.xdr),
    intent: SwapIntentSchema.parse(row.executionIntent),
  };
}
function expectNoRpc() {
  for (const fn of Object.values(mock.rpc)) expect(fn).not.toHaveBeenCalled();
}
/** Refused before sending: named, audited without an envelope, and still payable. */
async function expectRefused(
  response: Response,
  expected: { check?: string; reason?: string; message?: RegExp; status?: number },
  row?: { id: string },
) {
  const { error } = await json(response, expected.status ?? 422);
  // Only a refusal that looked the payment up may say what the network has. A plain deposit is
  // not looked up, but may still have been sent.
  if (mock.rpc.getTransaction.mock.calls.length === 0)
    expect(error.message).not.toMatch(
      expected.reason === "plain_deposit"
        ? /not found on the network/i
        : /not found on the network|check transaction/i,
    );
  expect(error.fields?.check).toEqual(expected.check ? [expected.check] : undefined);
  if (expected.check && (expected.status ?? 422) === 422)
    expect(error.message).toMatch(
      new RegExp(`^Swap payment refused: ${expected.check} check failed \\(`),
    );
  if (expected.message) expect(error.message).toMatch(expected.message);
  expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
  const [refusal, ...others] = await audits("SWAP_PAYMENT_SUBMIT_REFUSED");
  expect(others).toEqual([]);
  expect(refusal).toMatchObject({ userId: ownerId });
  const metadata = refusal!.metadata as Record<string, unknown>;
  expect(metadata).toMatchObject({
    deploymentId: id,
    path: "api",
    tokenType: "deployment_token",
    tokenId: expect.any(String),
    message: error.message,
  });
  expect(metadata.check).toBe(expected.check);
  expect(metadata.reason).toBe(expected.reason);
  expect(metadata.intent).toBe(row?.id);
  expectNoEnvelope(refusal);
  expect(await db.signedTransaction.count({ where: { deploymentId: id } })).toBe(0);
  if (row)
    expect(await db.walletControlIntent.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject(
      { state: "PREPARED", submittedAt: null },
    );
  return metadata;
}
/** Base64 XDR of a transaction envelope starts with its type (`AAAAA…`). */
function expectNoEnvelope(value: unknown) {
  const text = JSON.stringify(value);
  expect(text).not.toMatch(/AAAAA/);
  expect(text.length).toBeLessThan(2_000);
}

beforeAll(async () => {
  mock.client = db = await scratch.start();
  ownerId = (await db.user.create({ data: { username: "swap-api", passwordHash: "x" } })).id;
  flowId = (
    await db.flow.create({
      data: { ownerId, name: "Swap", templateKind: "SWAPPER", graph: {}, parameters: {} },
    })
  ).id;
  protectedFixture = await build();
}, 120_000);
afterAll(() => scratch.stop());
beforeEach(async () => {
  vi.resetAllMocks();
  PAYER = Keypair.random();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW * 1000 });
  await use(protectedFixture);
});
afterEach(() => vi.useRealTimers());

describe("prepare, sign, submit", () => {
  it("wait=true: accepts the prepared transaction and returns its result", async () => {
    const { row, tx, signed } = await prepared();
    mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
    expect(await json(await callSubmit(signed, ""))).toEqual({
      data: { txHash: row.txHash, network: "testnet", status: "SUCCESS", ledger: LEDGER + 5 },
    });
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
    const [sent] = mock.rpc.sendTransaction.mock.calls[0] as [Transaction];
    expect(sent.toXDR()).toBe(signed);
    expect(sent.hash().equals(tx.hash())).toBe(true);
    expect((await intents())[0]).toMatchObject({ state: "SUCCESS", ledger: LEDGER + 5 });
  });
  it("wait=false: answers PENDING once the network has it", async () => {
    const { row, signed } = await prepared();
    expect(await json(await callSubmit(signed))).toEqual({
      data: { txHash: row.txHash, network: "testnet", status: "PENDING" },
    });
    expect(mock.rpc.getTransaction).not.toHaveBeenCalled();
    expect((await intents())[0]).toMatchObject({ state: "SUBMITTING" });
  });
  it("wait=true: reports a payment that failed on-chain", async () => {
    const { signed } = await prepared();
    mock.rpc.getTransaction.mockResolvedValue({ status: "FAILED", ledger: LEDGER + 5 });
    expect((await json(await callSubmit(signed, ""))).data).toMatchObject({
      status: "FAILED",
      error: { code: "ONCHAIN_FAILED" },
    });
    expect((await intents())[0]).toMatchObject({ state: "FAILED" });
  });
  it("re-reads the contracts and simulates exactly the signed bytes before sending", async () => {
    const { signed } = await prepared();
    await json(await callSubmit(signed));
    expect(mock.rpc._getLedgerEntries).toHaveBeenCalledTimes(1);
    expect(mock.rpc.simulateTransaction).toHaveBeenCalledTimes(1);
    const [simulated, , mode] = mock.rpc.simulateTransaction.mock.calls[0]!;
    expect((simulated as Transaction).toXDR()).toBe(signed);
    expect(mode).toBe("enforce");
    const order = (fn: { mock: { invocationCallOrder: number[] } }) =>
      fn.mock.invocationCallOrder[0]!;
    expect(order(mock.rpc._getLedgerEntries)).toBeLessThan(order(mock.rpc.simulateTransaction));
    expect(order(mock.rpc.simulateTransaction)).toBeLessThan(order(mock.rpc.sendTransaction));
  });
  it("stores the intent the record describes, and returns only the legacy response fields", async () => {
    const { data } = await json(await callPrepare());
    const [row, ...others] = await intents();
    expect(others).toEqual([]);
    const intent = SwapIntentSchema.parse(row!.executionIntent);
    const tx = decode(data.xdr);
    expect(data).toEqual({
      xdr: row!.unsignedXdr,
      networkPassphrase: Networks.TESTNET,
      network: "testnet",
      expiresAt: new Date((NOW + 50) * 1000).toISOString(),
    });
    expect(tx.signatures).toHaveLength(0);
    expect(row).toMatchObject({
      deploymentId: id,
      network: "testnet",
      nodeId: "in",
      contractAddress: fixture.contracts.trigger,
      action: "swap.execute",
      walletAddress: PAYER.publicKey(),
      txHash: tx.hash().toString("hex"),
      maxTime: String(NOW + 50),
      preparationLedger: LEDGER,
      state: "PREPARED",
      executionArtifacts: null,
      mutationIntent: null,
      idempotencyKeyHash: null,
      requestDigest: null,
      hostedAccessHash: null,
    });
    expect(intent).toMatchObject({
      deploymentId: id,
      payer: PAYER.publicKey(),
      amountStroops: SWAP_AMOUNT,
      stateLedger: LEDGER,
    });
  });
  it("two open intents for one payer can both be prepared, and both paid", async () => {
    const [first, second] = [await prepared(), await prepared()];
    expect(first.intent.nonce).not.toBe(second.intent.nonce);
    expect((await intents()).map((row) => row.state)).toEqual(["PREPARED", "PREPARED"]);
    await json(await callSubmit(second.signed));
    expect((await intents()).map((row) => row.state)).toEqual(["PREPARED", "SUBMITTING"]);
    await json(await callSubmit(first.signed));
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(2);
  });
  it("ignores an Idempotency-Key: every preparation is a fresh quote", async () => {
    const call = () => {
      const req = request(`/api/v1/deployments/${id}/execute`, {
        token,
        body: { amount: SWAP_AMOUNT, from: PAYER.publicKey() },
      });
      req.headers.set("idempotency-key", "order:1");
      return prepareRoute(req, ctx(id));
    };
    await json(await call());
    await json(await call());
    expect((await intents()).map((row) => row.idempotencyKeyHash)).toEqual([null, null]);
  });
  it("accepts an amount with leading zeros, as before, and stores the plain number", async () => {
    await json(await callPrepare({ amount: `00${SWAP_AMOUNT}` }));
    expect((await intents())[0]!.executionIntent).toMatchObject({ amountStroops: SWAP_AMOUNT });
  });
  it("audits the preparation and the send as API executions, without an envelope", async () => {
    const { row, signed } = await prepared();
    await json(await callSubmit(signed));
    const rows = await audits();
    expect(rows.map((entry) => entry.action).sort()).toEqual([
      "API_EXECUTE_PREPARED",
      "API_EXECUTE_SUBMITTED",
    ]);
    const metadata = (action: string) => rows.find((entry) => entry.action === action)!.metadata;
    expect(metadata("API_EXECUTE_PREPARED")).toMatchObject({
      intent: row.id,
      txHash: row.txHash,
      from: PAYER.publicKey(),
      amount: SWAP_AMOUNT,
      protectedSwap: true,
      tokenType: "deployment_token",
    });
    expect(metadata("API_EXECUTE_SUBMITTED")).toMatchObject({
      intent: row.id,
      txHash: row.txHash,
      method: "swap.execute",
    });
    rows.forEach(expectNoEnvelope);
    expect(await db.signedTransaction.findMany({ where: { deploymentId: id } })).toMatchObject([
      { txHash: row.txHash, kind: "API_EXECUTE", signerAddress: PAYER.publicKey() },
    ]);
  });
  it("SDK 0.3.0 parses the prepare and submit responses", async () => {
    const parse = (data: unknown) => {
      const transport = {
        request: async (spec: { parse: (value: unknown) => unknown }) => spec.parse(data),
      } as unknown as PaiflowTransport;
      return paymentMethods(transport, id).execute;
    };
    const { data } = await json(await callPrepare());
    expect(
      await parse(data).prepare({ amount: SWAP_AMOUNT, from: PAYER.publicKey() }),
    ).toMatchObject({ xdr: data.xdr, network: "testnet" });
    const signedXdr = sign(data.xdr);
    const pending = (await json(await callSubmit(signedXdr))).data;
    expect(await parse(pending).submit({ signedXdr }, { wait: false })).toMatchObject({
      status: "PENDING",
    });
    mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
    const final = (await json(await callSubmit(signedXdr, ""))).data;
    expect(await parse(final).submit({ signedXdr })).toMatchObject({
      status: "SUCCESS",
      ledger: LEDGER + 5,
    });
  });
});

describe("no stored intent: refused with no RPC call at all", () => {
  const refused = { reason: "no_matching_intent", message: /^No matching intent/ };
  it("a well-formed swap payment Paiflow never prepared", async () => {
    const { row, signed } = await prepared();
    await db.walletControlIntent.delete({ where: { id: row.id } });
    expect(await expectRefused(await callSubmit(signed), refused)).toMatchObject({
      txHash: row.txHash,
      payer: PAYER.publicKey(),
    });
    expectNoRpc();
  });
  it("another nonce", async () => {
    const { intent } = await prepared();
    const other = await buildProtectedSwapTransaction(
      { ...intent, nonce: "ab".repeat(32) },
      new Account(PAYER.publicKey(), "41"),
    );
    mock.rpc.simulateTransaction.mockClear();
    await expectRefused(await callSubmit(sign(other)), refused);
    expectNoRpc();
  });
  it.each<[string, () => Promise<Prisma.WalletControlIntentUpdateInput>]>([
    [
      "an intent of another deployment",
      async () => ({ deployment: { connect: { id: (await deploy()).id } } }),
    ],
    ["an intent of another payer", async () => ({ walletAddress: OWNER })],
    ["an intent of another action", async () => ({ action: "payment.execute" })],
    ["an intent of another network", async () => ({ network: "mainnet" })],
  ])("%s", async (_name, change) => {
    const { row, signed } = await prepared();
    await db.walletControlIntent.update({ where: { id: row.id }, data: await change() });
    await expectRefused(await callSubmit(signed), refused);
    expectNoRpc();
  });
  it("two intents with the same nonce, which cannot be told apart", async () => {
    const { row, signed } = await prepared();
    const { id: _id, executionIntent, ...copy } = row;
    await db.walletControlIntent.create({
      data: {
        ...copy,
        executionIntent: executionIntent as Prisma.InputJsonValue,
        mutationIntent: undefined,
        executionArtifacts: undefined,
        txHash: "ab".repeat(32),
      },
    });
    await expectRefused(await callSubmit(signed), refused);
    expectNoRpc();
  });
  it.each<[string, number, () => xdr.ScVal]>([
    ["a nonce that is not bytes", 3, () => xdr.ScVal.scvVoid()],
    ["a payer that is not an address", 0, () => xdr.ScVal.scvVoid()],
    [
      "a payer address of a type the SDK cannot read",
      0,
      () =>
        xdr.ScVal.scvAddress(
          xdr.ScAddress.scAddressTypeMuxedContract(
            new xdr.MuxedContract({
              id: xdr.Uint64.fromString("7"),
              contractId: Buffer.alloc(32, 1) as unknown as xdr.ContractId,
            }),
          ),
        ),
    ],
  ])("%s", async (_name, index, value) => {
    const { tx } = await prepared();
    const retyped = altered(tx, (raw) => {
      raw.operations()[0]!.body().invokeHostFunctionOp().hostFunction().invokeContract().args()[
        index
      ] = value();
    });
    await expectRefused(await callSubmit(sign(retyped)), refused);
    expectNoRpc();
  });
});

describe("altered after preparation, then signed by the payer: refused by name, no RPC call", () => {
  const rebuilt = (changes: Partial<SwapIntent>) => async (_tx: Transaction, intent: SwapIntent) =>
    buildProtectedSwapTransaction({ ...intent, ...changes }, new Account(PAYER.publicKey(), "41"));
  const edited = (change: (raw: xdr.Transaction) => void) => async (tx: Transaction) =>
    altered(tx, change);
  it.each<[string, string, (tx: Transaction, intent: SwapIntent) => Promise<Transaction>]>([
    ["amount", "a different XLM amount", rebuilt({ amountStroops: "100000001" })],
    ["tokens", "a different input token", rebuilt({ asset: otherContract() })],
    ["tokens", "a different output token", rebuilt({ assetOut: otherContract() })],
    [
      "minimum",
      "a min_out one stroop lower",
      (tx, intent) =>
        rebuilt({ minOutStroops: (BigInt(intent.minOutStroops) - 1n).toString() })(tx, intent),
    ],
    [
      "expiry",
      "a later expires_at_ledger",
      (tx, intent) => rebuilt({ expiresAtLedger: intent.expiresAtLedger + 1 })(tx, intent),
    ],
    [
      "time_bounds",
      "a later maxTime",
      (tx, intent) => rebuilt({ maxTime: String(Number(intent.maxTime) + 1) })(tx, intent),
    ],
    [
      "auth",
      "an authorization without the nested transfer",
      edited((raw) => {
        const [entry] = raw.operations()[0]!.body().invokeHostFunctionOp().auth();
        entry!.rootInvocation().subInvocations([]);
      }),
    ],
    ["envelope", "a raised fee", edited((raw) => raw.fee(raw.fee() + 1))],
    ["envelope", "an added memo", edited((raw) => raw.memo(xdr.Memo.memoText("refund")))],
    [
      "envelope",
      "another sequence number",
      edited((raw) => raw.seqNum(xdr.Int64.fromString("99"))),
    ],
  ])("%s: %s", async (check, _name, change) => {
    const { row, tx, intent } = await prepared();
    const changed = sign(await change(tx, intent));
    mock.rpc.simulateTransaction.mockClear();
    const metadata = await expectRefused(await callSubmit(changed), { check }, row);
    expect(metadata).toMatchObject({
      payer: PAYER.publicKey(),
      txHash: decode(changed).hash().toString("hex"),
    });
    expectNoRpc();
  });
  it("expiry: altered and expired", async () => {
    const { row, tx } = await prepared();
    vi.setSystemTime((NOW + 50) * 1000);
    const changed = sign(altered(tx, (raw) => raw.fee(raw.fee() + 1)));
    await expectRefused(
      await callSubmit(changed),
      { check: "expiry", message: /\(the prepared transaction has expired\)$/ },
      row,
    );
    expectNoRpc();
  });
  it.each<[string, (tx: Transaction) => string]>([
    ["unsigned", (tx) => tx.toXDR()],
    ["signed by another key", (tx) => sign(tx, Keypair.random())],
  ])("expiry: the prepared transaction, %s and expired", async (_name, change) => {
    const { row, tx } = await prepared();
    vi.setSystemTime((NOW + 50) * 1000);
    await expectRefused(await callSubmit(change(tx)), { check: "expiry" }, row);
    expectNoRpc();
  });
  it("is sent one second before maxTime", async () => {
    const { signed } = await prepared();
    vi.setSystemTime((NOW + 49) * 1000);
    await json(await callSubmit(signed));
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
  });
  it("fails closed on a stored intent it cannot read", async () => {
    const { row, signed, intent } = await prepared();
    await db.walletControlIntent.update({
      where: { id: row.id },
      data: { executionIntent: { ...intent, flowType: "another" } },
    });
    await expectRefused(await callSubmit(signed), { status: 500 }, row);
    expectNoRpc();
  });
});

describe("the payer's signature: refused with no RPC call", () => {
  it.each<[string, (tx: Transaction) => string]>([
    ["unsigned", (tx) => tx.toXDR()],
    ["signed by another key", (tx) => sign(tx, Keypair.random())],
    [
      "signed for another network",
      (tx) => {
        const other = TransactionBuilder.fromXDR(tx.toXDR(), Networks.PUBLIC) as Transaction;
        other.sign(PAYER);
        return other.toXDR();
      },
    ],
  ])("%s", async (_name, change) => {
    const { row, tx } = await prepared();
    await expectRefused(
      await callSubmit(change(tx)),
      { status: 403, message: /signed by the required wallet/ },
      row,
    );
    expectNoRpc();
  });
});

describe("not a protected swap payment: refused with no RPC call", () => {
  it("a plain deposit into this deployment's trigger", async () => {
    const deposit = signedEnvelope({ signer: PAYER, contract: fixture.contracts.trigger });
    const hash = decode(deposit).hash().toString("hex");
    const { message } = await expectRefused(await callSubmit(deposit), {
      reason: "plain_deposit",
      message: /^This deployment takes protected swap payments only/,
    });
    expect(message).toContain(`check transaction ${hash} before paying again`);
    expectNoRpc();
  });
  it("another function of the trigger", async () => {
    const other = signedEnvelope({
      signer: PAYER,
      contract: fixture.contracts.trigger,
      fn: "execute_v1",
    });
    await expectRefused(await callSubmit(other), { reason: "not_protected_swap" });
    expectNoRpc();
  });
  it("the prepared call sent to another contract", async () => {
    const { tx } = await prepared();
    const elsewhere = altered(tx, (raw) => {
      raw
        .operations()[0]!
        .body()
        .invokeHostFunctionOp()
        .hostFunction()
        .invokeContract()
        .contractAddress(address(otherContract()).address());
    });
    await expectRefused(await callSubmit(sign(elsewhere)), { reason: "not_protected_swap" });
    expectNoRpc();
  });
  it("the prepared call with a second operation", async () => {
    const { tx } = await prepared();
    const payment = Operation.payment({
      destination: OWNER,
      asset: Asset.native(),
      amount: "1",
    });
    const two = altered(tx, (raw) => void raw.operations().push(payment));
    await expectRefused(await callSubmit(sign(two)), { reason: "not_protected_swap" });
    expectNoRpc();
  });
  it("a body intent, and an envelope that does not decode, without an audit row", async () => {
    const { row, signed } = await prepared();
    await json(await callSubmit(signed, "?wait=false", { intent: row.id }), 422);
    await json(await callSubmit("not-a-transaction"), 422);
    expect(await audits("SWAP_PAYMENT_SUBMIT_REFUSED")).toEqual([]);
    expectNoRpc();
  });
});

describe("a plain deposit that was already submitted here: its status, never a send", () => {
  const plainDeposit = (signer = PAYER) => {
    const deposit = signedEnvelope({ signer, contract: fixture.contracts.trigger });
    return { deposit, txHash: decode(deposit).hash().toString("hex") };
  };
  /** What the plain-deposit path stores before it sends anything. */
  const record = (
    txHash: string,
    data: Partial<Prisma.SignedTransactionUncheckedCreateInput> = {},
  ) =>
    db.signedTransaction.create({
      data: {
        txHash,
        signerAddress: PAYER.publicKey(),
        kind: "API_EXECUTE",
        network: "testnet",
        deploymentId: id,
        ...data,
      },
    });
  async function expectReported(deposit: string, expected: object) {
    expect((await json(await callSubmit(deposit, ""))).data).toMatchObject(expected);
    expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
    expect(await audits("SWAP_PAYMENT_SUBMIT_REFUSED")).toEqual([]);
  }
  it.each(["TRIGGER", "API_EXECUTE"] as const)("%s, landed: from the database", async (kind) => {
    const { deposit, txHash } = plainDeposit();
    await record(txHash, { kind, outcome: "CONFIRMED", ledger: LEDGER - 9 });
    await expectReported(deposit, { txHash, status: "SUCCESS", ledger: LEDGER - 9 });
    expectNoRpc();
  });
  it("landed after its result was last read", async () => {
    const { deposit, txHash } = plainDeposit();
    await record(txHash, { outcome: "ACCEPTED", acceptedAt: new Date() });
    mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER - 9 });
    await expectReported(deposit, { txHash, status: "SUCCESS", ledger: LEDGER - 9 });
  });
  it("known only from its ingested event", async () => {
    const { deposit, txHash } = plainDeposit();
    await db.contractEvent.create({
      data: {
        deploymentId: id,
        eventId: txHash,
        kind: "RECEIVE",
        ledger: LEDGER - 9,
        txHash,
        payload: {},
        occurredAt: new Date(),
      },
    });
    await expectReported(deposit, { txHash, status: "SUCCESS", ledger: LEDGER - 9 });
  });
  it("known only from the audit log", async () => {
    const { deposit, txHash } = plainDeposit();
    await db.auditLog.create({
      data: { action: "API_EXECUTE_SUBMITTED", metadata: { deploymentId: id, txHash } },
    });
    mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER - 9 });
    await expectReported(deposit, { txHash, status: "SUCCESS" });
  });
  it("stored but never sent: UNKNOWN, not paid and not on its way", async () => {
    const { deposit, txHash } = plainDeposit();
    await record(txHash);
    await expectReported(deposit, { txHash, status: "UNKNOWN" });
  });
  it("turned down by the network: REJECTED", async () => {
    const { deposit, txHash } = plainDeposit();
    await record(txHash, { outcome: "REJECTED", failureCode: "RPC_REJECTED" });
    await expectReported(deposit, { txHash, status: "REJECTED" });
  });
  it("a failed lookup is an error, not a refusal", async () => {
    const { deposit, txHash } = plainDeposit();
    await record(txHash);
    mock.rpc.getTransaction.mockRejectedValue(new Error("down"));
    expect((await json(await callSubmit(deposit), 502)).error.code).toBe("UPSTREAM_RPC");
    expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
    expect(await audits("SWAP_PAYMENT_SUBMIT_REFUSED")).toEqual([]);
  });
  it("on a deployment record that does not match its flow", async () => {
    const pipelineSnapshot = structuredClone(
      protectedFixture.deployment.pipelineSnapshot,
    ) as Prisma.JsonObject[];
    pipelineSnapshot[1]!.nodeId = "other";
    await use(protectedFixture, { pipelineSnapshot });
    const { deposit, txHash } = plainDeposit();
    await record(txHash, { outcome: "CONFIRMED", ledger: LEDGER - 9 });
    await expectReported(deposit, { txHash, status: "SUCCESS" });
    const { error } = await json(await callSubmit(plainDeposit(Keypair.random()).deposit), 422);
    expect(error.fields).toEqual({ check: ["wiring"] });
    expect(error.message).toMatch(/check transaction [0-9a-f]{64} before paying again/);
  });
  it.each<[string, (txHash: string, other: string) => Promise<unknown>]>([
    [
      "submitted for another deployment",
      (txHash, deploymentId) => record(txHash, { deploymentId }),
    ],
    [
      "ingested for another deployment",
      (txHash, deploymentId) =>
        db.contractEvent.create({
          data: {
            deploymentId,
            eventId: txHash,
            kind: "RECEIVE",
            ledger: LEDGER - 9,
            txHash,
            payload: {},
            occurredAt: new Date(),
          },
        }),
    ],
    [
      "audited for another deployment",
      (txHash, deploymentId) =>
        db.auditLog.create({
          data: { action: "API_EXECUTE_SUBMITTED", metadata: { deploymentId, txHash } },
        }),
    ],
    ["the deploy transaction", (txHash) => record(txHash, { kind: "DEPLOY" })],
    [
      "only prepared",
      (txHash) =>
        db.walletSubmissionPreparation.create({
          data: {
            deploymentId: id,
            network: "testnet",
            kind: "TRIGGER",
            method: "deposit",
            txHash,
            sourceAddress: PAYER.publicKey(),
            contractAddress: fixture.contracts.trigger,
            maxTime: String(NOW + 50),
            snapshotDigest: "x",
          },
        }),
    ],
  ])("%s does not count: refused, and nothing is revealed", async (_name, store) => {
    const { deposit, txHash } = plainDeposit();
    const refusal = (await json(await callSubmit(deposit), 422)).error;
    await store(txHash, (await deploy()).id);
    expect((await json(await callSubmit(deposit), 422)).error).toEqual(refusal);
    expectNoRpc();
  });
});

describe("the last checks before a first send: nothing is sent and the intent stays payable", () => {
  /** With the cause gone, the same signed transaction goes through. */
  async function stillPayable(signed: string) {
    answerSwapRpc(mock.rpc, { ...protectedFixture });
    expect((await json(await callSubmit(signed))).data.status).toBe("PENDING");
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
  }
  it("wiring: the live swapper no longer runs the trusted code", async () => {
    const { row, signed } = await prepared();
    fixture.instances.swapper.hash = "5e".repeat(32);
    await expectRefused(await callSubmit(signed), { check: "wiring" }, row);
    expect(mock.rpc.simulateTransaction).not.toHaveBeenCalled();
    await stillPayable(signed);
  });
  it("recipient: the live Pay contract pays someone else", async () => {
    const { row, signed } = await prepared();
    fixture.instances.payer.storage.Recipient = address(OWNER);
    await expectRefused(await callSubmit(signed), { check: "recipient" }, row);
    expect(mock.rpc.simulateTransaction).not.toHaveBeenCalled();
    await stillPayable(signed);
  });
  it("wiring: the stored intent was prepared for another code hash", async () => {
    const { row, signed, intent } = await prepared();
    await db.walletControlIntent.update({
      where: { id: row.id },
      data: {
        executionIntent: {
          ...intent,
          codeHashes: { ...intent.codeHashes, swapper: "5e".repeat(32) },
        },
      },
    });
    await expectRefused(
      await callSubmit(signed),
      { check: "wiring", message: /swapper code/ },
      row,
    );
  });
  it("an RPC failure on the ledger read is an error, not a refusal", async () => {
    const { row, signed } = await prepared();
    mock.rpc._getLedgerEntries.mockRejectedValue(new Error("https://rpc.example?key=secret"));
    const metadata = await expectRefused(
      await callSubmit(signed),
      { status: 502, reason: "rpc_unavailable", message: /wiring and recipient checks/ },
      row,
    );
    expect(JSON.stringify(metadata)).not.toContain("secret");
    await stillPayable(signed);
  });
  it.each<[string, RegExp, () => object]>([
    [
      "a failing simulation",
      /Soroswap would return less/,
      () => ({
        _parsed: true,
        id: "1",
        latestLedger: LEDGER,
        events: [],
        error: `HostError: Error(Contract, #507)\n[Diagnostic Event] contract:${ROUTER}, topics:[error, Error(Contract, #507)]`,
      }),
    ],
    [
      "a resource shortfall",
      /more instructions/,
      () => ({ transactionData: swapResources().setResources(8_284_159, 260, 2_292) }),
    ],
    ["a fee shortfall", /higher resource fee/, () => ({ minResourceFee: "437847" })],
  ])("simulation: %s", async (_name, message, change) => {
    const { row, signed } = await prepared();
    mock.rpc.simulateTransaction.mockImplementation(async (tx: Transaction) => {
      const answer = change();
      return "error" in answer ? answer : { ...swapSimulation(tx), ...answer };
    });
    await expectRefused(await callSubmit(signed), { check: "simulation", message }, row);
    await stillPayable(signed);
  });
  it("simulation: an RPC error", async () => {
    const { row, signed } = await prepared();
    mock.rpc.simulateTransaction.mockRejectedValue(new Error("unavailable"));
    await expectRefused(
      await callSubmit(signed),
      { status: 502, reason: "rpc_unavailable", message: /simulation check/ },
      row,
    );
    await stillPayable(signed);
  });
  it("a deployment that closes while the payment is being checked", async () => {
    const { row, signed } = await prepared();
    mock.rpc.simulateTransaction.mockImplementation(async (tx: Transaction) => {
      await db.deployment.update({
        where: { id },
        data: { serviceState: "RETIRING", retirementRequestedAt: new Date() },
      });
      return swapSimulation(tx);
    });
    await expectRefused(await callSubmit(signed), { status: 409 }, row);
  });
});

describe("the prepared transaction itself is looked up once before it is refused (decision 16)", () => {
  type Prepared = Awaited<ReturnType<typeof prepared>>;
  const failSimulation = () =>
    mock.rpc.simulateTransaction.mockResolvedValue({
      _parsed: true,
      id: "1",
      latestLedger: LEDGER,
      events: [],
      error: "HostError: the nonce was used",
    });
  /** What makes each check refuse a payment that nobody altered. */
  const causes: Array<[string, (payment: Prepared) => unknown]> = [
    ["simulation", failSimulation],
    ["expiry", () => vi.setSystemTime((NOW + 50) * 1000)],
    ["wiring", () => (fixture.instances.swapper.hash = "5e".repeat(32))],
    ["recipient", () => (fixture.instances.payer.storage.Recipient = address(OWNER))],
    [
      "floor",
      ({ row, intent }) =>
        db.walletControlIntent.update({
          where: { id: row.id },
          data: {
            executionIntent: {
              ...intent,
              floor: {
                ...intent.floor,
                amountStroops: (BigInt(intent.minOutStroops) + 1n).toString(),
              },
            },
          },
        }),
    ],
  ];
  const cases = causes.flatMap(([check, cause]) =>
    ["", "?wait=false"].map((query) => [check, query || "?wait=true", cause] as const),
  );
  async function expectNothingRefusedOrSent() {
    expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
    expect(await audits("SWAP_PAYMENT_SUBMIT_REFUSED")).toEqual([]);
    expect(await db.signedTransaction.count({ where: { deploymentId: id } })).toBe(0);
  }

  it.each(cases)(
    "%s, %s: a payment the payer broadcast is reported as paid",
    async (_check, query, cause) => {
      const payment = await prepared();
      await cause(payment);
      mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
      const expected = {
        txHash: payment.row.txHash,
        network: "testnet",
        status: "SUCCESS",
        ledger: LEDGER + 5,
      };
      expect((await json(await callSubmit(payment.signed, query))).data).toEqual(expected);
      expect(mock.rpc.getTransaction).toHaveBeenCalledExactlyOnceWith(payment.row.txHash);
      expect((await intents())[0]).toMatchObject({ state: "SUCCESS", ledger: LEDGER + 5 });
      await expectNothingRefusedOrSent();
      // Recorded, so submitting it again needs no lookup.
      expect((await json(await callSubmit(payment.signed, query))).data).toEqual(expected);
      expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(1);
      await expectNothingRefusedOrSent();
    },
  );
  it.each(causes)("%s: a payment that failed on-chain is reported as failed", async (_c, cause) => {
    const payment = await prepared();
    await cause(payment);
    mock.rpc.getTransaction.mockResolvedValue({ status: "FAILED", ledger: LEDGER + 5 });
    for (let i = 0; i < 2; i++)
      expect((await json(await callSubmit(payment.signed))).data).toMatchObject({
        txHash: payment.row.txHash,
        status: "FAILED",
        ledger: LEDGER + 5,
        error: { code: "ONCHAIN_FAILED" },
      });
    expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(1);
    expect((await intents())[0]).toMatchObject({ state: "FAILED", ledger: LEDGER + 5 });
    await expectNothingRefusedOrSent();
  });
  const notFound = (hash: string) =>
    ` It was not found on the network. If you already sent it yourself, check transaction ${hash} before paying again.`;
  /** The reason each cause gave before the lookup existed. */
  const reasons: Record<string, RegExp> = {
    simulation: /^Swap payment refused: simulation check failed \(.+\)\.$/,
    expiry:
      /^Swap payment refused: expiry check failed \(the prepared transaction has expired\)\.$/,
    wiring:
      /^Swap payment refused: wiring check failed \(the swapper contract does not run the trusted code\)\.$/,
    recipient:
      /^Swap payment refused: recipient check failed \(the recipient differs from the deployed configuration\)\.$/,
    floor: /^Swap payment refused: floor check failed \(.+\)\.$/,
  };
  /** The refusal's own reason, then exactly one sentence about the original payment. */
  function expectReasonAndHash(message: unknown, reason: RegExp, hash: string) {
    const text = String(message);
    expect(text.endsWith(notFound(hash))).toBe(true);
    expect(text.slice(0, -notFound(hash).length)).toMatch(reason);
  }
  it.each(cases)(
    "%s, %s: a payment the network does not have is refused by name, with its reason and hash",
    async (check, query, cause) => {
      const payment = await prepared();
      await cause(payment);
      const response = await callSubmit(payment.signed, query);
      const { error } = await response.clone().json();
      const metadata = await expectRefused(response, { check }, { id: payment.row.id });
      expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(1);
      expectReasonAndHash(metadata.message, reasons[check]!, payment.row.txHash);
      // The simulation's diagnostics survive; the other checks have none.
      expect(error.details).toEqual(
        check === "simulation" ? expect.stringContaining("the nonce was used") : undefined,
      );
    },
  );
  it("a closed deployment: the conflict keeps its reason and names the hash", async () => {
    const { row, signed } = await prepared();
    mock.rpc.simulateTransaction.mockImplementation(async (tx: Transaction) => {
      await db.deployment.update({
        where: { id },
        data: { serviceState: "RETIRING", retirementRequestedAt: new Date() },
      });
      return swapSimulation(tx);
    });
    const { message } = await expectRefused(await callSubmit(signed), { status: 409 }, row);
    expectReasonAndHash(message, /^Deployment .+\.$/, row.txHash);
    expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(1);
  });
  describe("maxTime passes between the expiry check and the shared submission's own", () => {
    /** The clock moves while the shared submission reads the intent again. */
    async function expireBetweenChecks() {
      const payment = await prepared();
      vi.setSystemTime((NOW + 49) * 1000);
      const find = db.walletControlIntent.findFirst.bind(db.walletControlIntent);
      const spy = vi.spyOn(db.walletControlIntent, "findFirst").mockImplementationOnce(((
        args: Prisma.WalletControlIntentFindFirstArgs,
      ) => {
        vi.setSystemTime((NOW + 50) * 1000);
        return find(args);
      }) as never);
      return { ...payment, spy };
    }
    it("not found: refused with its reason and the hash", async () => {
      const { row, signed, spy } = await expireBetweenChecks();
      try {
        const { message } = await expectRefused(await callSubmit(signed), { status: 409 }, row);
        expectReasonAndHash(message, /^Preparation expired; .+\.$/, row.txHash);
        expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(1);
        expect(mock.rpc._getLedgerEntries).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });
    it("landed: reported as paid", async () => {
      const { row, signed, spy } = await expireBetweenChecks();
      mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
      try {
        expect((await json(await callSubmit(signed))).data).toMatchObject({
          txHash: row.txHash,
          status: "SUCCESS",
        });
        expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(1);
        await expectNothingRefusedOrSent();
      } finally {
        spy.mockRestore();
      }
    });
  });
  it.each(
    causes.flatMap(([check, cause]) =>
      ["throws", "is unclear"].map((how) => [check, how, cause] as const),
    ),
  )(
    "%s: when the lookup %s, the result is unconfirmed and not refused",
    async (_check, how, cause) => {
      const payment = await prepared();
      await cause(payment);
      if (how === "throws")
        mock.rpc.getTransaction.mockRejectedValue(new Error("https://rpc.example?key=secret"));
      else mock.rpc.getTransaction.mockResolvedValue({ status: "TRY_AGAIN" });
      const metadata = await expectRefused(
        await callSubmit(payment.signed),
        {
          status: 502,
          reason: "rpc_unavailable",
          message: new RegExp(
            `could not be confirmed. This request sent nothing. Check transaction ${payment.row.txHash} before`,
          ),
        },
        { id: payment.row.id },
      );
      expect(JSON.stringify(metadata)).not.toContain("secret");
      expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(1);
    },
  );
  it("a deployment that closes meanwhile: the payment is still reported", async () => {
    const { row, signed } = await prepared();
    mock.rpc.simulateTransaction.mockImplementation(async (tx: Transaction) => {
      await db.deployment.update({
        where: { id },
        data: { serviceState: "RETIRING", retirementRequestedAt: new Date() },
      });
      return swapSimulation(tx);
    });
    mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
    expect((await json(await callSubmit(signed))).data).toMatchObject({
      txHash: row.txHash,
      status: "SUCCESS",
    });
    await expectNothingRefusedOrSent();
  });
  it("an RPC failure in a check is not a refusal, so nothing is looked up", async () => {
    const { row, signed } = await prepared();
    mock.rpc.simulateTransaction.mockRejectedValue(new Error("unavailable"));
    await expectRefused(
      await callSubmit(signed),
      { status: 502, reason: "rpc_unavailable", message: /simulation check/ },
      row,
    );
    expect(mock.rpc.getTransaction).not.toHaveBeenCalled();
  });
  it("a payment that passes every check is sent without a lookup", async () => {
    const { signed } = await prepared();
    await json(await callSubmit(signed));
    expect(mock.rpc.getTransaction).not.toHaveBeenCalled();
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
  });
  it("one another request claims during the lookup is on its way, not refused", async () => {
    const { row, signed } = await prepared();
    failSimulation();
    mock.rpc.getTransaction.mockImplementation(async () => {
      await db.walletControlIntent.update({
        where: { id: row.id },
        data: { state: "SUBMITTING", submittedAt: new Date() },
      });
      return { status: "NOT_FOUND" };
    });
    expect((await json(await callSubmit(signed))).data).toEqual({
      txHash: row.txHash,
      network: "testnet",
      status: "UNKNOWN",
    });
    expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(1);
    await expectNothingRefusedOrSent();
  });
  it("one another request claims just after a failed check is on its way, not refused", async () => {
    const { row, signed } = await prepared();
    failSimulation();
    const find = db.walletControlIntent.findUnique.bind(db.walletControlIntent);
    const spy = vi.spyOn(db.walletControlIntent, "findUnique").mockImplementationOnce(((
      args: Prisma.WalletControlIntentFindUniqueArgs,
    ) =>
      find(args).then(async (before) => {
        await db.walletControlIntent.update({
          where: { id: row.id },
          data: { state: "SUBMITTING", submittedAt: new Date() },
        });
        return before;
      })) as never);
    try {
      expect((await json(await callSubmit(signed))).data.status).toBe("UNKNOWN");
      expect(spy).toHaveBeenCalled();
      await expectNothingRefusedOrSent();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("already sent: one send, however often it is submitted", () => {
  it("returns the stored status without re-checking or simulating", async () => {
    const { row, signed } = await prepared();
    await json(await callSubmit(signed));
    mock.rpc._getLedgerEntries.mockClear();
    mock.rpc.simulateTransaction.mockClear();
    // Neither the clock nor the contracts matter to a payment that was sent.
    vi.setSystemTime((NOW + 500) * 1000);
    fixture.instances.swapper.hash = "5e".repeat(32);
    mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
    for (let i = 0; i < 2; i++)
      expect((await json(await callSubmit(signed))).data).toEqual({
        txHash: row.txHash,
        network: "testnet",
        status: "SUCCESS",
        ledger: LEDGER + 5,
      });
    expect(mock.rpc._getLedgerEntries).not.toHaveBeenCalled();
    expect(mock.rpc.simulateTransaction).not.toHaveBeenCalled();
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
    expect(await audits("SWAP_PAYMENT_SUBMIT_REFUSED")).toEqual([]);
  });
  it("two simultaneous submits of one signed transaction send it once", async () => {
    const { row, signed } = await prepared();
    // Hold both at the last read, so both have seen an unsent intent.
    let waiting = 0;
    let release!: () => void;
    const both = new Promise<void>((resolve) => (release = resolve));
    mock.rpc.simulateTransaction.mockImplementation(async (tx: Transaction) => {
      if (++waiting === 2) release();
      await both;
      return swapSimulation(tx);
    });
    const results = await Promise.all([callSubmit(signed), callSubmit(signed)]);
    for (const result of results)
      expect((await json(result)).data).toMatchObject({
        txHash: row.txHash,
        status: expect.stringMatching(/^(PENDING|UNKNOWN)$/),
      });
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
    expect(await db.signedTransaction.count({ where: { deploymentId: id } })).toBe(1);
    expect(await audits("API_EXECUTE_SUBMITTED")).toHaveLength(1);
  });
  it("a request whose twin landed first gets the payment's status, not a refusal", async () => {
    const { row, signed } = await prepared();
    let twin: Response | undefined;
    mock.rpc.simulateTransaction.mockImplementationOnce(async () => {
      // The other request sends it and it lands; this simulation then sees a used nonce.
      twin = await callSubmit(signed);
      mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
      return { _parsed: true, id: "1", latestLedger: LEDGER, events: [], error: "nonce used" };
    });
    expect((await json(await callSubmit(signed))).data).toMatchObject({
      txHash: row.txHash,
      status: "SUCCESS",
    });
    expect((await json(twin!)).data.status).toBe("PENDING");
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
    expect(await audits("SWAP_PAYMENT_SUBMIT_REFUSED")).toEqual([]);
  });
  it("a retry after an ambiguous send does not send again", async () => {
    const { row, signed } = await prepared();
    mock.rpc.sendTransaction.mockRejectedValue(new Error("socket hang up"));
    expect((await json(await callSubmit(signed))).data).toEqual({
      txHash: row.txHash,
      network: "testnet",
      status: "UNKNOWN",
    });
    mock.rpc.sendTransaction.mockResolvedValue({ status: "PENDING" });
    expect((await json(await callSubmit(signed))).data.status).toBe("UNKNOWN");
    mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
    expect((await json(await callSubmit(signed))).data.status).toBe("SUCCESS");
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
  });
  it("an RPC failure while looking up a sent payment is not recorded as a refusal", async () => {
    const { signed } = await prepared();
    await json(await callSubmit(signed));
    mock.rpc.getTransaction.mockRejectedValue(new Error("unavailable"));
    await json(await callSubmit(signed), 502);
    expect(await audits("SWAP_PAYMENT_SUBMIT_REFUSED")).toEqual([]);
  });
  it("another transaction with a sent payment's nonce is refused, not sent", async () => {
    const { row, tx, signed } = await prepared();
    await json(await callSubmit(signed));
    for (const fn of Object.values(mock.rpc)) fn.mockClear();
    const other = sign(altered(tx, (raw) => raw.fee(raw.fee() + 1)));
    await json(await callSubmit(other), 422);
    expectNoRpc();
    expect((await audits("SWAP_PAYMENT_SUBMIT_REFUSED"))[0]!.metadata).toMatchObject({
      intent: row.id,
      txHash: decode(other).hash().toString("hex"),
    });
  });
});

describe("a preparation that cannot be protected stores and returns nothing", () => {
  async function expectNotPrepared(
    response: Response,
    status: number,
    metadata: Record<string, unknown>,
  ) {
    const { error } = await json(response, status);
    expect(await intents()).toEqual([]);
    const [refusal, ...others] = await audits();
    expect(others).toEqual([]);
    expect(refusal).toMatchObject({
      action: "SWAP_PAYMENT_PREPARE_REFUSED",
      userId: ownerId,
      metadata: { path: "api", payer: PAYER.publicKey(), message: error.message, ...metadata },
    });
    expectNoEnvelope(refusal);
    // Fails closed: never the plain deposit.
    expect(mock.deposit).not.toHaveBeenCalled();
    return error;
  }
  it("wiring: a live contract that does not run the trusted code", async () => {
    fixture.instances.trigger.hash = OLD_HASHES.trigger;
    const error = await expectNotPrepared(await callPrepare(), 422, { check: "wiring" });
    expect(error.fields).toEqual({ check: ["wiring"] });
    expect(mock.rpc.simulateTransaction).not.toHaveBeenCalled();
  });
  it("recipient: a live Pay contract that pays someone else", async () => {
    fixture.instances.payer.storage.Recipient = address(OWNER);
    await expectNotPrepared(await callPrepare(), 422, { check: "recipient" });
  });
  it("wiring: a deployment record that does not match its flow, with no RPC call", async () => {
    const pipelineSnapshot = structuredClone(
      protectedFixture.deployment.pipelineSnapshot,
    ) as Prisma.JsonObject[];
    pipelineSnapshot[1]!.nodeId = "other";
    await use(protectedFixture, { pipelineSnapshot });
    await expectNotPrepared(await callPrepare(), 422, { check: "wiring" });
    const deposit = signedEnvelope({ signer: PAYER, contract: fixture.contracts.trigger });
    expect((await json(await callSubmit(deposit), 422)).error.fields).toEqual({
      check: ["wiring"],
    });
    expectNoRpc();
  });
  it("an RPC failure on the ledger read is an error, never the legacy path", async () => {
    mock.rpc._getLedgerEntries.mockRejectedValue(new Error("unavailable"));
    await expectNotPrepared(await callPrepare(), 502, { reason: "rpc_unavailable" });
  });
  it("a simulation that reverts", async () => {
    const healthy = mock.rpc.simulateTransaction.getMockImplementation()!;
    mock.rpc.simulateTransaction.mockImplementation(async (tx: Transaction, leeway?: object) =>
      leeway
        ? { _parsed: true, id: "1", latestLedger: LEDGER, events: [], error: "HostError: x" }
        : healthy(tx),
    );
    await expectNotPrepared(await callPrepare(), 422, {});
  });
  it("a payer account that does not exist", async () => {
    const healthy = mock.rpc._getLedgerEntries.getMockImplementation()!;
    mock.rpc._getLedgerEntries.mockImplementation(async (...keys: xdr.LedgerKey[]) =>
      keys[0]!.switch().name === "account"
        ? { latestLedger: LEDGER, entries: [] }
        : healthy(...keys),
    );
    await expectNotPrepared(await callPrepare(), 402, {});
  });
  // The payer's page says these in its own words (`app-path.test.ts`).
  it("keeps the partner's own text for a payer who can't pay", async () => {
    const healthy = mock.rpc.simulateTransaction.getMockImplementation()!;
    const { trigger } = fixture.contracts;
    mock.rpc.simulateTransaction.mockImplementation(async (tx: Transaction, leeway?: object) =>
      leeway ? revertedSimulation(103, [{ contract: trigger }]) : healthy(tx),
    );
    expect((await json(await callPrepare(), 422)).error).toMatchObject({
      code: "VALIDATION",
      message:
        "The payer's balance is too low for this amount, or the flow doesn't accept the amount. Add funds or change the amount, then prepare the payment again. " +
        PREREQUISITES,
    });
    const entries = mock.rpc._getLedgerEntries.getMockImplementation()!;
    mock.rpc._getLedgerEntries.mockImplementation(async (...keys: xdr.LedgerKey[]) =>
      keys[0]!.switch().name === "account"
        ? { latestLedger: LEDGER, entries: [] }
        : entries(...keys),
    );
    expect((await json(await callPrepare(), 402)).error).toMatchObject({
      code: "INSUFFICIENT_FUNDS",
      message: `The \`from\` account does not exist on this network. ${PREREQUISITES}`,
    });
  });
  it("execution arguments, as on the legacy branch", async () => {
    await json(await callPrepare({ arguments: { version: 1, inputs: [] } }), 422);
    expect(await intents()).toEqual([]);
    expectNoRpc();
  });
});

describe("every other deployment keeps its path, with no new RPC call", () => {
  const xlmPay = (nodeId = "pay") => pay(nodeId, { fullAmount: true, asset: native });
  const split = {
    id: "split",
    type: "split",
    config: { asset: usdc, recipients: [{ address: OWNER, mode: "percentage", bps: 10_000 }] },
  };
  const legacy: Array<[string, () => Promise<void>]> = [
    [
      "Receive -> Pay",
      () =>
        use(protectedFixture, {
          graphSnapshot: { nodes: [receive(), xlmPay()], edges: [edge("in", "pay")] },
        }),
    ],
    ["an old swap deployment", async () => use(await build(swapGraph(), OLD_HASHES))],
    [
      "a swap deployment whose trigger build is unknown",
      () => use(protectedFixture, { unsignedXdr: null }),
    ],
    [
      "Swap -> Split",
      () =>
        use(protectedFixture, {
          graphSnapshot: {
            nodes: [receive(), swap(), split],
            edges: [edge("in", "swap"), edge("swap", "split")],
          },
        }),
    ],
    [
      "Swap -> Pay -> Pay",
      () =>
        use(protectedFixture, {
          graphSnapshot: {
            nodes: [
              receive(),
              swap(),
              pay("pay", { percentage: 50, mode: "percentage" }),
              pay("b"),
            ],
            edges: [edge("in", "swap"), edge("swap", "pay"), edge("pay", "b")],
          },
        }),
    ],
  ];
  it.each(legacy)("%s: prepares and submits the plain deposit", async (_name, setUp) => {
    await setUp();
    for (const fn of Object.values(mock.rpc)) fn.mockClear();
    const deposit = signedEnvelope({ signer: PAYER, contract: fixture.contracts.trigger });
    mock.deposit.mockResolvedValue({ xdr: deposit });
    expect((await json(await callPrepare())).data.xdr).toBe(deposit);
    expect(mock.deposit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ contractAddress: fixture.contracts.trigger, amount: SWAP_AMOUNT }),
    );
    expectNoRpc();
    expect((await json(await callSubmit(deposit))).data.status).toBe("PENDING");
    // `getTransaction` is the legacy branch's own replay lookup.
    expect(mock.rpc._getLedgerEntries).not.toHaveBeenCalled();
    expect(mock.rpc.simulateTransaction).not.toHaveBeenCalled();
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
    expect(await intents()).toEqual([]);
    expect((await audits("API_EXECUTE_PREPARED"))[0]!.metadata).not.toHaveProperty("protectedSwap");
  });
  it.each(legacy)("%s: still refuses execute_swap_v1", async (_name, setUp) => {
    await setUp();
    for (const fn of Object.values(mock.rpc)) fn.mockClear();
    const swapCall = signedEnvelope({
      signer: PAYER,
      contract: fixture.contracts.trigger,
      fn: "execute_swap_v1",
    });
    const { error } = await json(await callSubmit(swapCall), 422);
    expect(error.message).toMatch(/must call deposit/);
    expectNoRpc();
  });
  it("policy-v1: its own branch runs first", async () => {
    await use(protectedFixture, {
      graphSnapshot: { ...swapGraph(), fieldPolicies: { version: 1, nodes: [] } },
    });
    mock.policyPrepare.mockResolvedValue({ txHash: "ab".repeat(32), intent: randomUUID() });
    mock.policySubmit.mockResolvedValue({ status: "PENDING" });
    await json(await callPrepare());
    await json(await callSubmit(signedEnvelope()));
    expect(mock.policyPrepare).toHaveBeenCalledTimes(1);
    expect(mock.policySubmit).toHaveBeenCalledTimes(1);
    expect(await intents()).toEqual([]);
    expectNoRpc();
  });
  it("version 2: its own branch runs first, and a conditional deployment needs it", async () => {
    await use(protectedFixture, { paramsSnapshot: { version: 2, generation: "conditional-v2" } });
    await json(await callPrepare(), 422);
    await json(await callSubmit(signedEnvelope()), 422);
    mock.conditionalPrepare.mockResolvedValue({ txHash: "ab".repeat(32), intent: randomUUID() });
    await json(await callPrepare({ arguments: { version: 2, inputs: [] } }, "?version=2"));
    expect(mock.conditionalPrepare).toHaveBeenCalledTimes(1);
    mock.conditionalSubmit.mockResolvedValue({ status: "PENDING" });
    await json(await callSubmit(signedEnvelope(), "?version=2"));
    expect(mock.conditionalSubmit).toHaveBeenCalledTimes(1);
    expect(await intents()).toEqual([]);
    expectNoRpc();
  });
});

describe("whose requests they are", () => {
  /** What the route passes on for each kind of token. */
  async function asCaller(tokenType: "deployment_token" | "developer_token") {
    const deployment = await db.deployment.findUniqueOrThrow({ where: { id } });
    const recognition = recogniseSwapSnapshots(deployment);
    if (recognition.kind !== "candidate") throw new Error("Not a candidate");
    const { id: tokenId } =
      tokenType === "deployment_token"
        ? await db.deploymentApiToken.findFirstOrThrow({ where: { deploymentId: id } })
        : await db.developerApiToken.create({
            data: {
              ownerId,
              tokenHash: randomUUID(),
              tokenPrefix: "pfd",
              permission: "READ_OPERATE",
            },
          });
    const caller = { path: "api", ip: "127.0.0.1", tokenId, tokenType } as const;
    return { deployment, recognition, caller };
  }
  it.each(["deployment_token", "developer_token"] as const)(
    "a %s is named in the audit log, and its waits share its own places",
    async (tokenType) => {
      const input = await asCaller(tokenType);
      const { tokenId } = input.caller;
      const deposit = signedEnvelope({ signer: PAYER, contract: fixture.contracts.trigger });
      await expect(
        submitSwapPayment({ ...input, signedXdr: deposit, wait: false }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      expect((await audits("SWAP_PAYMENT_SUBMIT_REFUSED"))[0]).toMatchObject({
        userId: ownerId,
        metadata: { tokenId, tokenType },
      });
      mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
      const pay = async () =>
        (await submitSwapPayment({ ...input, signedXdr: (await prepared()).signed, wait: true }))
          .status;
      const keys = [tokenId, `developer:${tokenId}`];
      if (tokenType === "developer_token") keys.reverse();
      const fill = (key: string) => Promise.all([1, 2, 3].map(() => acquireWaitSlot(key)));
      await fill(keys[1]!);
      // More than there are places, one after another: each is given back.
      for (let i = 0; i < 4; i++) expect(await pay()).toBe("SUCCESS");
      await fill(keys[0]!);
      expect(await pay()).toBe("PENDING");
    },
  );
  it("an unexpected error keeps its own text out of the audit log", async () => {
    const { signed } = await prepared();
    const find = vi
      .spyOn(db.walletControlIntent, "findMany")
      .mockRejectedValueOnce(new Error(`could not read ${signed}`));
    await json(await callSubmit(signed), 500);
    find.mockRestore();
    const [refusal] = await audits("SWAP_PAYMENT_SUBMIT_REFUSED");
    expect(refusal!.metadata).toMatchObject({ message: "Unexpected error" });
    expectNoEnvelope(refusal);
  });
});

describe("the same service without a token, for the app routes (#1334)", () => {
  const caller = { path: "app", ip: "127.0.0.1" } as const;
  async function deployment() {
    const row = await db.deployment.findUniqueOrThrow({ where: { id } });
    const recognition = recogniseSwapSnapshots(row);
    if (recognition.kind !== "candidate") throw new Error("Not a candidate");
    return { deployment: row, recognition, caller };
  }
  it("prepares and sends as a trigger payment", async () => {
    const input = await deployment();
    const {
      prepared: { xdr: unsigned },
    } = await prepareSwapPayment({
      ...input,
      payer: PAYER.publicKey(),
      amountStroops: SWAP_AMOUNT,
    });
    expect(await audits()).toEqual([]);
    const result = await submitSwapPayment({ ...input, signedXdr: sign(unsigned), wait: false });
    expect(result.status).toBe("PENDING");
    expect(await db.signedTransaction.findMany({ where: { deploymentId: id } })).toMatchObject([
      { kind: "TRIGGER", apiTokenId: null },
    ]);
    expect(await audits()).toMatchObject([
      {
        action: "DEPLOY_TRIGGER",
        metadata: { method: "swap.execute", tokenType: "public_wallet" },
      },
    ]);
  });
  it("reports an expired payment the payer broadcast", async () => {
    const input = await deployment();
    const { row, signed } = await prepared();
    vi.setSystemTime((NOW + 50) * 1000);
    mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
    expect(await submitSwapPayment({ ...input, signedXdr: signed, wait: true })).toMatchObject({
      txHash: row.txHash,
      status: "SUCCESS",
    });
    expect(await audits("SWAP_PAYMENT_SUBMIT_REFUSED")).toEqual([]);
  });
  it("reports a plain deposit it already submitted, from that transaction's own allowance", async () => {
    const deposit = signedEnvelope({ signer: PAYER, contract: fixture.contracts.trigger });
    const txHash = decode(deposit).hash().toString("hex");
    await db.signedTransaction.create({
      data: {
        txHash,
        signerAddress: PAYER.publicKey(),
        kind: "TRIGGER",
        network: "testnet",
        deploymentId: id,
      },
    });
    expect(
      await submitSwapPayment({ ...(await deployment()), signedXdr: deposit, wait: true }),
    ).toMatchObject({ txHash, status: "UNKNOWN" });
    expect(await peekRateLimit(`v1:transaction-rpc:public-swap:${txHash}`)).toMatchObject({
      count: 1,
    });
    expect(await peekRateLimit(`v1:transaction-rpc:${id}`)).toMatchObject({ count: 0 });
    expect(await audits()).toEqual([]);
  });
  it("audits a refusal with no user and no token", async () => {
    await expect(
      submitSwapPayment({
        ...(await deployment()),
        signedXdr: signedEnvelope({ signer: PAYER, contract: fixture.contracts.trigger }),
        wait: false,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const [refusal] = await audits();
    expect(refusal).toMatchObject({ action: "SWAP_PAYMENT_SUBMIT_REFUSED", userId: null });
    expect(refusal!.metadata).toMatchObject({ path: "app", reason: "plain_deposit" });
    expect(refusal!.metadata).not.toHaveProperty("tokenId");
  });
});
