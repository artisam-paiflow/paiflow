/**
 * Protected swaps on the public app routes, `POST /api/deployments/:id/protected-swap/prepare`
 * and `…/submit` (#1334). The routes, their service admission, rate limits, intent storage, claim
 * and audit run for real against PostgreSQL; only the RPC client is mocked. A refusal test changes
 * one thing and is named after the first check that catches it. SOW §6.1 D2, app path. The API
 * path has the same cases in `api-path.test.ts`.
 */
import { randomBytes, randomUUID } from "node:crypto";
import {
  Account,
  Asset,
  Keypair,
  MuxedAccount,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import type { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEDGER,
  OLD_HASHES,
  OWNER,
  RECIPIENT,
  ROUTER,
  SWAP_AMOUNT,
  address,
  altered,
  answerSwapRpc,
  deployRpc,
  edge,
  invokedCall,
  native,
  otherContract,
  pay,
  quoteSimulation,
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
// No request here has a session, and none may need one.
vi.mock("@/lib/auth", () => ({
  requireSession: () => Promise.reject(new Error("A public route asked for a session")),
  getSessionUser: async () => null,
}));
vi.mock("@/lib/stellar/client", () => ({ sorobanRpc: () => mock.rpc, horizon: vi.fn() }));
vi.mock("@/lib/stellar/events", () => ({ pollEventsFor: vi.fn(async () => 1) }));
vi.mock("@/lib/stellar/config", () => ({
  getFactoryAddress: async () => "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
}));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  soroswapRouterAddress: () => ROUTER,
  stellarRelayerAddress: () => OWNER,
}));

import { POST as prepareRoute } from "@/app/api/deployments/[id]/protected-swap/prepare/route";
import { POST as submitRoute } from "@/app/api/deployments/[id]/protected-swap/submit/route";
import { acquireWaitSlot } from "@/lib/api/v1/wait-slots";
import { peekRateLimit, rateLimit } from "@/lib/rate-limit";
import { buildProtectedSwapTransaction } from "@/lib/stellar/prepare-protected-swap";
import { recogniseSwapSnapshots } from "@/lib/swap-payments/recognition";
import { getTransactionStatus } from "@/lib/api/v1/transaction-status";
import {
  SwapIntentSchema,
  SwapPrepareResponseSchema,
  type SwapIntent,
} from "@/lib/swap-payments/schema";
import { submitSwapPayment } from "@/lib/swap-payments/service";
import { swapPaymentTerms } from "@/lib/swap-payments/terms";

const scratch = scratchDatabase();
const NOW = 1_797_900_022;
const MIN_OUT = "57307628";
let PAYER: Keypair;
let db: PrismaClient;
let ownerId: string;
let flowId: string;
let protectedFixture: SwapFixture;
let fixture: SwapFixture;
let id: string;
/** A new address for each test: the limits are per address, and counted in this process. */
let ip: string;
let addresses = 0;
const newIp = () => `198.51.${100 + (++addresses >> 8)}.${addresses & 255}`;

async function deploy(data: object = {}) {
  const row = await db.deployment.create({
    data: {
      ownerId,
      flowId,
      network: "testnet",
      status: "CONFIRMED",
      ...({ ...fixture.deployment, id: undefined, ...data } as object),
    } as Prisma.DeploymentUncheckedCreateInput,
  });
  return row.id;
}
async function use(built: SwapFixture, data?: object) {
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
  id = await deploy(data);
}
async function build(...args: Parameters<typeof swapDeployment>) {
  mock.rpc._getLedgerEntries.mockResolvedValue(deployRpc.account());
  mock.rpc.simulateTransaction.mockResolvedValue(deployRpc.simulation());
  return swapDeployment(...args);
}

type Call = { id?: string; ip?: string; rawBody?: string };
function post(
  action: "prepare" | "submit",
  query: string,
  body: object,
  { id: target = id, ip: from = ip, rawBody }: Call = {},
) {
  const req = request(`/api/deployments/${target}/protected-swap/${action}${query}`, {
    body,
    rawBody,
  });
  req.headers.set("x-forwarded-for", from);
  return (action === "prepare" ? prepareRoute : submitRoute)(req, ctx(target));
}
const callPrepare = (body: object = {}, call?: Call, query = "") =>
  post("prepare", query, { amount: SWAP_AMOUNT, userAddress: PAYER.publicKey(), ...body }, call);
const callSubmit = (signedXdr: string, query = "?wait=false", body: object = {}, call?: Call) =>
  post("submit", query, { signedXdr, ...body }, call);
const json = async (response: Response, status = 200) => {
  const body = await response.json();
  expect(body, JSON.stringify(body)).toMatchObject(status === 200 ? { data: {} } : { error: {} });
  expect(response.status).toBe(status);
  return body;
};
const decode = (value: string) =>
  TransactionBuilder.fromXDR(value, Networks.TESTNET) as Transaction;
