import {
  Address,
  Keypair,
  Networks,
  SorobanDataBuilder,
  StrKey,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEDGER,
  OWNER,
  QUOTE_LEDGER,
  RECIPIENT,
  ROUTER,
  USDC_SAC,
  XLM_SAC,
  i128,
  invokedCall,
  otherContract,
  quoteSimulation,
  swapReverts,
  swapSimulation,
} from "@/tests/fixtures/protected-swap";
import { paymentAccountResponse } from "@/tests/unit/stellar/payment-account-fixture";

const mock = vi.hoisted(() => ({
  rpc: { _getLedgerEntries: vi.fn(), simulateTransaction: vi.fn(), sendTransaction: vi.fn() },
}));
vi.mock("@/lib/stellar/client", () => ({ sorobanRpc: () => mock.rpc, horizon: vi.fn() }));
vi.mock("@/lib/analytics/outcomes", () => ({}));
vi.mock("@/lib/stellar/relayer-channels", () => ({}));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  soroswapRouterAddress: () => ROUTER,
  stellarRelayerAddress: () => OWNER,
}));

import { protectedSwapArgs } from "@/lib/stellar/protected-swap-call";
import { PROTECTED_SWAP_WASM_HASHES } from "@/lib/stellar/protected-swap-artifacts";
import { SimulationError } from "@/lib/stellar/sim-error";
import { prepareSwapTransaction } from "@/lib/swap-payments/preparation";
import { declaredResourceFee, swapFloor } from "@/lib/swap-payments/terms";

const PAYER = Keypair.random().publicKey();
const NOW = 1_797_900_022;
const Q = 57_886_492n;
const addressString = (address: xdr.ScAddress) => Address.fromScAddress(address).toString();
const accountOf = (key: xdr.LedgerKey) =>
  StrKey.encodeEd25519PublicKey(key.account().accountId().ed25519());
const deployment = {
  trigger: { nodeId: "in", contract: otherContract(1) },
  swapper: { nodeId: "swap", contract: otherContract(2) },
  pay: {
    nodeId: "pay",
    contract: otherContract(3),
    recipient: RECIPIENT,
    amountStroops: "0",
    percentageBps: 10_000,
  },
  asset: XLM_SAC,
  assetOut: USDC_SAC,
  router: ROUTER,
  slippageBps: 100,
  stateLedger: LEDGER,
  codeHashes: { ...PROTECTED_SWAP_WASM_HASHES },
};
const request = {
  deploymentId: "11111111-1111-4111-8111-111111111111",
  deployment,
  payer: PAYER,
  amountStroops: "100000000",
};
const prepare = (changes: Partial<Parameters<typeof prepareSwapTransaction>[0]> = {}) =>
  prepareSwapTransaction({ ...request, ...changes });
const decode = (value: string) =>
  TransactionBuilder.fromXDR(value, Networks.TESTNET) as Transaction;

type Simulate = (tx: Transaction) => unknown;
let quote: Simulate;
let swap: Simulate;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW * 1000 + 999 });
  quote = (tx) => quoteSimulation(tx, Q);
  swap = swapSimulation;
  mock.rpc._getLedgerEntries.mockImplementation(async (key: xdr.LedgerKey) =>
    paymentAccountResponse(accountOf(key), "41"),
  );
  mock.rpc.simulateTransaction.mockImplementation(async (tx: Transaction) =>
    (invokedCall(tx).functionName().toString() === "router_get_amounts_out" ? quote : swap)(tx),
  );
});
afterEach(() => {
  vi.useRealTimers();
  expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
});

