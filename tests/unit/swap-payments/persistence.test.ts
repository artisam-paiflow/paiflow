/** What may be stored as a `swap.execute` intent: the binding shared with every other prepared
 * wallet transaction, and this action's own rules. Nothing invalid reaches the database. */
import {
  Account,
  Keypair,
  Networks,
  TransactionBuilder,
  type Transaction,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OWNER,
  ROUTER,
  SWAP_AMOUNT,
  altered,
  answerSwapRpc,
  deployRpc,
  otherContract,
  swapDeployment,
  type SwapFixture,
} from "@/tests/fixtures/protected-swap";

const mock = vi.hoisted(() => ({
  create: vi.fn(),
  serviceState: "ACTIVE",
  rpc: {
    _getLedgerEntries: vi.fn(),
    simulateTransaction: vi.fn(),
    sendTransaction: vi.fn(),
    getTransaction: vi.fn(),
  },
}));
vi.mock("@/lib/db", () => ({
  db: {
    $transaction: (run: (client: unknown) => unknown) =>
      run({ walletControlIntent: { create: mock.create } }),
  },
}));
vi.mock("@/lib/deployments/service-work", () => ({
  lockDeployment: async () => ({ serviceState: mock.serviceState }),
}));
vi.mock("@/lib/redis", () => ({ redis: () => null }));
vi.mock("@/lib/stellar/client", () => ({ sorobanRpc: () => mock.rpc, horizon: vi.fn() }));
vi.mock("@/lib/stellar/config", () => ({
  getFactoryAddress: async () => "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
}));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  soroswapRouterAddress: () => ROUTER,
  stellarRelayerAddress: () => OWNER,
}));

import { buildProtectedSwapTransaction } from "@/lib/stellar/prepare-protected-swap";
import { createSwapIntent } from "@/lib/swap-payments/persistence";
import { prepareSwapTransaction } from "@/lib/swap-payments/preparation";
import { confirmSwapCandidate, recogniseSwapSnapshots } from "@/lib/swap-payments/recognition";
import type { SwapIntent } from "@/lib/swap-payments/schema";

const payer = Keypair.random();
const NOW = 1_797_900_022;
let fixture: SwapFixture;
let prepared: Awaited<ReturnType<typeof prepareSwapTransaction>>;
const row = () => ({ id: fixture.deployment.id, network: "testnet", status: "CONFIRMED" }) as const;

beforeEach(async () => {
  vi.resetAllMocks();
  mock.serviceState = "ACTIVE";
  vi.useFakeTimers({ toFake: ["Date"], now: NOW * 1000 });
  mock.rpc._getLedgerEntries.mockResolvedValue(deployRpc.account());
  mock.rpc.simulateTransaction.mockResolvedValue(deployRpc.simulation());
  fixture ??= await swapDeployment();
  answerSwapRpc(mock.rpc, fixture);
  const recognition = recogniseSwapSnapshots(fixture.deployment as never);
  if (recognition.kind !== "candidate") throw new Error("Not a candidate");
  const confirmed = await confirmSwapCandidate(recognition.candidate);
  if (confirmed.kind === "refused") throw new Error(confirmed.message);
  prepared = await prepareSwapTransaction({
    deploymentId: fixture.deployment.id,
    deployment: confirmed.deployment,
    payer: payer.publicKey(),
    amountStroops: SWAP_AMOUNT,
  });
});
afterEach(() => vi.useRealTimers());

const refused = (input: Partial<Parameters<typeof createSwapIntent>[0]>) =>
  expect(
    createSwapIntent({
      deployment: row(),
      intent: prepared.intent,
      unsignedXdr: prepared.xdr,
      ...input,
    }),
  ).rejects;

