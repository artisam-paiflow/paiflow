import {
  Account,
  Keypair,
  Networks,
  Operation,
  StrKey,
  Asset,
  Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEDGER,
  OWNER,
  QUOTE_LEDGER,
  ROUTER,
  USDC_SAC,
  XLM_SAC,
  address,
  altered,
  deployRpc,
  i128,
  invokedCall,
  ledgerAnswer,
  otherContract,
  quoteSimulation,
  steps,
  swapDeployment,
  swapGraph,
  swapSimulation,
  type SwapFixture,
} from "@/tests/fixtures/protected-swap";
import { paymentAccountResponse } from "@/tests/unit/stellar/payment-account-fixture";

const mock = vi.hoisted(() => ({
  rpc: { _getLedgerEntries: vi.fn(), simulateTransaction: vi.fn(), sendTransaction: vi.fn() },
}));
vi.mock("@/lib/stellar/client", () => ({ sorobanRpc: () => mock.rpc, horizon: vi.fn() }));
vi.mock("@/lib/stellar/config", () => ({
  getFactoryAddress: async () => "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
}));
vi.mock("@/lib/deployments/service-work", () => ({ prepareServiceDeployment: vi.fn() }));
vi.mock("@/lib/analytics/outcomes", () => ({
  beginTransactionSubmission: vi.fn(),
  recordTransactionOutcome: vi.fn(),
  transactionObservation: vi.fn(),
}));
vi.mock("@/lib/stellar/relayer-channels", () => ({
  withRelayerChannel: vi.fn(),
  buildRelayerTx: vi.fn(),
}));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  soroswapRouterAddress: () => ROUTER,
  stellarRelayerAddress: () => OWNER,
}));

import { buildProtectedSwapTransaction } from "@/lib/stellar/prepare-protected-swap";
import { prepareSwapTransaction } from "@/lib/swap-payments/preparation";
import { confirmSwapCandidate, type SwapCandidate } from "@/lib/swap-payments/recognition";
import { SwapIntentSchema, type SwapIntent } from "@/lib/swap-payments/schema";
import { assertVerified } from "@/lib/swap-payments/verification";
import { receiveSwapPayVerifier as verifier } from "@/lib/swap-payments/verifier";

const PAYER = Keypair.random().publicKey();
const AMOUNT = "100000000";
const ROUTER_OUTPUT = 57_886_492n;
const NOW = 1_797_900_022;
/** Existing structural rules keep their generic message and have no check name. */
const GENERIC = {
  ok: false,
  message: "Transaction does not match the prepared wallet control",
};
const refusedBy = (check: string, detail = /./) => ({
  ok: false,
  check,
  message: expect.stringMatching(
    new RegExp(`^Swap payment refused: ${check} check failed \\(.*${detail.source}.*\\)$`),
  ),
});

let fixture: SwapFixture;
let candidate: SwapCandidate;
let intent: SwapIntent;
let tx: Transaction;
let txHash: string;

const checked = (transaction = tx, stored = intent) => [
  verifier.checkTransaction(transaction, stored, "preparation"),
  verifier.checkTransaction(transaction, stored, "submission"),
];
/** Both stages accept or refuse alike. */
const expectBoth = (transaction: Transaction, result: object, stored = intent) =>
  expect(checked(transaction, stored)).toEqual([result, result]);
/** The transaction Paiflow would build for an intent with one field changed, its
 * authorization included, so only that field disagrees with the stored intent. */
const builtFor = (changes: Partial<SwapIntent>) =>
  buildProtectedSwapTransaction({ ...intent, ...changes }, new Account(PAYER, "41"));

