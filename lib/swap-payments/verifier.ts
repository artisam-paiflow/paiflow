import "server-only";
import { Address, xdr, type Transaction } from "@stellar/stellar-sdk";
import {
  PROTECTED_SWAP_METHOD,
  networkPassphraseHash,
  payerTransfer,
  protectedSwapArgs,
} from "@/lib/stellar/protected-swap-call";
import type { ProtectedSwapState } from "@/lib/stellar/protected-swap-state";
import {
  checkSwapCandidate,
  readSwapCandidate,
  recogniseSwapSnapshots,
  type SwapCandidate,
} from "./recognition";
import type { SwapIntent } from "./schema";
import { MAX_QUOTE_LEDGERS, SWAP_EXPIRY_LEDGERS, SWAP_VALIDITY_SECONDS, swapFloor } from "./terms";
import {
  checkFailed,
  type FlowPaymentVerifier,
  type VerificationResult,
  type VerificationStage,
} from "./verification";

const OK = { ok: true } as const;
/** The message `assertControlTransaction` (lib/api/v1/control-intent.ts) already gives. */
const NOT_THE_PREPARED_CALL = {
  ok: false,
  message: "Transaction does not match the prepared wallet control",
} as const;

type Encodable = { toXDR(): Buffer };
const same = (a: Encodable, b: Encodable) => a.toXDR().equals(b.toXDR());

/** The transaction's one `execute_swap_v1` call by this payer on this trigger, or `null`. */
function swapCall(tx: Transaction, intent: SwapIntent) {
  try {
    const [op, ...others] = tx.operations;
    if (
      networkPassphraseHash(tx.networkPassphrase) !== intent.networkPassphraseHash ||
      tx.toEnvelope().switch().name !== "envelopeTypeTx" ||
      tx.source !== intent.payer ||
      others.length !== 0 ||
      op?.type !== "invokeHostFunction" ||
      (op.source !== undefined && op.source !== intent.payer)
    )
      return null;
    // Throws on any other host function.
    const call = op.func.invokeContract();
    const [payer, asset, amount, nonce, expiresAtLedger, assetOut, minOut, ...extra] = call.args();
    const expected = protectedSwapArgs(intent);
    if (
      Address.fromScAddress(call.contractAddress()).toString() !== intent.trigger.contract ||
      call.functionName().toString() !== PROTECTED_SWAP_METHOD ||
      !payer ||
      !asset ||
      !amount ||
      !nonce ||
      !expiresAtLedger ||
      !assetOut ||
      !minOut ||
      extra.length !== 0 ||
      !same(payer, expected.payer) ||
      !same(nonce, expected.nonce)
    )
      return null;
    return {
      call,
      args: { asset, amount, expiresAtLedger, assetOut, minOut },
      auth: op.auth ?? [],
    };
  } catch {
    return null;
  }
}

function checkTimeBounds(tx: Transaction, intent: SwapIntent): VerificationResult {
  const failed = (detail: string) => checkFailed("time_bounds", detail);
  if (!tx.timeBounds) return failed("the transaction has no time bounds");
  if (tx.toEnvelope().v1().tx().cond().switch().name !== "precondTime")
    return failed("the transaction has other preconditions");
  if (tx.timeBounds.minTime !== "0") return failed("minTime is not 0");
  if (tx.timeBounds.maxTime !== intent.maxTime)
    return failed("maxTime differs from the prepared intent");
  if (BigInt(intent.maxTime) > BigInt(intent.quote.requestedAt) + BigInt(SWAP_VALIDITY_SECONDS))
    return failed("maxTime is too long after the quote");
  return OK;
}

/** Exactly one source-account entry: this call, and under it only the payer's transfer. */
function checkAuth(
  auth: xdr.SorobanAuthorizationEntry[],
  call: xdr.InvokeContractArgs,
  intent: SwapIntent,
): VerificationResult {
  const failed = (detail: string) => checkFailed("auth", detail);
  const [entry, ...others] = auth;
  if (!entry || others.length !== 0)
    return failed("the transaction does not carry exactly one authorization entry");
  if (entry.credentials().switch().name !== "sorobanCredentialsSourceAccount")
    return failed("the authorization is not the payer's own transaction signature");
  const calls = (fn: xdr.SorobanAuthorizedFunction, expected: xdr.InvokeContractArgs) =>
    same(fn, xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(expected));
  const root = entry.rootInvocation();
  if (!calls(root.function(), call))
    return failed("the authorized call is not the transaction's call");
  const [nested, ...otherNested] = root.subInvocations();
  if (!nested || otherNested.length !== 0)
    return failed("the authorization does not hold exactly one nested call");
  if (!calls(nested.function(), payerTransfer(intent)) || nested.subInvocations().length !== 0)
    return failed("the nested call is not the payer's transfer of the amount to the trigger");
  return OK;
}