describe("the prepared transaction", () => {
  it("is one unsigned execute_swap_v1 call by the payer, encoding the intent", async () => {
    const { intent, xdr: value, txHash } = await prepare();
    const tx = decode(value);
    const call = invokedCall(tx);
    expect(tx.source).toBe(PAYER);
    expect(tx.sequence).toBe("42");
    expect(tx.signatures).toHaveLength(0);
    expect(tx.hash().toString("hex")).toBe(txHash);
    expect(tx.operations).toHaveLength(1);
    expect(tx.operations[0]!.source).toBeUndefined();
    expect(tx.timeBounds).toEqual({ minTime: "0", maxTime: intent.maxTime });
    expect(addressString(call.contractAddress())).toBe(deployment.trigger.contract);
    expect(call.functionName().toString()).toBe("execute_swap_v1");
    expect(call.args().map((arg) => arg.switch().name)).toEqual([
      "scvAddress",
      "scvAddress",
      "scvI128",
      "scvBytes",
      "scvU32",
      "scvAddress",
      "scvI128",
    ]);
    expect(call.args().map((arg) => arg.toXDR("base64"))).toEqual(
      Object.values(protectedSwapArgs(intent)).map((arg) => arg.toXDR("base64")),
    );
  });
  it("counts the expiry from the quote's ledger and maxTime from the quote's request", async () => {
    quote = (tx) => ({ ...quoteSimulation(tx, Q), latestLedger: LEDGER + 7 });
    const { intent } = await prepare();
    expect(intent.quote).toEqual({
      amountOutStroops: Q.toString(),
      quoteLedger: LEDGER + 7,
      requestedAt: String(NOW),
      router: ROUTER,
    });
    expect(intent.expiresAtLedger).toBe(LEDGER + 7 + 12);
    expect(intent.maxTime).toBe(String(NOW + 50));
    expect(intent.stateLedger).toBe(LEDGER);
  });
  it("takes requestedAt before the quote is sent, not after it answers", async () => {
    quote = (tx) => {
      vi.setSystemTime((NOW + 9) * 1000);
      return quoteSimulation(tx, Q);
    };
    expect((await prepare()).intent.quote.requestedAt).toBe(String(NOW));
  });
  it("uses a fresh nonce for every preparation", async () => {
    const [a, b] = [await prepare(), await prepare()];
    expect(a.intent.nonce).toMatch(/^[a-f0-9]{64}$/);
    expect(a.intent.nonce).not.toBe(b.intent.nonce);
  });
  it("quotes the swap's own amount and tokens on its own router", async () => {
    await prepare();
    const [asked] = mock.rpc.simulateTransaction.mock.calls[0] as [Transaction];
    const call = invokedCall(asked);
    expect(addressString(call.contractAddress())).toBe(ROUTER);
    expect(
      call
        .args()[1]!
        .vec()!
        .map((token) => addressString(token.address())),
    ).toEqual([XLM_SAC, USDC_SAC]);
    expect(mock.rpc.simulateTransaction).toHaveBeenCalledTimes(2);
  });
});

describe("headroom", () => {
  const declared = (tx: Transaction) => tx.toEnvelope().v1().tx().ext().sorobanData();

  it("asks RPC for 1,000,000 instructions of leeway, on the swap's simulation only", async () => {
    await prepare();
    const [quoted, simulated] = mock.rpc.simulateTransaction.mock.calls;
    expect(quoted).toHaveLength(1);
    expect(simulated!.slice(1)).toEqual([{ cpuInstructions: 1_000_000 }]);
  });
  it("declares RPC's instructions, and its resource fee plus 5%", async () => {
    const tx = decode((await prepare()).xdr);
    expect(declared(tx).resources().instructions()).toBe(8_284_158);
    // 416,996 + 20,849.8 rounded up, and one BASE_FEE on top for inclusion.
    expect(declared(tx).resourceFee().toString()).toBe("437846");
    expect(tx.fee).toBe("437946");
  });
  it("counts the 5% from minResourceFee, once, whatever fee the resource data carries", async () => {
    swap = (tx) => ({
      ...swapSimulation(tx),
      minResourceFee: "1000001",
      transactionData: swapSimulation(tx).transactionData.setResourceFee("7"),
    });
    const tx = decode((await prepare()).xdr);
    expect(declared(tx).resourceFee().toString()).toBe("1050002");
    expect(tx.fee).toBe("1050102");
  });
  it.each([
    ["1", "2"],
    ["20", "21"],
    ["21", "23"],
    ["1000000", "1050000"],
    ["9007199254740993", "9457559217478043"],
  ])("declares a fee of %s as %s", (fee, withHeadroom) => {
    expect(declaredResourceFee(fee)).toBe(withHeadroom);
  });
  it("fails with UPSTREAM_RPC on a fee no transaction can hold", async () => {
    swap = (tx) => ({ ...swapSimulation(tx), minResourceFee: "4294967295" });
    await expect(prepare()).rejects.toMatchObject({
      code: "UPSTREAM_RPC",
      message: expect.stringContaining("no usable result"),
    });
  });
});