beforeEach(async () => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW * 1000 });
  mock.rpc._getLedgerEntries.mockResolvedValue(deployRpc.account());
  mock.rpc.simulateTransaction.mockResolvedValue(deployRpc.simulation());
  fixture = await swapDeployment(swapGraph());
  mock.rpc._getLedgerEntries.mockImplementation(async (...keys: xdr.LedgerKey[]) =>
    keys[0]!.switch().name === "account"
      ? paymentAccountResponse(
          StrKey.encodeEd25519PublicKey(keys[0]!.account().accountId().ed25519()),
        )
      : ledgerAnswer(fixture, keys),
  );
  mock.rpc.simulateTransaction.mockImplementation(async (call: Transaction) =>
    invokedCall(call).functionName().toString() === "router_get_amounts_out"
      ? quoteSimulation(call, ROUTER_OUTPUT)
      : swapSimulation(call),
  );
  const recognition = verifier.recognise(fixture.deployment);
  if (recognition.kind !== "candidate") throw new Error("Not a candidate");
  candidate = recognition.candidate;
  const confirmed = await confirmSwapCandidate(candidate);
  if (confirmed.kind !== "protected") throw new Error(confirmed.message);
  const prepared = await prepareSwapTransaction({
    deploymentId: fixture.deployment.id,
    deployment: confirmed.deployment,
    payer: PAYER,
    amountStroops: AMOUNT,
  });
  intent = prepared.intent;
  txHash = prepared.txHash;
  tx = TransactionBuilder.fromXDR(prepared.xdr, Networks.TESTNET) as Transaction;
});
afterEach(() => {
  vi.useRealTimers();
  expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
});

describe("a valid prepared swap transaction", () => {
  it("passes every check at preparation and at submission, without RPC", () => {
    mock.rpc._getLedgerEntries.mockClear();
    mock.rpc.simulateTransaction.mockClear();
    expectBoth(tx, { ok: true });
    expect(verifier.checkEnvelope(tx, txHash)).toEqual({ ok: true });
    expect(mock.rpc._getLedgerEntries).not.toHaveBeenCalled();
    expect(mock.rpc.simulateTransaction).not.toHaveBeenCalled();
  });
  it("still passes with a signature added; whose it is, is not checked here", () => {
    const signer = Keypair.random();
    const signed = TransactionBuilder.fromXDR(tx.toXDR(), Networks.TESTNET) as Transaction;
    signed.sign(signer);
    expectBoth(signed, { ok: true });
    expect(verifier.checkEnvelope(signed, txHash)).toEqual({ ok: true });
  });
  it("passes when its one operation names the payer as its source", () => {
    const named = altered(tx, (raw) =>
      raw.operations()[0]!.sourceAccount(Keypair.fromPublicKey(PAYER).xdrMuxedAccount()),
    );
    expectBoth(named, { ok: true });
  });
});

describe("one altered field, refused under its own check", () => {
  it("amount: a different XLM amount", async () => {
    expectBoth(await builtFor({ amountStroops: "100000001" }), refusedBy("amount"));
  });
  it("amount: the same number as another integer type", () => {
    const retyped = altered(tx, (raw) => {
      callOf(raw).args()[2] = xdr.ScVal.scvU64(xdr.Uint64.fromString(AMOUNT));
    });
    expectBoth(retyped, refusedBy("amount"));
  });
  it("tokens: a different input token (asset)", async () => {
    expectBoth(await builtFor({ asset: otherContract() }), refusedBy("tokens", /input/));
  });
  it("tokens: a different output token (asset_out)", async () => {
    expectBoth(await builtFor({ assetOut: otherContract() }), refusedBy("tokens", /output/));
  });
  it.each([-1n, 1n])("minimum: a min_out %i stroop from the approved one", async (delta) => {
    const minOutStroops = (BigInt(intent.minOutStroops) + delta).toString();
    expectBoth(await builtFor({ minOutStroops }), refusedBy("minimum"));
  });
  it("expiry: a different expires_at_ledger", async () => {
    const later = await builtFor({ expiresAtLedger: intent.expiresAtLedger + 1 });
    expectBoth(later, refusedBy("expiry", /differs/));
  });
});

