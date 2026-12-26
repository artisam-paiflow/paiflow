import {
  Account,
  Keypair,
  SorobanDataBuilder,
  Transaction,
  xdr,
  type rpc,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEDGER,
  QUOTE_LEDGER,
  RECIPIENT,
  ROUTER,
  USDC_SAC,
  XLM_SAC,
  altered,
  otherContract,
  swapResources,
  swapReverts,
  swapSimulation,
} from "@/tests/fixtures/protected-swap";

const mock = vi.hoisted(() => ({
  rpc: { simulateTransaction: vi.fn(), sendTransaction: vi.fn() },
}));
vi.mock("@/lib/stellar/client", () => ({ sorobanRpc: () => mock.rpc }));

import { buildProtectedSwapTransaction } from "@/lib/stellar/prepare-protected-swap";
import { PROTECTED_SWAP_WASM_HASHES } from "@/lib/stellar/protected-swap-artifacts";
import { simulateSignedSwap } from "@/lib/stellar/signed-swap-simulation";
import type { SwapIntent } from "@/lib/swap-payments/schema";

const signer = Keypair.random();
const intent: SwapIntent = {
  version: 1,
  flowType: "receive_swap_pay",
  networkPassphraseHash: "00".repeat(32),
  deploymentId: "11111111-1111-4111-8111-111111111111",
  payer: signer.publicKey(),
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
  amountStroops: "100000000",
  quote: {
    amountOutStroops: "57886492",
    quoteLedger: QUOTE_LEDGER,
    requestedAt: "1797900022",
    router: ROUTER,
  },
  floor: { slippageBps: 100, amountStroops: "57307628" },
  minOutStroops: "57307628",
  expiresAtLedger: QUOTE_LEDGER + 12,
  maxTime: "1797900072",
  nonce: "ab".repeat(32),
  stateLedger: LEDGER,
  codeHashes: { ...PROTECTED_SWAP_WASM_HASHES },
};
const refused = (detail: RegExp) => ({
  ok: false,
  check: "simulation",
  message: expect.stringMatching(
    new RegExp(`^Swap payment refused: simulation check failed \\(.*${detail.source}.*\\)$`),
  ),
});

let signed: Transaction;
/** The answer the transaction was prepared from; a test changes one thing in it. */
const answer = (changes: Partial<rpc.Api.SimulateTransactionSuccessResponse> = {}) =>
  mock.rpc.simulateTransaction.mockResolvedValue({ ...swapSimulation(signed), ...changes });
const needing = (change: (data: SorobanDataBuilder) => SorobanDataBuilder) =>
  answer({ transactionData: change(swapResources()) });

beforeEach(async () => {
  vi.clearAllMocks();
  mock.rpc.simulateTransaction.mockImplementation(async (tx: Transaction) => swapSimulation(tx));
  signed = await buildProtectedSwapTransaction(intent, new Account(intent.payer, "41"));
  signed.sign(signer);
  mock.rpc.simulateTransaction.mockClear();
  answer();
});
afterEach(() => expect(mock.rpc.sendTransaction).not.toHaveBeenCalled());

/** An entry no declared footprint holds. */
const undeclared = xdr.LedgerKey.contractCode(
  new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, 7) }),
);

describe("simulation: the signed transaction as it stands", () => {
  it("passes unchanged, checking its own authorization and asking for no leeway", async () => {
    const before = signed.toXDR();
    expect(await simulateSignedSwap(signed, intent)).toEqual({ ok: true });
    expect(mock.rpc.simulateTransaction).toHaveBeenCalledExactlyOnceWith(
      signed,
      undefined,
      "enforce",
    );
    expect(signed.toXDR()).toBe(before);
  });
  it("passes when it needs less than it declares", async () => {
    answer({
      minResourceFee: "1",
      transactionData: swapResources().setResources(1, 1, 1),
    });
    expect(await simulateSignedSwap(signed, intent)).toEqual({ ok: true });
  });
});

/** Testnet, D1's deployed flow: what `enforce` asked for nine ledgers after preparation. */
const enforceAnswer = () =>
  answer({
    minResourceFee: "416871",
    transactionData: swapResources().setResources(7_620_326, 260, 2_292),
  });
const declaring = (instructions: number, resourceFee: number) =>
  altered(signed, (raw) => {
    raw.fee(100 + resourceFee);
    const data = raw.ext().sorobanData();
    data.resources().instructions(instructions);
    data.resourceFee(new xdr.Int64(resourceFee));
  });

describe("simulation: preparation's headroom, with the figures measured on testnet", () => {
  it("passes a payment prepared with headroom", async () => {
    enforceAnswer();
    expect(await simulateSignedSwap(signed, intent)).toEqual({ ok: true });
  });
  it("still refuses one that declares only what the recording simulation asked for", async () => {
    enforceAnswer();
    expect(await simulateSignedSwap(declaring(7_575_524, 416_779), intent)).toEqual(
      refused(/more instructions/),
    );
    expect(await simulateSignedSwap(declaring(8_284_158, 416_779), intent)).toEqual(
      refused(/higher resource fee/),
    );
  });
  it("passes a need of exactly the declared instructions and resource fee", async () => {
    answer({
      minResourceFee: "437846",
      transactionData: swapResources().setResources(8_284_158, 260, 2_292),
    });
    expect(await simulateSignedSwap(signed, intent)).toEqual({ ok: true });
  });
});