/** A signed copy: signing changes the transaction it is given. */
function sign(tx: Transaction | string, signer = PAYER) {
  const copy = decode(typeof tx === "string" ? tx : tx.toXDR());
  copy.sign(signer);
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
/** Base64 XDR of a transaction envelope starts with its type (`AAAAA…`). */
function expectNoEnvelope(value: unknown) {
  const text = JSON.stringify(value);
  expect(text).not.toMatch(/AAAAA/);
  expect(text.length).toBeLessThan(2_000);
}
/** Refused before sending: named, audited with no user, token or envelope, and still payable. */
async function expectRefused(
  response: Response,
  expected: { check?: string; reason?: string; message?: RegExp; status?: number },
  row?: { id: string },
) {
  const { error } = await json(response, expected.status ?? 422);
  // Only a refusal that looked the payment up may say what the network has.
  if (mock.rpc.getTransaction.mock.calls.length === 0)
    expect(error.message).not.toMatch(
      expected.reason === "plain_deposit"
        ? /not found on the network/i
        : /not found on the network|check transaction/i,
    );
  expect(error.fields?.check).toEqual(expected.check ? [expected.check] : undefined);
  if (expected.check)
    expect(error.message).toMatch(
      new RegExp(`^Swap payment refused: ${expected.check} check failed \\(`),
    );
  if (expected.message) expect(error.message).toMatch(expected.message);
  expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
  const [refusal, ...others] = await audits("SWAP_PAYMENT_SUBMIT_REFUSED");
  expect(others).toEqual([]);
  expect(refusal).toMatchObject({ userId: null, ip });
  const metadata = refusal!.metadata as Record<string, unknown>;
  expect(metadata).toMatchObject({ deploymentId: id, path: "app", message: error.message });
  expect(metadata).not.toHaveProperty("tokenId");
  expect(metadata).not.toHaveProperty("tokenType");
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
/** Nothing at all was stored for this deployment, not even an audit row. */
async function expectNothingStored() {
  expect(await intents()).toEqual([]);
  expect(await audits()).toEqual([]);
  expect(await db.signedTransaction.count({ where: { deploymentId: id } })).toBe(0);
}
/** Uses up an allowance as that many requests would, up to `count` in all. The real requests
 * before it must already be counted there, which shows that the routes use this very key. */
async function spend(key: string, requests: number, count: number) {
  expect(await peekRateLimit(key)).toMatchObject({ count: requests });
  for (let i = requests; i < count; i++) await rateLimit(key, count, 60);
}
const closeDeployment = () =>
  db.deployment.update({
    where: { id },
    data: { serviceState: "RETIRING", retirementRequestedAt: new Date() },
  });

beforeAll(async () => {
  mock.client = db = await scratch.start();
  ownerId = (await db.user.create({ data: { username: "swap-app", passwordHash: "x" } })).id;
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
  ip = newIp();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW * 1000 });
  await use(protectedFixture);
});
afterEach(() => vi.useRealTimers());