function checkExpiry(expiresAtLedger: xdr.ScVal, intent: SwapIntent): VerificationResult {
  const failed = (detail: string) => checkFailed("expiry", detail);
  if (!same(expiresAtLedger, protectedSwapArgs(intent).expiresAtLedger))
    return failed("expires_at_ledger differs from the prepared intent");
  if (intent.expiresAtLedger !== intent.quote.quoteLedger + SWAP_EXPIRY_LEDGERS)
    return failed("expires_at_ledger is not counted from the quote's ledger");
  if (
    intent.expiresAtLedger <= intent.stateLedger ||
    intent.expiresAtLedger > intent.stateLedger + MAX_QUOTE_LEDGERS
  )
    return failed("expires_at_ledger is outside the contract's window");
  return OK;
}

function checkFloor(intent: SwapIntent, stage: VerificationStage): VerificationResult {
  // At submission only the stored floor counts: there is no fresh quote (decision 9).
  if (
    stage === "preparation" &&
    intent.floor.amountStroops !==
      swapFloor(intent.quote.amountOutStroops, intent.floor.slippageBps).amountStroops
  )
    return checkFailed("floor", "the stored floor does not follow from the quote");
  if (BigInt(intent.minOutStroops) < BigInt(intent.floor.amountStroops))
    return checkFailed("floor", "min_out is below the lowest minimum allowed for the quote");
  return OK;
}

/** Fixed order, first failure reported, so one alteration has one predictable check name. */
function checkTransaction(
  tx: Transaction,
  intent: SwapIntent,
  stage: VerificationStage,
): VerificationResult {
  // `submitControlIntent` refuses the same instant (lib/api/v1/control-submission.ts).
  if (stage === "submission" && BigInt(intent.maxTime) <= BigInt(Math.floor(Date.now() / 1000)))
    return checkFailed("expiry", "the prepared transaction has expired; prepare a new one");

  const swap = swapCall(tx, intent);
  if (!swap) return NOT_THE_PREPARED_CALL;
  const { call, args, auth } = swap;
  const expected = protectedSwapArgs(intent);

  if (!same(args.amount, expected.amount))
    return checkFailed("amount", "the XLM amount differs from the prepared intent");
  if (!same(args.asset, expected.asset))
    return checkFailed("tokens", "the input token differs from the prepared intent");
  if (!same(args.assetOut, expected.assetOut))
    return checkFailed("tokens", "the output token differs from the prepared intent");
  if (!same(args.minOut, expected.minOut))
    return checkFailed("minimum", "min_out differs from the prepared intent");
  for (const check of [
    () => checkExpiry(args.expiresAtLedger, intent),
    () => checkTimeBounds(tx, intent),
    () => checkAuth(auth, call, intent),
    () => checkFloor(intent, stage),
  ]) {
    const result = check();
    if (!result.ok) return result;
  }
  return OK;
}

/** The live contracts against the snapshots, then against the stored intent. */
function checkState(
  candidate: SwapCandidate,
  state: ProtectedSwapState,
  intent?: SwapIntent,
): VerificationResult {
  const recognition = checkSwapCandidate(candidate, state);
  if (recognition.kind === "refused")
    return { ok: false, check: recognition.check, message: recognition.message };
  if (!intent) return OK;

  const { deployment } = recognition;
  const wiring: Array<[string, unknown, unknown]> = [
    ["deployment", candidate.deploymentId, intent.deploymentId],
    ["trigger step", deployment.trigger.nodeId, intent.trigger.nodeId],
    ["trigger contract", deployment.trigger.contract, intent.trigger.contract],
    ["swapper step", deployment.swapper.nodeId, intent.swapper.nodeId],
    ["swapper contract", deployment.swapper.contract, intent.swapper.contract],
    ["Pay step", deployment.pay.nodeId, intent.pay.nodeId],
    ["Pay contract", deployment.pay.contract, intent.pay.contract],
    ["input token", deployment.asset, intent.asset],
    ["output token", deployment.assetOut, intent.assetOut],
    ["router", deployment.router, intent.quote.router],
    ["trigger code", deployment.codeHashes.trigger, intent.codeHashes.trigger],
    ["swapper code", deployment.codeHashes.swapper, intent.codeHashes.swapper],
    ["Pay code", deployment.codeHashes.payer, intent.codeHashes.payer],
  ];
  const recipient: Array<[string, unknown, unknown]> = [
    ["recipient", deployment.pay.recipient, intent.pay.recipient],
    ["Pay amount", deployment.pay.amountStroops, intent.pay.amountStroops],
    ["Pay percentage", deployment.pay.percentageBps, intent.pay.percentageBps],
  ];
  for (const [check, fields] of [
    ["wiring", wiring],
    ["recipient", recipient],
  ] as const)
    for (const [name, live, stored] of fields)
      if (live !== stored)
        return checkFailed(check, `the ${name} differs from the prepared intent`);
  return OK;
}

/** Receive XLM -> Swap (XLM -> USDC) -> Pay. */
export const receiveSwapPayVerifier: FlowPaymentVerifier<
  SwapIntent,
  SwapCandidate,
  ProtectedSwapState
> = {
  flowType: "receive_swap_pay" satisfies SwapIntent["flowType"],
  recognise: recogniseSwapSnapshots,
  readState: readSwapCandidate,
  checkState,
  checkTransaction,
  checkEnvelope: (tx, preparedTxHash) =>
    tx.hash().toString("hex") === preparedTxHash
      ? OK
      : checkFailed("envelope", "this is not the exact transaction that was prepared"),
};