describe("expiry: the stored intent and the clock", () => {
  it("refuses an expiry not counted from the quote's ledger", async () => {
    const stored = { ...intent, expiresAtLedger: intent.expiresAtLedger + 1 };
    expectBoth(await builtFor(stored), refusedBy("expiry", /quote's ledger/), stored);
  });
  it.each([
    ["not after the state ledger", (expires: number) => expires],
    ["more than 720 ledgers after it", (expires: number) => expires - 721],
  ])("refuses an expiry %s", (_name, stateLedger) => {
    const stored = { ...intent, stateLedger: stateLedger(intent.expiresAtLedger) };
    expectBoth(tx, refusedBy("expiry", /window/), stored);
  });
  it.each([1, 720])("accepts an expiry %i ledgers after the state ledger", (ahead) => {
    expectBoth(tx, { ok: true }, { ...intent, stateLedger: intent.expiresAtLedger - ahead });
  });
  it("refuses a first send from maxTime on, before any other check", async () => {
    const other = await builtFor({ amountStroops: "1" });
    vi.setSystemTime((Number(intent.maxTime) - 1) * 1000);
    expect(checked()).toEqual([{ ok: true }, { ok: true }]);
    vi.setSystemTime(Number(intent.maxTime) * 1000);
    expect(checked()).toEqual([{ ok: true }, refusedBy("expiry", /expired/)]);
    expect(checked(other)[1]).toEqual(refusedBy("expiry", /expired/));
  });
});

describe("time_bounds: one altered transaction each", () => {
  const bounds = (minTime: string, maxTime: string) =>
    new xdr.TimeBounds({
      minTime: xdr.Uint64.fromString(minTime),
      maxTime: xdr.Uint64.fromString(maxTime),
    });
  const v2 = (fields: Partial<ConstructorParameters<typeof xdr.PreconditionsV2>[0]>) =>
    xdr.Preconditions.precondV2(
      new xdr.PreconditionsV2({
        timeBounds: bounds("0", intent.maxTime),
        ledgerBounds: null,
        minSeqNum: null,
        minSeqAge: xdr.Uint64.fromString("0"),
        minSeqLedgerGap: 0,
        extraSigners: [],
        ...fields,
      }),
    );
  it.each<[string, RegExp, () => xdr.Preconditions]>([
    [
      "maxTime one second later",
      /maxTime differs/,
      () => xdr.Preconditions.precondTime(bounds("0", String(Number(intent.maxTime) + 1))),
    ],
    ["maxTime unlimited", /maxTime differs/, () => xdr.Preconditions.precondTime(bounds("0", "0"))],
    [
      "minTime in the future",
      /minTime/,
      () => xdr.Preconditions.precondTime(bounds(String(NOW + 10), intent.maxTime)),
    ],
    ["no time bounds", /no time bounds/, () => xdr.Preconditions.precondNone()],
    [
      "ledger bounds",
      /other preconditions/,
      () => v2({ ledgerBounds: new xdr.LedgerBounds({ minLedger: 0, maxLedger: 1 }) }),
    ],
    ["a minimum sequence age", /other preconditions/, () => v2({ minSeqLedgerGap: 1 })],
  ])("refuses %s", (_name, detail, cond) => {
    expectBoth(
      altered(tx, (raw) => raw.cond(cond())),
      refusedBy("time_bounds", detail),
    );
  });
  it("refuses a stored maxTime more than 50 seconds after the quote was requested", async () => {
    const stored = { ...intent, maxTime: String(Number(intent.maxTime) + 1) };
    expectBoth(await builtFor(stored), refusedBy("time_bounds", /too long/), stored);
  });
});

describe("auth: one altered authorization each", () => {
  const authorized = xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn;
  const transfer = (
    args: Partial<Record<"contract" | "to" | "fn", string>> & { amount?: bigint },
  ) =>
    new xdr.SorobanAuthorizedInvocation({
      function: authorized(
        new xdr.InvokeContractArgs({
          contractAddress: address(args.contract ?? XLM_SAC).address(),
          functionName: args.fn ?? "transfer",
          args: [
            address(PAYER),
            address(args.to ?? intent.trigger.contract),
            i128(args.amount ?? BigInt(AMOUNT)),
          ],
        }),
      ),
      subInvocations: [],
    });
  type Auth = xdr.SorobanAuthorizationEntry[];
  it.each<[string, RegExp, (auth: Auth) => Auth | void]>([
    ["a missing entry", /exactly one authorization/, () => []],
    ["an extra entry", /exactly one authorization/, (auth) => [...auth, ...auth]],
    [
      "address credentials",
      /own transaction signature/,
      ([entry]) => {
        entry!.credentials(
          xdr.SorobanCredentials.sorobanCredentialsAddress(
            new xdr.SorobanAddressCredentials({
              address: address(PAYER).address(),
              nonce: xdr.Int64.fromString("1"),
              signatureExpirationLedger: QUOTE_LEDGER + 12,
              signature: xdr.ScVal.scvVoid(),
            }),
          ),
        );
      },
    ],
    [
      "a root on another contract",
      /authorized call/,
      ([entry]) => {
        rootOf(entry!).contractAddress(address(otherContract()).address());
      },
    ],
    [
      "a root for another function",
      /authorized call/,
      ([entry]) => {
        rootOf(entry!).functionName("deposit");
      },
    ],
    [
      "a root with another argument",
      /authorized call/,
      ([entry]) => {
        rootOf(entry!).args()[6] = i128(1n);
      },
    ],
    [
      "no nested transfer",
      /exactly one nested/,
      ([entry]) => {
        entry!.rootInvocation().subInvocations([]);
      },
    ],
    [
      "a second nested transfer",
      /exactly one nested/,
      ([entry]) => {
        entry!.rootInvocation().subInvocations([transfer({}), transfer({ to: OWNER })]);
      },
    ],
    ["a nested transfer of another token", /payer's transfer/, nested({ contract: USDC_SAC })],
    ["a nested transfer to another address", /payer's transfer/, nested({ to: OWNER })],
    ["a nested transfer of another amount", /payer's transfer/, nested({ amount: 1n })],
    ["another nested call", /payer's transfer/, nested({ fn: "approve" })],
    [
      "a call under the nested transfer",
      /payer's transfer/,
      ([entry]) => {
        const pull = transfer({});
        pull.subInvocations([transfer({ to: OWNER })]);
        entry!.rootInvocation().subInvocations([pull]);
      },
    ],
  ])("refuses %s", (_name, detail, change) => {
    const changed = altered(tx, (raw) => {
      const op = raw.operations()[0]!.body().invokeHostFunctionOp();
      const auth = op.auth();
      op.auth(change(auth) ?? auth);
    });
    expectBoth(changed, refusedBy("auth", detail));
  });
  function nested(args: Parameters<typeof transfer>[0]) {
    return ([entry]: Auth) => {
      entry!.rootInvocation().subInvocations([transfer(args)]);
    };
  }
  function rootOf(entry: xdr.SorobanAuthorizationEntry) {
    return entry.rootInvocation().function().contractFn();
  }
});

describe("floor: the stored minimum against the stored floor", () => {
  it("refuses a stored intent whose min_out is one stroop below its floor", async () => {
    const minOutStroops = (BigInt(intent.floor.amountStroops) - 1n).toString();
    const stored = { ...intent, minOutStroops };
    expectBoth(await builtFor(stored), refusedBy("floor", /lowest minimum/), stored);
  });
  it("accepts a stored min_out above the floor", async () => {
    const minOutStroops = (BigInt(intent.floor.amountStroops) + 1n).toString();
    const stored = { ...intent, minOutStroops };
    expectBoth(await builtFor(stored), { ok: true }, stored);
  });
  it.each([-1n, 1n])(
    "refuses, at preparation only, a stored floor %i stroop off the formula",
    async (delta) => {
      const amountStroops = (BigInt(intent.floor.amountStroops) + delta).toString();
      const stored = {
        ...intent,
        minOutStroops: intent.quote.amountOutStroops,
        floor: { ...intent.floor, amountStroops },
      };
      expect(checked(await builtFor(stored), stored)).toEqual([
        refusedBy("floor", /does not follow/),
        { ok: true },
      ]);
    },
  );
});

describe("envelope: changes no field check covers", () => {
  it.each<[string, (raw: xdr.Transaction) => void]>([
    ["a raised fee", (raw) => raw.fee(raw.fee() + 1)],
    ["an added memo", (raw) => raw.memo(xdr.Memo.memoText("refund"))],
    ["another sequence number", (raw) => raw.seqNum(xdr.Int64.fromString("99"))],
    ["a raised resource fee", (raw) => raw.ext().sorobanData().resourceFee(new xdr.Int64(500_000))],
    [
      "a wider footprint",
      (raw) => {
        const footprint = raw.ext().sorobanData().resources().footprint();
        footprint.readWrite([...footprint.readWrite(), ...footprint.readOnly()]);
      },
    ],
  ])("refuses %s, which passes every field check", (_name, change) => {
    const changed = altered(tx, change);
    expectBoth(changed, { ok: true });
    expect(verifier.checkEnvelope(changed, txHash)).toEqual(refusedBy("envelope"));
  });
});

describe("a transaction that is not the prepared call keeps the generic message", () => {
  it.each<[string, (raw: xdr.Transaction) => void]>([
    ["a second operation", (raw) => void raw.operations().push(raw.operations()[0]!)],
    [
      "another operation source",
      (raw) => raw.operations()[0]!.sourceAccount(Keypair.fromPublicKey(OWNER).xdrMuxedAccount()),
    ],
    [
      "another transaction source",
      (raw) => raw.sourceAccount(Keypair.fromPublicKey(OWNER).xdrMuxedAccount()),
    ],
    [
      "another operation type",
      (raw) =>
        raw.operations([
          Operation.payment({ destination: OWNER, asset: Asset.native(), amount: "1" }),
        ]),
    ],
    [
      "another host function",
      (raw) =>
        raw
          .operations()[0]!
          .body()
          .invokeHostFunctionOp()
          .hostFunction(
            xdr.HostFunction.hostFunctionTypeUploadContractWasm(Buffer.from("not a call")),
          ),
    ],
    ["another trigger", (raw) => callOf(raw).contractAddress(address(otherContract()).address())],
    ["another function", (raw) => callOf(raw).functionName("deposit")],
    ["a missing argument", (raw) => void callOf(raw).args().pop()],
    ["an extra argument", (raw) => void callOf(raw).args().push(i128(1n))],
    ["another payer argument", (raw) => void (callOf(raw).args()[0] = address(OWNER))],
    [
      "another nonce",
      (raw) => void (callOf(raw).args()[3] = xdr.ScVal.scvBytes(Buffer.alloc(32, 1))),
    ],
  ])("refuses %s", (_name, change) => {
    expectBoth(altered(tx, change), GENERIC);
  });
  it("refuses a transaction decoded for another network", () => {
    expectBoth(new Transaction(tx.toEnvelope(), Networks.PUBLIC), GENERIC);
  });
});

describe("wiring and recipient: the live contracts and the stored intent", () => {
  const live = async (stored?: SwapIntent) =>
    verifier.checkState(candidate, await verifier.readState(candidate), stored);

  it("accepts the live contracts, with and without the intent", async () => {
    expect(await live()).toEqual({ ok: true });
    expect(await live(intent)).toEqual({ ok: true });
  });
  it("wiring: refuses a contract whose code changed after preparation", async () => {
    fixture.instances.payer.hash = "ab".repeat(32);
    expect(await live(intent)).toEqual(refusedBy("wiring", /payer.*code/));
  });
  it("wiring: refuses a step added after Pay since preparation", async () => {
    fixture.instances.payer.storage.NextSteps = steps(otherContract());
    expect(await live(intent)).toEqual(refusedBy("wiring", /last step/));
  });
  it("recipient: refuses a Pay recipient changed since preparation", async () => {
    fixture.instances.payer.storage.Recipient = address(OWNER);
    expect(await live(intent)).toEqual(refusedBy("recipient"));
  });

  const OTHER_ID = "22222222-2222-4222-8222-222222222222";
  const hash = "ab".repeat(32);
  it.each<[string, RegExp, (stored: SwapIntent) => void]>([
    ["wiring", /deployment/, (stored) => (stored.deploymentId = OTHER_ID)],
    ["wiring", /trigger step/, (stored) => (stored.trigger.nodeId = "x")],
    ["wiring", /trigger contract/, (stored) => (stored.trigger.contract = otherContract())],
    ["wiring", /swapper step/, (stored) => (stored.swapper.nodeId = "x")],
    ["wiring", /swapper contract/, (stored) => (stored.swapper.contract = otherContract())],
    ["wiring", /Pay step/, (stored) => (stored.pay.nodeId = "x")],
    ["wiring", /Pay contract/, (stored) => (stored.pay.contract = otherContract())],
    ["wiring", /input token/, (stored) => (stored.asset = otherContract())],
    ["wiring", /output token/, (stored) => (stored.assetOut = otherContract())],
    ["wiring", /router/, (stored) => (stored.quote.router = otherContract())],
    ["wiring", /trigger code/, (stored) => (stored.codeHashes.trigger = hash)],
    ["wiring", /swapper code/, (stored) => (stored.codeHashes.swapper = hash)],
    ["wiring", /Pay code/, (stored) => (stored.codeHashes.payer = hash)],
    ["recipient", /recipient differs/, (stored) => (stored.pay.recipient = OWNER)],
    ["recipient", /Pay amount/, (stored) => (stored.pay.amountStroops = "1")],
    ["recipient", /Pay percentage/, (stored) => (stored.pay.percentageBps = 9_999)],
  ])("%s: refuses a stored intent that differs from the live %s", async (check, detail, change) => {
    const stored = structuredClone(intent);
    change(stored);
    expect(await live(stored)).toEqual(refusedBy(check, detail));
  });
  it("reports an RPC failure as an error, never as a refusal or a pass", async () => {
    mock.rpc._getLedgerEntries.mockRejectedValue(new Error("https://rpc.example?key=secret"));
    const error = await verifier.readState(candidate).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "UPSTREAM_RPC" });
    expect(String(error)).not.toContain("secret");
  });
});

describe("a refusal as an API error", () => {
  it("names the check in the message and in fields.check", () => {
    const refusal = verifier.checkEnvelope(tx, "00".repeat(32));
    expect(() => assertVerified(refusal)).toThrow(
      expect.objectContaining({
        code: "VALIDATION",
        status: 422,
        message: expect.stringContaining("envelope check failed"),
        fields: { check: ["envelope"] },
      }),
    );
    expect(() => assertVerified({ ok: true })).not.toThrow();
  });
  it("has no check name when the transaction is not the prepared call", () => {
    const refusal = checked(altered(tx, (raw) => callOf(raw).functionName("deposit")))[0]!;
    expect(() => assertVerified(refusal)).toThrow(
      expect.objectContaining({ code: "VALIDATION", fields: undefined }),
    );
  });
});

it("verifies the intent a stored row gives back", () => {
  const stored = SwapIntentSchema.parse(JSON.parse(JSON.stringify(intent)));
  expect(stored).toEqual(intent);
  expect(stored.stateLedger).toBe(LEDGER);
  expectBoth(tx, { ok: true }, stored);
});

function callOf(raw: xdr.Transaction) {
  return raw.operations()[0]!.body().invokeHostFunctionOp().hostFunction().invokeContract();
}