describe("prepare, sign, submit, with no login and no token", () => {
  it("wait=true, the default: sends the prepared transaction and returns its result", async () => {
    const { row, signed } = await prepared();
    mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
    expect(await json(await callSubmit(signed, ""))).toEqual({
      data: { txHash: row.txHash, network: "testnet", status: "SUCCESS", ledger: LEDGER + 5 },
    });
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
    expect((mock.rpc.sendTransaction.mock.calls[0]![0] as Transaction).toXDR()).toBe(signed);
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
  });
  it("re-reads the contracts, then simulates the signed bytes, then sends", async () => {
    const { signed } = await prepared();
    await json(await callSubmit(signed));
    const [simulated, , mode] = mock.rpc.simulateTransaction.mock.calls[0]!;
    expect((simulated as Transaction).toXDR()).toBe(signed);
    expect(mode).toBe("enforce");
    const order = (fn: { mock: { invocationCallOrder: number[] } }) =>
      fn.mock.invocationCallOrder[0]!;
    expect(order(mock.rpc._getLedgerEntries)).toBeLessThan(order(mock.rpc.simulateTransaction));
    expect(order(mock.rpc.simulateTransaction)).toBeLessThan(order(mock.rpc.sendTransaction));
  });
  it("returns the unsigned transaction, its network, its expiry and the stored terms", async () => {
    const { data } = await json(await callPrepare());
    const [row] = await intents();
    expect(data).toEqual({
      xdr: row!.unsignedXdr,
      networkPassphrase: Networks.TESTNET,
      network: "testnet",
      expiresAt: new Date((NOW + 50) * 1000).toISOString(),
      serverTime: new Date(NOW * 1000).toISOString(),
      terms: swapPaymentTerms(SwapIntentSchema.parse(row!.executionIntent)),
    });
    expect(SwapPrepareResponseSchema.parse(data)).toEqual(data);
    expect(decode(data.xdr).signatures).toHaveLength(0);
    expect(row).toMatchObject({
      action: "swap.execute",
      walletAddress: PAYER.publicKey(),
      contractAddress: fixture.contracts.trigger,
      state: "PREPARED",
      maxTime: String(NOW + 50),
      hostedAccessHash: null,
    });
  });
  // SOW §6.3: what the payer is shown is what they sign and what the recipient gets. The router
  // quotes 57,886,492 stroops, so `min_out` is that less 1%, rounded up.
  it.each<[string, object, object]>([
    [
      "full amount",
      { fullAmount: true },
      { setting: { mode: "full" }, minimumStroops: MIN_OUT, remainder: "none" },
    ],
    [
      "a percentage that does not divide evenly",
      { mode: "percentage", percentage: 12.5 },
      {
        setting: { mode: "percentage", percentageBps: 1_250 },
        // 7,163,453.5
        minimumStroops: "7163453",
        remainder: "always",
      },
    ],
    [
      "a fixed amount below min_out",
      { mode: "fixed", amountStroops: "5000000" },
      {
        setting: { mode: "fixed", amountStroops: "5000000" },
        minimumStroops: "5000000",
        remainder: "always",
      },
    ],
    [
      "a fixed amount above min_out",
      { mode: "fixed", amountStroops: "60000000" },
      {
        setting: { mode: "fixed", amountStroops: "60000000" },
        minimumStroops: MIN_OUT,
        remainder: "possible",
      },
    ],
  ])("terms, stored intent and transaction agree: Pay %s", async (_name, payConfig, recipient) => {
    await use(await build(swapGraph(payConfig)));
    const { data } = await json(await callPrepare());
    const intent = SwapIntentSchema.parse((await intents())[0]!.executionIntent);
    const [payer, asset, amount, , expiry, assetOut, minOut] = invokedCall(decode(data.xdr))
      .args()
      .map((arg) => scValToNative(arg));
    expect(payer).toBe(PAYER.publicKey());
    expect(data.terms).toEqual({
      amountStroops: String(amount),
      estimatedOutStroops: intent.quote.amountOutStroops,
      minOutStroops: String(minOut),
      expiresAtLedger: expiry,
      recipient: { address: RECIPIENT, ...recipient },
      contracts: {
        trigger: fixture.contracts.trigger,
        swapper: fixture.contracts.swapper,
        pay: fixture.contracts.payer,
        asset,
        assetOut,
      },
    });
    expect(data.terms.amountStroops).toBe(SWAP_AMOUNT);
    expect(data.terms.minOutStroops).toBe(MIN_OUT);
    expect(decode(data.xdr).timeBounds!.maxTime).toBe(String(Date.parse(data.expiresAt) / 1000));
  });
  it("serverTime is read before any work, however long the quote takes", async () => {
    const answer = mock.rpc._getLedgerEntries.getMockImplementation()!;
    mock.rpc._getLedgerEntries.mockImplementationOnce(async (...keys: unknown[]) => {
      vi.setSystemTime((NOW + 7) * 1000);
      return answer(...keys);
    });
    const { data } = await json(await callPrepare());
    expect(data.serverTime).toBe(new Date(NOW * 1000).toISOString());
    expect(Date.parse(data.expiresAt)).toBe((NOW + 7 + 50) * 1000);
  });
  it("records the send as a trigger payment with no user and no token", async () => {
    const { row, signed } = await prepared();
    expect(await audits()).toEqual([]);
    await json(await callSubmit(signed));
    const rows = await audits();
    expect(rows).toMatchObject([
      {
        action: "DEPLOY_TRIGGER",
        userId: null,
        ip,
        metadata: {
          txHash: row.txHash,
          intent: row.id,
          method: "swap.execute",
          tokenType: "public_wallet",
        },
      },
    ]);
    rows.forEach(expectNoEnvelope);
    expect(await db.signedTransaction.findMany({ where: { deploymentId: id } })).toMatchObject([
      { txHash: row.txHash, kind: "TRIGGER", signerAddress: PAYER.publicKey(), apiTokenId: null },
    ]);
  });
  it("two open intents for one payer can both be paid", async () => {
    const [first, second] = [await prepared(), await prepared()];
    await json(await callSubmit(second.signed));
    await json(await callSubmit(first.signed));
    // `prepared()` clears the call history before each of these two sends.
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(2);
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
      async () => ({ deployment: { connect: { id: await deploy() } } }),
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
    await expectRefused(await callSubmit(changed), { check }, row);
    expectNoRpc();
  });
  it("expiry: altered and expired", async () => {
    const { row, tx } = await prepared();
    vi.setSystemTime((NOW + 50) * 1000);
    const changed = sign(altered(tx, (raw) => raw.fee(raw.fee() + 1)));
    await expectRefused(await callSubmit(changed), { check: "expiry" }, row);
    expectNoRpc();
  });
});