describe("simulation: refused by name", () => {
  it("a failing simulation, with the contract's reason", async () => {
    const error = `HostError: Error(Contract, #507)\n[Diagnostic Event] contract:${ROUTER}, topics:[error, Error(Contract, #507)]`;
    mock.rpc.simulateTransaction.mockResolvedValue({
      _parsed: true,
      id: "1",
      latestLedger: QUOTE_LEDGER,
      events: [],
      error,
    });
    expect(await simulateSignedSwap(signed, intent)).toEqual({
      ...refused(/Soroswap would return less/),
      details: expect.stringContaining("#507"),
    });
  });
  it.each(swapReverts)("%s", async (_name, revert, message) => {
    const answer = revert({
      trigger: intent.trigger.contract,
      swapper: intent.swapper.contract,
      pay: intent.pay.contract,
      payer: intent.payer,
    });
    mock.rpc.simulateTransaction.mockResolvedValue(answer);
    expect(await simulateSignedSwap(signed, intent)).toEqual({
      ...refused(message),
      details: `Soroban simulate failed: ${answer.error}`,
    });
  });
  it("an answer that needs a restore first", async () => {
    answer({
      restorePreamble: { minResourceFee: "1", transactionData: swapResources() },
    } as Partial<rpc.Api.SimulateTransactionSuccessResponse>);
    expect(await simulateSignedSwap(signed, intent)).toEqual(refused(/archived/));
  });
  it("an archived entry the transaction does not declare as restored", async () => {
    const data = swapResources().build();
    data.ext(
      new xdr.SorobanTransactionDataExt(
        1,
        new xdr.SorobanResourcesExtV0({ archivedSorobanEntries: [0] }),
      ),
    );
    answer({ transactionData: new SorobanDataBuilder(data) });
    expect(await simulateSignedSwap(signed, intent)).toEqual(refused(/archived/));
    const declaring = altered(signed, (raw) => raw.ext().sorobanData().ext(data.ext()));
    expect(await simulateSignedSwap(declaring, intent)).toEqual({ ok: true });
  });
  it.each<[string, RegExp, (data: SorobanDataBuilder) => SorobanDataBuilder]>([
    ["a read outside its footprint", /footprint/, (d) => d.appendFootprint([undeclared], [])],
    ["a write outside its footprint", /footprint/, (d) => d.appendFootprint([], [undeclared])],
    [
      "a write to an entry it only declares as read",
      /footprint/,
      (d) => d.setReadWrite([...d.getReadWrite(), ...d.getReadOnly()]),
    ],
    ["one more instruction", /more instructions/, (d) => d.setResources(8_284_159, 260, 2_292)],
    ["one more disk read byte", /more disk read/, (d) => d.setResources(8_284_158, 261, 2_292)],
    ["one more write byte", /more write/, (d) => d.setResources(8_284_158, 260, 2_293)],
  ])("%s", async (_name, detail, change) => {
    needing(change);
    expect(await simulateSignedSwap(signed, intent)).toEqual(refused(detail));
  });
  it("a read of an entry it declares as written is not a shortfall", async () => {
    needing((d) => d.setFootprint([...d.getReadOnly(), ...d.getReadWrite()], []));
    expect(await simulateSignedSwap(signed, intent)).toEqual({ ok: true });
  });
  it("a resource fee one stroop above the declared one", async () => {
    answer({ minResourceFee: "437847" });
    expect(await simulateSignedSwap(signed, intent)).toEqual(refused(/higher resource fee/));
  });
  it("a transaction fee that does not cover the resource fee", async () => {
    const cheap = altered(signed, (raw) => raw.fee(416_995));
    expect(await simulateSignedSwap(cheap, intent)).toEqual(refused(/does not cover/));
  });
  it("a transaction that declares no resources", async () => {
    const bare = altered(signed, (raw) => raw.ext(new xdr.TransactionExt(0)));
    expect(await simulateSignedSwap(bare, intent)).toEqual(refused(/no resources/));
  });
});

describe("simulation: could not run", () => {
  it("an RPC error is UPSTREAM_RPC, names the check and hides upstream text", async () => {
    mock.rpc.simulateTransaction.mockRejectedValue(new Error("https://rpc.example?key=secret"));
    const error = await simulateSignedSwap(signed, intent).catch((e: unknown) => e);
    expect(error).toMatchObject({
      code: "UPSTREAM_RPC",
      message: expect.stringContaining("simulation"),
    });
    expect(String(error)).not.toContain("secret");
  });
  it.each<[string, Partial<rpc.Api.SimulateTransactionSuccessResponse>]>([
    ["no result", { result: undefined }],
    ["no resource fee", { minResourceFee: undefined }],
    ["a malformed resource fee", { minResourceFee: "-1" }],
    ["no transaction data", { transactionData: new SorobanDataBuilder() }],
  ])("an answer with %s is UPSTREAM_RPC, never a pass", async (_name, changes) => {
    answer(changes);
    await expect(simulateSignedSwap(signed, intent)).rejects.toMatchObject({
      code: "UPSTREAM_RPC",
    });
  });
});