describe("floor", () => {
  it.each([
    // quote, slippage, applied slippage, floor
    ["the deployment's slippage below 5% applies", 10_000n, 100, 100, "9900"],
    ["the deployment's slippage of exactly 5% applies", 10_000n, 500, 500, "9500"],
    ["the 5% cap applies above it", 10_000n, 501, 500, "9500"],
    ["the 5% cap applies to 100% slippage", 10_000n, 10_000, 500, "9500"],
    ["no slippage means the whole quote", 10_000n, 0, 0, "10000"],
    ["a fraction of a stroop rounds up", 10_001n, 100, 100, "9901"],
    ["the smallest possible fraction rounds up too", 99n, 101, 101, "99"],
    ["the smallest quote keeps a floor of one stroop", 1n, 500, 500, "1"],
    [
      "the largest i128 quote stays exact",
      (1n << 127n) - 1n,
      500,
      500,
      "161634124287445770145102938530089900441",
    ],
  ])("%s", (_name, out, slippage, slippageBps, amountStroops) => {
    expect(swapFloor(out.toString(), slippage)).toEqual({ slippageBps, amountStroops });
  });
  it.each([
    [100, 100, "57307628"],
    [800, 500, "54992168"],
  ])("a %i bps deployment signs exactly its floor", async (slippageBps, applied, minimum) => {
    const { intent } = await prepare({ deployment: { ...deployment, slippageBps } });
    expect(intent.floor).toEqual({ slippageBps: applied, amountStroops: minimum });
    expect(intent.minOutStroops).toBe(minimum);
  });
  it("refuses a preparation asked for one stroop below the floor", async () => {
    await expect(prepare({ minOutStroops: "57307627" })).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { check: ["floor"] },
    });
  });
  it.each(["57307628", "57307629"])("accepts an asked minimum of %s", async (minOutStroops) => {
    expect((await prepare({ minOutStroops })).intent.minOutStroops).toBe(minOutStroops);
  });
});

describe("an asked expiry", () => {
  it("is accepted when it is the quote's ledger + 12 and refused under expiry otherwise", async () => {
    const expiresAtLedger = QUOTE_LEDGER + 12;
    expect((await prepare({ expiresAtLedger })).intent.expiresAtLedger).toBe(expiresAtLedger);
    await expect(prepare({ expiresAtLedger: expiresAtLedger + 1 })).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { check: ["expiry"] },
    });
  });
});