describe("createSwapIntent", () => {
  it("stores the prepared pair", async () => {
    await createSwapIntent({
      deployment: row(),
      intent: prepared.intent,
      unsignedXdr: prepared.xdr,
    });
    expect(mock.create).toHaveBeenCalledExactlyOnceWith({
      data: expect.objectContaining({
        action: "swap.execute",
        txHash: prepared.txHash,
        executionIntent: prepared.intent,
      }),
    });
  });
  it.each<[string, (intent: SwapIntent) => Partial<SwapIntent>]>([
    ["amount", () => ({ amountStroops: "100000001" })],
    ["input token", () => ({ asset: otherContract() })],
    ["output token", () => ({ assetOut: otherContract() })],
    ["minimum", (intent) => ({ minOutStroops: (BigInt(intent.minOutStroops) + 1n).toString() })],
    ["nonce", () => ({ nonce: "ab".repeat(32) })],
    ["ledger expiry", (intent) => ({ expiresAtLedger: intent.expiresAtLedger + 1 })],
    ["payer", () => ({ payer: OWNER })],
    ["maxTime", (intent) => ({ maxTime: String(Number(intent.maxTime) + 1) })],
    ["network", () => ({ networkPassphraseHash: "ab".repeat(32) })],
    ["deployment", () => ({ deploymentId: "22222222-2222-4222-8222-222222222222" })],
    [
      "trigger contract",
      (intent) => ({ trigger: { ...intent.trigger, contract: otherContract() } }),
    ],
  ])("refuses an intent whose %s is not the transaction's", async (_name, change) => {
    await refused({ intent: { ...prepared.intent, ...change(prepared.intent) } }).toThrow();
    expect(mock.create).not.toHaveBeenCalled();
  });
  it("refuses a signed transaction", async () => {
    const tx = TransactionBuilder.fromXDR(prepared.xdr, Networks.TESTNET) as Transaction;
    tx.sign(payer);
    await refused({ unsignedXdr: tx.toXDR() }).toMatchObject({ code: "VALIDATION" });
    expect(mock.create).not.toHaveBeenCalled();
  });
  it("refuses another function on the trigger", async () => {
    const tx = altered(
      TransactionBuilder.fromXDR(prepared.xdr, Networks.TESTNET) as Transaction,
      (raw) => {
        raw
          .operations()[0]!
          .body()
          .invokeHostFunctionOp()
          .hostFunction()
          .invokeContract()
          .functionName("execute_v1");
      },
    );
    await refused({ unsignedXdr: tx.toXDR() }).toMatchObject({ code: "VALIDATION" });
    expect(mock.create).not.toHaveBeenCalled();
  });
  it.each([1, 60])("accepts a maxTime %i seconds away", async (seconds) => {
    const intent = { ...prepared.intent, maxTime: String(NOW + seconds) };
    const tx = await buildProtectedSwapTransaction(intent, new Account(payer.publicKey(), "41"));
    await createSwapIntent({ deployment: row(), intent, unsignedXdr: tx.toXDR() });
    expect(mock.create).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["already past", 0],
    ["more than 60 seconds away", 61],
  ])("refuses a maxTime %s", async (_name, seconds) => {
    const intent = { ...prepared.intent, maxTime: String(NOW + seconds) };
    const tx = await buildProtectedSwapTransaction(intent, new Account(payer.publicKey(), "41"));
    await refused({ intent, unsignedXdr: tx.toXDR() }).toMatchObject({
      message: expect.stringMatching(/within 60 seconds/),
    });
    expect(mock.create).not.toHaveBeenCalled();
  });
  it.each([
    ["an unconfirmed deployment", { status: "SUBMITTED" }],
    ["a deployment on another network", { network: "mainnet" }],
  ])("refuses %s", async (_name, change) => {
    await refused({ deployment: { ...row(), ...change } as never }).toMatchObject({
      code: "NOT_FOUND",
    });
    expect(mock.create).not.toHaveBeenCalled();
  });
  it("refuses a deployment that is closing", async () => {
    mock.serviceState = "RETIRING";
    await refused({}).toMatchObject({ code: "CONFLICT" });
    expect(mock.create).not.toHaveBeenCalled();
  });
});