describe("the payer's signature: refused with no RPC call", () => {
  const unsigned = (tx: Transaction) => tx.toXDR();
  const byAnother = (tx: Transaction) => sign(tx, Keypair.random());
  it.each<[string, (tx: Transaction) => string]>([
    ["unsigned", unsigned],
    ["signed by another key", byAnother],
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
  it.each<[string, (tx: Transaction) => string]>([
    ["unsigned", unsigned],
    ["signed by another key", byAnother],
  ])("expiry: the prepared transaction, %s and expired", async (_name, change) => {
    const { row, tx } = await prepared();
    vi.setSystemTime((NOW + 50) * 1000);
    await expectRefused(await callSubmit(change(tx)), { check: "expiry" }, row);
    expectNoRpc();
  });
});

describe("not a protected swap payment: refused with no RPC call", () => {
  it("a plain deposit into this deployment's trigger", async () => {
    const deposit = signedEnvelope({ signer: PAYER, contract: fixture.contracts.trigger });
    await expectRefused(await callSubmit(deposit), {
      reason: "plain_deposit",
      message: /^This deployment takes protected swap payments only/,
    });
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
  it.each([
    ["wiring and recipient checks", "_getLedgerEntries"],
    ["simulation check", "simulateTransaction"],
  ] as const)("an RPC failure in the %s is an error, not a refusal", async (name, method) => {
    const { row, signed } = await prepared();
    mock.rpc[method].mockRejectedValue(new Error("https://rpc.example?key=secret"));
    const metadata = await expectRefused(
      await callSubmit(signed),
      { status: 502, reason: "rpc_unavailable", message: new RegExp(name) },
      row,
    );
    // The same message goes to the caller, who must not learn the endpoint.
    expect(JSON.stringify(metadata)).not.toMatch(/secret|rpc\.example/);
    expect(mock.rpc.getTransaction).not.toHaveBeenCalled();
    await stillPayable(signed);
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
  const landed = causes.flatMap(([check, cause]) =>
    (["SUCCESS", "FAILED"] as const).map((status) => [check, status, cause] as const),
  );
  const closeDuringSimulation = () =>
    mock.rpc.simulateTransaction.mockImplementation(async (tx: Transaction) => {
      await closeDeployment();
      return swapSimulation(tx);
    });
  async function expectNothingRefusedOrSent() {
    expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
    expect(await audits("SWAP_PAYMENT_SUBMIT_REFUSED")).toEqual([]);
    expect(await db.signedTransaction.count({ where: { deploymentId: id } })).toBe(0);
  }
  it.each(landed)(
    "%s: a payment the payer broadcast is reported with its result, %s",
    async (_check, status, cause) => {
      const payment = await prepared();
      await cause(payment);
      mock.rpc.getTransaction.mockResolvedValue({ status, ledger: LEDGER + 5 });
      // Recorded the first time, so the second needs no lookup.
      for (let i = 0; i < 2; i++)
        expect((await json(await callSubmit(payment.signed, ""))).data).toMatchObject({
          txHash: payment.row.txHash,
          status,
          ledger: LEDGER + 5,
        });
      expect(mock.rpc.getTransaction).toHaveBeenCalledExactlyOnceWith(payment.row.txHash);
      expect((await intents())[0]).toMatchObject({ state: status, ledger: LEDGER + 5 });
      await expectNothingRefusedOrSent();
    },
  );
  it.each(causes)(
    "%s: a payment the network does not have is refused by name, with its hash",
    async (check, cause) => {
      const payment = await prepared();
      await cause(payment);
      const metadata = await expectRefused(
        await callSubmit(payment.signed),
        { check },
        payment.row,
      );
      expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(1);
      expect(metadata.message).toMatch(
        new RegExp(
          `\\. It was not found on the network\\. If you already sent it yourself, check transaction ${payment.row.txHash} before paying again\\.$`,
        ),
      );
    },
  );
  it.each(causes)(
    "%s: when the lookup fails, the result is unconfirmed and not refused",
    async (_check, cause) => {
      const payment = await prepared();
      await cause(payment);
      mock.rpc.getTransaction.mockRejectedValue(new Error("https://rpc.example?key=secret"));
      const metadata = await expectRefused(
        await callSubmit(payment.signed),
        {
          status: 502,
          reason: "rpc_unavailable",
          message: new RegExp(
            `could not be confirmed. This request sent nothing. Check transaction ${payment.row.txHash} before`,
          ),
        },
        payment.row,
      );
      expect(JSON.stringify(metadata)).not.toMatch(/secret|rpc\.example/);
      expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(1);
    },
  );
  it("a deployment that closes meanwhile: a landed payment is still reported", async () => {
    const { row, signed } = await prepared();
    closeDuringSimulation();
    mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
    expect((await json(await callSubmit(signed))).data).toMatchObject({
      txHash: row.txHash,
      status: "SUCCESS",
    });
    await expectNothingRefusedOrSent();
  });
  it("a deployment that closes meanwhile: a payment not found is refused with its hash", async () => {
    const { row, signed } = await prepared();
    closeDuringSimulation();
    const { message } = await expectRefused(await callSubmit(signed), { status: 409 }, row);
    expect(message).toContain(`check transaction ${row.txHash} before paying again.`);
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
  });
  it("submitted on the app and API paths at once, it is sent once", async () => {
    const { signed } = await prepared();
    const deployment = await db.deployment.findUniqueOrThrow({ where: { id } });
    const recognition = recogniseSwapSnapshots(deployment);
    if (recognition.kind !== "candidate") throw new Error("Not a candidate");
    const token = await db.deploymentApiToken.create({
      data: {
        deploymentId: id,
        createdById: ownerId,
        tokenHash: randomBytes(32).toString("hex"),
        tokenPrefix: "pfk_test",
      },
    });
    // Hold both at the last read, so both have seen an unsent intent.
    let waiting = 0;
    let release!: () => void;
    const both = new Promise<void>((resolve) => (release = resolve));
    mock.rpc.simulateTransaction.mockImplementation(async (tx: Transaction) => {
      if (++waiting === 2) release();
      await both;
      return swapSimulation(tx);
    });
    const [app, api] = await Promise.all([
      callSubmit(signed).then((response) => json(response)),
      submitSwapPayment({
        deployment,
        recognition,
        signedXdr: signed,
        wait: false,
        caller: { path: "api", ip, tokenId: token.id },
      }),
    ]);
    for (const { status } of [app.data, api]) expect(status).toMatch(/^(PENDING|UNKNOWN)$/);
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
    expect(await db.signedTransaction.count({ where: { deploymentId: id } })).toBe(1);
  });
  it.each<[string, string, () => void]>([
    [
      "with no answer",
      "UNKNOWN",
      () => mock.rpc.sendTransaction.mockRejectedValue(new Error("socket hang up")),
    ],
    [
      "that the network refused",
      "REJECTED",
      () => mock.rpc.sendTransaction.mockResolvedValue({ status: "ERROR" }),
    ],
  ])(
    "a retry after a send %s says %s again, not PENDING, and does not send",
    async (_name, expected, answer) => {
      const { signed } = await prepared();
      answer();
      expect((await json(await callSubmit(signed))).data.status).toBe(expected);
      mock.rpc.sendTransaction.mockResolvedValue({ status: "PENDING" });
      expect((await json(await callSubmit(signed))).data.status).toBe(expected);
      expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
      mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
      expect((await json(await callSubmit(signed))).data.status).toBe("SUCCESS");
    },
  );
  it("a retry after the network accepted it says PENDING until it lands", async () => {
    const { signed } = await prepared();
    await json(await callSubmit(signed));
    expect((await json(await callSubmit(signed))).data.status).toBe("PENDING");
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
  });
  it("another transaction with a sent payment's nonce is refused, not sent", async () => {
    const { tx, signed } = await prepared();
    await json(await callSubmit(signed));
    for (const fn of Object.values(mock.rpc)) fn.mockClear();
    await json(await callSubmit(sign(altered(tx, (raw) => raw.fee(raw.fee() + 1)))), 422);
    expectNoRpc();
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
      userId: null,
      ip,
      metadata: { path: "app", payer: PAYER.publicKey(), message: error.message, ...metadata },
    });
    expectNoEnvelope(refusal);
    return error;
  }
  it("wiring: a live contract that does not run the trusted code", async () => {
    fixture.instances.trigger.hash = OLD_HASHES.trigger;
    await expectNotPrepared(await callPrepare(), 422, { check: "wiring" });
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
    const swapCall = signedEnvelope({ fn: "execute_swap_v1" });
    await expectRefused(await callSubmit(swapCall), { check: "wiring" });
    expectNoRpc();
  });
  it("an RPC failure on the ledger read, without naming the endpoint", async () => {
    mock.rpc._getLedgerEntries.mockRejectedValue(new Error("https://rpc.example?key=secret"));
    const error = await expectNotPrepared(await callPrepare(), 502, { reason: "rpc_unavailable" });
    expect(JSON.stringify(error)).not.toMatch(/secret|rpc\.example/);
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
  it("an amount too small to swap", async () => {
    mock.rpc.simulateTransaction.mockImplementation(async (tx: Transaction) =>
      quoteSimulation(tx, 0n),
    );
    const error = await expectNotPrepared(await callPrepare({ amount: "1" }), 422, {});
    expect(error.fields).toEqual({ amount: [error.message] });
  });
  it("a payer account that does not exist", async () => {
    const healthy = mock.rpc._getLedgerEntries.getMockImplementation()!;
    mock.rpc._getLedgerEntries.mockImplementation(async (...keys: xdr.LedgerKey[]) =>
      keys[0]!.switch().name === "account"
        ? { latestLedger: LEDGER, entries: [] }
        : healthy(...keys),
    );
    const error = await expectNotPrepared(await callPrepare(), 402, {});
    expect(error).toMatchObject({
      code: "INSUFFICIENT_FUNDS",
      message: expect.stringMatching(/^Your wallet’s account is not funded on this network yet/),
    });
    expect(error.message).not.toMatch(/`|envelope/);
  });
  it("an amount above the payer's balance, in the payer's words", async () => {
    const healthy = mock.rpc.simulateTransaction.getMockImplementation()!;
    const { trigger } = fixture.contracts;
    mock.rpc.simulateTransaction.mockImplementation(async (tx: Transaction, leeway?: object) =>
      leeway ? revertedSimulation(103, [{ contract: trigger }]) : healthy(tx),
    );
    const error = await expectNotPrepared(await callPrepare(), 422, {});
    expect(error).toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/^Your balance is too low for this amount/),
    });
    expect(error.message).not.toMatch(/`|envelope/);
  });
});

describe("a deployment that does not take protected swaps is refused on both routes", () => {
  const split = {
    id: "split",
    type: "split",
    config: { asset: usdc, recipients: [{ address: OWNER, mode: "percentage", bps: 10_000 }] },
  };
  it.each<[string, () => Promise<void>]>([
    [
      "Receive -> Pay",
      () =>
        use(protectedFixture, {
          graphSnapshot: {
            nodes: [receive(), pay("pay", { fullAmount: true, asset: native })],
            edges: [edge("in", "pay")],
          },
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
    [
      "policy-v1",
      () =>
        use(protectedFixture, {
          graphSnapshot: { ...swapGraph(), fieldPolicies: { version: 1, nodes: [] } },
        }),
    ],
    [
      "conditional (version 2)",
      () => use(protectedFixture, { paramsSnapshot: { version: 2, generation: "conditional-v2" } }),
    ],
  ])("%s: no RPC call, no row", async (_name, setUp) => {
    await setUp();
    for (const fn of Object.values(mock.rpc)) fn.mockClear();
    const swapCall = signedEnvelope({
      signer: PAYER,
      contract: fixture.contracts.trigger,
      fn: "execute_swap_v1",
    });
    for (const response of [
      await callPrepare(),
      await callPrepare({}, undefined, "?version=2"),
      await callSubmit(swapCall),
      await callSubmit(swapCall, "?wait=false&version=2"),
    ])
      expect((await json(response, 422)).error).toEqual({
        code: "VALIDATION",
        message: "This deployment does not take protected swap payments",
      });
    expectNoRpc();
    await expectNothingStored();
  });
});

describe("open to the public: what a stranger can and cannot do", () => {
  const signedSwap = () =>
    signedEnvelope({ contract: fixture.contracts.trigger, fn: "execute_swap_v1" });
  it("an unknown, unconfirmed or other-network deployment: one answer that tells nothing", async () => {
    const targets: string[] = [randomUUID()];
    for (const data of [
      { status: "FAILED" },
      { status: "SUBMITTED" },
      { status: "BUILDING" },
      { network: "mainnet" },
    ])
      targets.push(await deploy(data));
    for (const target of targets) {
      for (const response of [
        await callPrepare({}, { id: target }),
        await callSubmit(signedSwap(), "", {}, { id: target }),
      ])
        expect(await json(response, 404)).toEqual({
          error: { code: "NOT_FOUND", message: "Deployment not found" },
        });
      id = target;
      await expectNothingStored();
    }
    expectNoRpc();
  });
  it("a deployment being retired takes no new request", async () => {
    await closeDeployment();
    await json(await callPrepare(), 409);
    await json(await callSubmit(signedSwap()), 409);
    expectNoRpc();
    await expectNothingStored();
  });
  it.each<[string, object]>([
    ["no amount", { amount: undefined }],
    ["a zero amount", { amount: "0" }],
    ["a negative amount", { amount: "-1" }],
    ["a decimal amount", { amount: "1.5" }],
    ["an amount that is a number", { amount: 100 }],
    ["an amount above i128", { amount: (1n << 127n).toString() }],
    ["a megabyte of digits", { amount: "9".repeat(1_000_000) }],
    ["a contract as payer", { userAddress: ROUTER }],
    ["a muxed payer", { userAddress: new MuxedAccount(new Account(OWNER, "0"), "7").accountId() }],
    ["a minimum of the caller's own, which is D3's", { minOut: "1" }],
  ])("prepare refuses %s and stores nothing", async (_name, body) => {
    await json(await callPrepare(body), 422);
    expectNoRpc();
    await expectNothingStored();
  });
  it.each<[string, () => Promise<Response>]>([
    ["an envelope over the size limit", () => callSubmit("A".repeat(200_001))],
    ["text that is not an envelope", () => callSubmit("not-a-transaction")],
    ["an intent id", () => callSubmit(signedSwap(), "?wait=false", { intent: randomUUID() })],
    ["an unknown wait value", () => callSubmit(signedSwap(), "?wait=forever")],
  ])("submit refuses %s and stores nothing", async (_name, call) => {
    await json(await call(), 422);
    expectNoRpc();
    await expectNothingStored();
  });
  it.each(["{", "null", "[]", '"text"'])("a body of %j is refused, not an error", async (raw) => {
    await json(await callPrepare({}, { rawBody: raw }), 422);
    await json(await callSubmit("", "", {}, { rawBody: raw }), 422);
    expectNoRpc();
    await expectNothingStored();
  });
  it("preparing in someone else's name does not stop them from paying", async () => {
    for (let i = 0; i < 5; i++) await json(await callPrepare({}, { ip: newIp() }));
    const { signed } = await prepared();
    expect((await json(await callSubmit(signed))).data.status).toBe("PENDING");
  });
  it("resubmitting a sent payment does not use up anyone else's status lookups", async () => {
    const [mine, theirs] = [await prepared(), await prepared()];
    await json(await callSubmit(mine.signed));
    await json(await callSubmit(theirs.signed));
    // 60 lookups a minute for one transaction, from as many addresses as it takes.
    const resubmit = () => callSubmit(mine.signed, "?wait=false", {}, { ip: newIp() });
    await json(await resubmit());
    await spend(`v1:transaction-rpc:public-swap:${mine.row.txHash}`, 1, 58);
    for (let i = 59; i <= 60; i++) await json(await resubmit());
    expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(3);
    await json(await resubmit(), 429);
    expect(mock.rpc.getTransaction).toHaveBeenCalledTimes(3);
    expect((await json(await callSubmit(theirs.signed))).data.status).toBe("PENDING");
    // What an API token reads, from an allowance that none of this has touched.
    const shared = `v1:transaction-rpc:${id}`;
    expect(await peekRateLimit(shared)).toMatchObject({ count: 0 });
    const deployment = await db.deployment.findUniqueOrThrow({ where: { id } });
    for (const { row } of [mine, theirs])
      expect(await getTransactionStatus(deployment, row.txHash!)).toMatchObject({
        status: "PENDING",
      });
    expect(await peekRateLimit(shared)).toMatchObject({ count: 2 });
  });
  it("a fourth waiting request for one payer is answered at once", async () => {
    const payments = [];
    for (let i = 0; i < 4; i++) payments.push(await prepared());
    let release!: () => void;
    const landed = new Promise<void>((resolve) => (release = resolve));
    let lookups = 0;
    mock.rpc.getTransaction.mockImplementation(async () => {
      lookups++;
      await landed;
      return { status: "SUCCESS", ledger: LEDGER + 5 };
    });
    const waiting = payments.slice(0, 3).map(({ signed }) => callSubmit(signed, "?wait=true"));
    await vi.waitFor(() => expect(lookups).toBe(3), 10_000);
    const fourth = await json(await callSubmit(payments[3]!.signed, "?wait=true"));
    expect(fourth.data.status).toBe("PENDING");
    expect(lookups).toBe(3);
    release();
    for (const response of await Promise.all(waiting))
      expect((await json(response)).data.status).toBe("SUCCESS");
    // Their places are free again.
    expect((await json(await callSubmit((await prepared()).signed, ""))).data.status).toBe(
      "SUCCESS",
    );
  });
  it("only this payer's requests on this deployment share those places", async () => {
    mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
    const fill = (key: string) => Promise.all([1, 2, 3].map(() => acquireWaitSlot(key)));
    const pay = async () =>
      (await json(await callSubmit((await prepared()).signed, ""))).data.status;
    for (const key of [`public-execution:${id}`, `public-execution:${id}:${OWNER}`, "undefined"])
      await fill(key);
    expect(await pay()).toBe("SUCCESS");
    await fill(`public-execution:${id}:${PAYER.publicKey()}`);
    expect(await pay()).toBe("PENDING");
  });
});

describe("rate limits for each address", () => {
  const junk = () => callSubmit("not-a-transaction");
  async function expectLimited(response: Response) {
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await json(response, 429)).error.code).toBe("RATE_LIMITED");
  }
  it("prepare: 12 a minute for one deployment, then no RPC call and no row", async () => {
    for (let i = 0; i < 12; i++) await json(await callPrepare());
    const before = [(await intents()).length, (await audits()).length];
    for (const fn of Object.values(mock.rpc)) fn.mockClear();
    await expectLimited(await callPrepare());
    // Postgres reads an id in any case; the limit must too.
    await expectLimited(await callPrepare({}, { id: id.toUpperCase() }));
    expectNoRpc();
    expect([(await intents()).length, (await audits()).length]).toEqual(before);
    // Not another address, and not the other route.
    await json(await callPrepare({}, { ip: newIp() }));
    await json(await junk(), 422);
  });
  it("submit: 20 a minute for one deployment, then no row", async () => {
    const deposit = signedEnvelope({ signer: PAYER, contract: fixture.contracts.trigger });
    for (let i = 0; i < 20; i++) await json(await callSubmit(deposit), 422);
    expect(await audits()).toHaveLength(20);
    await expectLimited(await callSubmit(deposit));
    await expectLimited(await callSubmit(deposit, "", {}, { id: id.toUpperCase() }));
    expect(await audits()).toHaveLength(20);
  });
  it("prepare: 30 a minute over all deployments, then no RPC call, no row, and submitting works", async () => {
    // Several deployments, so that the limit of 12 for each one is not near.
    const { signed } = await prepared();
    const first = id;
    id = await deploy();
    await json(await callPrepare());
    await spend(`protected-swap:prepare-ip:${ip}`, 2, 28);
    id = await deploy();
    for (let i = 29; i <= 30; i++) await json(await callPrepare());
    for (const fn of Object.values(mock.rpc)) fn.mockClear();
    id = await deploy();
    await expectLimited(await callPrepare());
    expectNoRpc();
    await expectNothingStored();
    // Another address may, and the refused one can still submit what it signed, however often it
    // was refused: only the 4 real preparations count toward the limit it shares with submitting.
    await json(await callPrepare({}, { ip: newIp() }));
    for (let i = 0; i < 5; i++) await expectLimited(await callPrepare());
    expect(await peekRateLimit(`protected-swap:ip:${ip}`)).toMatchObject({ count: 4 });
    expect((await json(await callSubmit(signed, undefined, {}, { id: first }))).data.status).toBe(
      "PENDING",
    );
  });
  it("120 a minute over both routes and all deployments", async () => {
    // A new deployment for each pair, so that no limit of one deployment is near.
    const onNewDeployment = async (check: (response: Response) => Promise<unknown>) => {
      id = await deploy();
      await check(await junk());
      await check(await callPrepare({ amount: "0" }));
    };
    const counted = (response: Response) => json(response, 422);
    await onNewDeployment(counted);
    await spend(`protected-swap:ip:${ip}`, 2, 118);
    await onNewDeployment(counted);
    await onNewDeployment(expectLimited);
    await json(await callPrepare({}, { ip: newIp() }));
  });
  it("every limit counts for 60 seconds", async () => {
    await json(await junk(), 422);
    await json(await callPrepare({ amount: "0" }), 422);
    const keys = [`ip:${ip}`, `prepare-ip:${ip}`, `${id}:prepare:${ip}`, `${id}:submit:${ip}`];
    const counts = () =>
      Promise.all(keys.map(async (key) => (await peekRateLimit(`protected-swap:${key}`)).count));
    vi.setSystemTime(NOW * 1000 + 60_000);
    expect(await counts()).toEqual([2, 1, 1, 1]);
    vi.setSystemTime(NOW * 1000 + 60_001);
    expect(await counts()).toEqual([0, 0, 0, 0]);
  });
  it("forwarding headers that hold no address share one allowance", async () => {
    const forged = () => callPrepare({ amount: "0" }, { ip: randomBytes(6).toString("hex") });
    for (let i = 0; i < 12; i++) await json(await forged(), 422);
    await expectLimited(await forged());
  });
});

describe("a sandbox visitor's own swap deployment", () => {
  it("is payable, by its payer's signature alone and never the relayer's", async () => {
    const visitor = await db.user.create({
      data: { username: `sandbox-${randomUUID()}`, passwordHash: "x", role: "SANDBOX" },
    });
    await use(protectedFixture, { ownerId: visitor.id });
    // Not `prepared()`, which would forget anything sent while preparing.
    const { data } = await json(await callPrepare());
    const signed = sign(data.xdr);
    expect((await json(await callSubmit(signed))).data.status).toBe("PENDING");
    expect(mock.rpc.sendTransaction).toHaveBeenCalledTimes(1);
    const [sent] = mock.rpc.sendTransaction.mock.calls[0] as [Transaction];
    expect(sent.toXDR()).toBe(signed);
    expect(sent.source).toBe(PAYER.publicKey());
    expect(sent.signatures).toHaveLength(1);
  });
});