describe("RPC answers a preparation refuses", () => {
  it("takes a quote from the very ledger the contracts were read on", async () => {
    quote = (tx) => ({ ...quoteSimulation(tx, Q), latestLedger: LEDGER });
    expect((await prepare()).intent.expiresAtLedger).toBe(LEDGER + 12);
  });
  it("fails with UPSTREAM_RPC when the quote is older than the ledger read", async () => {
    quote = (tx) => ({ ...quoteSimulation(tx, Q), latestLedger: LEDGER - 1 });
    await expect(prepare()).rejects.toMatchObject({ code: "UPSTREAM_RPC" });
    expect(mock.rpc.simulateTransaction).toHaveBeenCalledTimes(1);
  });
  it.each([undefined, 0, -1, 1.5, 0x1_0000_0000])(
    "fails with UPSTREAM_RPC on a quote ledger of %s",
    async (latestLedger) => {
      quote = (tx) => ({ ...quoteSimulation(tx, Q), latestLedger });
      await expect(prepare()).rejects.toMatchObject({ code: "UPSTREAM_RPC" });
    },
  );
  it.each([
    ["negative", -1n],
    ["oversized", 1n << 127n],
  ])("fails with UPSTREAM_RPC on a %s quote", async (_name, out) => {
    quote = (tx) => {
      const answer = quoteSimulation(tx, 0n);
      // Above i128 there is only a wider type to send.
      const retval = xdr.ScVal.scvVec([
        invokedCall(tx).args()[0]!,
        out < 0n ? i128(out) : nativeToScVal(out, { type: "u256" }),
      ]);
      return { ...answer, result: { ...answer.result, retval } };
    };
    await expect(prepare()).rejects.toMatchObject({
      code: "UPSTREAM_RPC",
      message: expect.stringContaining("unusable quote"),
    });
  });
  it("says the amount is too small when the router would pay out nothing", async () => {
    quote = (tx) => quoteSimulation(tx, 0n);
    await expect(prepare()).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/too small to swap/),
      fields: { amount: [expect.stringMatching(/too small to swap/)] },
    });
    // The swap itself is not simulated.
    expect(mock.rpc.simulateTransaction).toHaveBeenCalledTimes(1);
  });
  it("reports a revert as a SimulationError that names the failing step", async () => {
    swap = () => ({
      _parsed: true,
      id: "1",
      latestLedger: QUOTE_LEDGER,
      events: [],
      error: `HostError: Error(Contract, #507)\n[Diagnostic Event] contract:${ROUTER}, topics:[error, Error(Contract, #507)]`,
    });
    const error = await prepare().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SimulationError);
    expect(error).toMatchObject({ message: expect.stringContaining("Soroswap would return less") });
  });
  it.each(swapReverts)("names the reason of %s", async (_name, revert, message) => {
    const answer = revert({
      trigger: deployment.trigger.contract,
      swapper: deployment.swapper.contract,
      pay: deployment.pay.contract,
      payer: PAYER,
    });
    swap = () => answer;
    const error = await prepare().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SimulationError);
    expect(error).toMatchObject({
      message: expect.stringMatching(message),
      details: `Soroban simulate failed: ${answer.error}`,
    });
  });
  it("hides an RPC failure's own text", async () => {
    swap = () => {
      throw new Error("https://rpc.example?key=secret");
    };
    const error = await prepare().catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "UPSTREAM_RPC" });
    expect(String(error)).not.toContain("secret");
  });
  it.each<[string, (tx: Transaction) => object]>([
    ["no result", (tx) => ({ ...swapSimulation(tx), result: undefined })],
    ["no resource fee", (tx) => ({ ...swapSimulation(tx), minResourceFee: undefined })],
    [
      "no transaction data",
      (tx) => ({ ...swapSimulation(tx), transactionData: new SorobanDataBuilder() }),
    ],
  ])("returns no transaction for an answer with %s", async (_name, answer) => {
    swap = answer;
    await expect(prepare()).rejects.toMatchObject({
      code: "UPSTREAM_RPC",
      message: expect.stringContaining("no usable result"),
    });
  });
  it("refuses a simulation that needs archived entries restored first", async () => {
    swap = (tx) => ({
      ...swapSimulation(tx),
      restorePreamble: { minResourceFee: "1", transactionData: swapSimulation(tx).transactionData },
    });
    await expect(prepare()).rejects.toMatchObject({
      code: "UPSTREAM_RPC",
      message: expect.stringContaining("archived"),
    });
  });
  it("never returns a transaction whose authorization RPC did not record as expected", async () => {
    swap = (tx) => ({
      ...swapSimulation(tx),
      result: { retval: xdr.ScVal.scvVoid(), auth: [] },
    });
    await expect(prepare()).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { check: ["auth"] },
    });
  });
});
