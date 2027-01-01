import "server-only";
import type { Deployment, WalletControlIntent } from "@prisma/client";
import { Address, type Transaction, type xdr } from "@stellar/stellar-sdk";
import { linkApiTransaction } from "@/lib/api/request-history/context";
import { apiTokenKey, type ApiTokenType } from "@/lib/api/v1/auth";
import {
  parseControlTransaction,
  recordControlFinality,
  verifyControlTransaction,
} from "@/lib/api/v1/control-intent";
import { submitControlIntent } from "@/lib/api/v1/control-submission";
import { waitForFinal } from "@/lib/api/v1/execute";
import { prepareFailure } from "@/lib/api/v1/prepare-error";
import type { ExecutePrepared, TransactionStatus } from "@/lib/api/v1/schema";
import { getTransactionStatus, wasSubmittedHere } from "@/lib/api/v1/transaction-status";
import { acquireWaitSlot } from "@/lib/api/v1/wait-slots";
import { audit } from "@/lib/audit";
import { env, stellarPassphrase } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { sorobanRpc } from "@/lib/stellar/client";
import { assertAmountMatchesFlow } from "@/lib/stellar/assert-inbound-amount";
import { interactiveRpcBudgetExpired } from "@/lib/stellar/interactive-rpc-budget";
import { PROTECTED_SWAP_METHOD } from "@/lib/stellar/protected-swap-call";
import { simulateSignedSwap } from "@/lib/stellar/signed-swap-simulation";
import { SWAP_ACTION, createSwapIntent, findSwapIntent, isUnsentSwapIntent } from "./persistence";
import { payerPrepareFailure } from "./payer-prepare-error";
import { prepareSwapTransaction } from "./preparation";
import {
  confirmSwapCandidate,
  type SwapCandidate,
  type SwapPaymentRefusal,
  type SwapSnapshotRecognition,
} from "./recognition";
import { SwapIntentSchema, type SwapIntent } from "./schema";
import { assertVerified } from "./verification";
import { receiveSwapPayVerifier as verifier } from "./verifier";

// Prepare and submit a protected swap payment, for the partner API (#1333) and the app routes
// (#1334). The order of the steps is the design:
// docs/design/2026-12-21-verified-swap-payments.md, "Preparation" and "Submission".

/** Who is asking. The app routes are public: the payer's signature is their authorization. */
export type SwapPaymentCaller =
  | { path: "api"; ip: string; tokenId: string; tokenType?: ApiTokenType }
  | { path: "app"; ip: string };

/** What `recogniseSwapSnapshots()` answers for a deployment that never takes plain `deposit`.
 * Every other answer keeps its own path and must not reach this service. */
export type ProtectedSwapRecognition = Extract<
  SwapSnapshotRecognition,
  { kind: "candidate" | "refused" }
>;

type RefusalReason = "no_matching_intent" | "plain_deposit" | "not_protected_swap";

/** A signed transaction that is not a prepared swap payment at all, so no check has a name. */
class SwapSubmissionRefusal extends AppError {
  constructor(
    readonly reason: RefusalReason,
    message: string,
  ) {
    super("VALIDATION", message);
  }
}

/** What is known about a payment when it is refused. Never an envelope, signed or not. */
type Evidence = { payer: string; intent?: string; txHash?: string };

function auditCaller(caller: SwapPaymentCaller, deployment: Deployment) {
  return caller.path === "api"
    ? {
        userId: deployment.ownerId,
        token: { tokenId: caller.tokenId, tokenType: caller.tokenType ?? "deployment_token" },
      }
    : { userId: null, token: {} };
}

/** Only an `AppError`'s message is ours to store: another error can quote what it was given. */
function describeRefusal(error: unknown) {
  if (!(error instanceof AppError)) return { message: "Unexpected error" };
  const check = error.fields?.check?.[0];
  if (check) return { check, message: error.message };
  if (error instanceof SwapSubmissionRefusal)
    return { reason: error.reason, message: error.message };
  if (error.code === "UPSTREAM_RPC") return { reason: "rpc_unavailable", message: error.message };
  return { message: error.message };
}

async function auditRefusal(
  action: "SWAP_PAYMENT_PREPARE_REFUSED" | "SWAP_PAYMENT_SUBMIT_REFUSED",
  input: { deployment: Deployment; caller: SwapPaymentCaller },
  evidence: Partial<Evidence>,
  error: unknown,
) {
  const { userId, token } = auditCaller(input.caller, input.deployment);
  await audit({
    action,
    userId,
    ip: input.caller.ip,
    metadata: {
      deploymentId: input.deployment.id,
      path: input.caller.path,
      ...evidence,
      ...token,
      ...describeRefusal(error),
    },
  });
}

const recognitionRefused = ({ check, message }: SwapPaymentRefusal) =>
  new AppError("VALIDATION", message, { check: [check] });

/**
 * Quote, build, check and store one protected swap payment, and return its unsigned
 * transaction with the intent as stored. Nothing is returned for signing unless it is stored.
 * `prepared` is the partner API's whole response; the intent is for the caller, not the client.
 */
export async function prepareSwapPayment(input: {
  deployment: Deployment;
  recognition: ProtectedSwapRecognition;
  payer: string;
  amountStroops: string;
  caller: SwapPaymentCaller;
}): Promise<{ prepared: ExecutePrepared; intent: SwapIntent }> {
  const { deployment, recognition, payer, caller } = input;
  // The request may carry leading zeros; the intent stores the plain number.
  const amountStroops = BigInt(input.amountStroops).toString();
  const evidence: Evidence = { payer };
  try {
    if (recognition.kind === "refused") throw recognitionRefused(recognition);
    const confirmed = await confirmSwapCandidate(recognition.candidate);
    if (confirmed.kind === "refused") throw recognitionRefused(confirmed);
    assertAmountMatchesFlow(deployment.id, deployment.graphSnapshot, amountStroops, {
      fixedSplitBatching: true,
    });
    const prepared = await prepareSwapTransaction({
      deploymentId: deployment.id,
      deployment: confirmed.deployment,
      payer,
      amountStroops,
    }).catch((error: unknown) => {
      throw caller.path === "app" ? payerPrepareFailure(error) : prepareFailure(error);
    });
    evidence.txHash = prepared.txHash;
    const stored = await createSwapIntent({
      deployment,
      intent: prepared.intent,
      unsignedXdr: prepared.xdr,
    });
    linkApiTransaction(stored.txHash);
    if (caller.path === "api") {
      const { userId, token } = auditCaller(caller, deployment);
      await audit({
        action: "API_EXECUTE_PREPARED",
        userId,
        ip: caller.ip,
        metadata: {
          deploymentId: deployment.id,
          ...token,
          intent: stored.id,
          txHash: stored.txHash,
          from: payer,
          amount: amountStroops,
          protectedSwap: true,
        },
      });
    }
    // Only these four: SDK 0.3.0 refuses an intent or hash without a policy-v1 `execution`.
    return {
      prepared: {
        xdr: prepared.xdr,
        networkPassphrase: stellarPassphrase(),
        network: env().STELLAR_NETWORK,
        expiresAt: new Date(Number(stored.maxTime) * 1000).toISOString(),
      },
      intent: SwapIntentSchema.parse(stored.executionIntent),
    };
  } catch (error) {
    await auditRefusal("SWAP_PAYMENT_PREPARE_REFUSED", input, evidence, error);
    throw error;
  }
}

/** The transaction's one contract call, if that is all it does. */
function onlyCall(tx: Transaction) {
  const [op, ...others] = tx.operations;
  if (op?.type !== "invokeHostFunction" || others.length !== 0) return null;
  try {
    // Throws on any other host function.
    const call = op.func.invokeContract();
    return {
      contract: Address.fromScAddress(call.contractAddress()).toString(),
      method: call.functionName().toString(),
      call,
    };
  } catch {
    return null;
  }
}

/** The hash of a plain `deposit`, when the deployment record cannot say which trigger is its own. */
function plainDepositHash(signedXdr: string): string | null {
  try {
    const tx = parseControlTransaction(signedXdr);
    return onlyCall(tx)?.method === "deposit" ? tx.hash().toString("hex") : null;
  } catch {
    return null;
  }
}

/** The payer and nonce a swap intent is found by. */
function lookupKey(call: xdr.InvokeContractArgs) {
  const [payer, , , nonce] = call.args();
  if (!payer || !nonce) return null;
  try {
    // Both throw on a value of another type, and the first on an address type the SDK cannot
    // read. No stored intent has either.
    return { payer: Address.fromScVal(payer).toString(), nonce: nonce.bytes().toString("hex") };
  } catch {
    return null;
  }
}

/** The stored intent of a signed transaction, in any state. From the envelope and the database
 * only: no RPC call is made. */
async function findSubmittedIntent(
  tx: Transaction,
  candidate: SwapCandidate,
  evidence: Partial<Evidence>,
) {
  const only = onlyCall(tx);
  if (only?.contract !== candidate.trigger.contract || only.method !== PROTECTED_SWAP_METHOD)
    throw new SwapSubmissionRefusal(
      "not_protected_swap",
      "The transaction is not a protected swap payment on this deployment's trigger",
    );
  const key = lookupKey(only.call);
  if (key) evidence.payer = key.payer;
  const row = key && (await findSwapIntent({ deploymentId: candidate.deploymentId, ...key }));
  if (!row)
    throw new SwapSubmissionRefusal(
      "no_matching_intent",
      "No matching intent: this swap payment was not prepared for this deployment and payer",
    );
  evidence.intent = row.id;
  const stored = SwapIntentSchema.safeParse(row.executionIntent);
  if (!stored.success) throw new AppError("INTERNAL", "The stored swap intent is unreadable");
  return { row, intent: stored.data };
}

/** The transaction Paiflow prepared, byte for byte, signed by its payer. */
function isSignedOriginal(row: WalletControlIntent, signedXdr: string): boolean {
  try {
    verifyControlTransaction(row, signedXdr);
    return true;
  } catch {
    return false;
  }
}

const failedCheck = (error: unknown) =>
  error instanceof AppError && error.code === "VALIDATION" ? error.fields?.check?.[0] : undefined;

/** The same refusal, as a new error that tells the payer to check the original transaction before
 * paying again. `NOT_FOUND` right after a broadcast is not proof, so that is said even then. */
function checkFirst(refusal: AppError, txHash: string, found = ""): AppError {
  const reason = /[.!?]$/.test(refusal.message) ? refusal.message : `${refusal.message}.`;
  return new AppError(
    refusal.code,
    `${reason} ${found}If you already sent it yourself, check transaction ${txHash} before paying again.`,
    refusal.fields,
    refusal.details,
    refusal.retryAfterSeconds,
  );
}

/** The one network lookup before a refusal of the prepared transaction (decision 16). */
async function lookUpBeforeRefusal(txHash: string) {
  const got = await sorobanRpc()
    .getTransaction(txHash)
    .catch(() => null);
  if (got?.status === "SUCCESS" || got?.status === "FAILED" || got?.status === "NOT_FOUND")
    return got;
  throw new AppError(
    "UPSTREAM_RPC",
    `The result of this swap payment could not be confirmed. This request sent nothing. Check transaction ${txHash} before preparing another payment`,
  );
}

/** The last checks before a first send: the live contracts, then the signed transaction. */
async function assertSwapEligible(
  tx: Transaction,
  candidate: SwapCandidate,
  id: string,
  intent: SwapIntent,
) {
  try {
    const state = await verifier.readState(candidate);
    assertVerified(verifier.checkState(candidate, state, intent));
    assertVerified(await simulateSignedSwap(tx, intent));
  } catch (error) {
    // The same transaction sent by a simultaneous request fails these checks once it lands.
    // Its claim moved the intent on, so nothing is left to claim here and the caller gets
    // that payment's status, not a refusal that would invite a second payment.
    if (await isUnsentSwapIntent(id)) throw error;
  }
}

/** Submit a signed protected swap payment, or report the one already sent. */
export async function submitSwapPayment(input: {
  deployment: Deployment;
  recognition: ProtectedSwapRecognition;
  signedXdr: string;
  wait: boolean;
  caller: SwapPaymentCaller;
}): Promise<TransactionStatus> {
  const { deployment, recognition, signedXdr, caller } = input;
  const evidence: Partial<Evidence> = {};
  const refuse = async (error: unknown): Promise<never> => {
    await auditRefusal("SWAP_PAYMENT_SUBMIT_REFUSED", input, evidence, error);
    throw error;
  };
  /** A plain deposit is never sent from here, but it may have been submitted before this
   * deployment took protected swaps only. Then its status is the answer: a refusal would invite a
   * second payment. */
  const refuseDeposit = async (hash: string, error: AppError): Promise<TransactionStatus> => {
    if (!(await wasSubmittedHere(deployment, hash))) return refuse(error);
    linkApiTransaction(hash);
    return getTransactionStatus(
      deployment,
      hash,
      // As in `submitControlIntent()`: public lookups do not use up the deployment's allowance.
      caller.path === "app" ? `public-swap:${hash}` : undefined,
    );
  };
  if (recognition.kind === "refused") {
    const refusal = recognitionRefused(recognition);
    const hash = plainDepositHash(signedXdr);
    return hash ? refuseDeposit(hash, checkFirst(refusal, hash)) : refuse(refusal);
  }
  const { candidate } = recognition;
  const tx = parseControlTransaction(signedXdr);
  const submittedHash = tx.hash().toString("hex");
  evidence.txHash = submittedHash;
  evidence.payer = tx.source;
  const only = onlyCall(tx);
  if (only?.contract === candidate.trigger.contract && only.method === "deposit")
    return refuseDeposit(
      submittedHash,
      new SwapSubmissionRefusal(
        "plain_deposit",
        `This deployment takes protected swap payments only, not a plain deposit. If you already sent it yourself, check transaction ${submittedHash} before paying again. Otherwise prepare the payment again and sign the transaction it returns`,
      ),
    );
  const { row, intent } = await findSubmittedIntent(tx, candidate, evidence).catch(refuse);
  const { id, txHash } = row;

  /**
   * The payer may have broadcast the prepared transaction themselves. A refusal would then
   * invite them to pay twice, so the exact transaction is looked up once before it is refused
   * (decision 16). An altered or unsigned one is refused with no RPC call.
   */
  const refuseUnlessLanded = async (error: unknown): Promise<TransactionStatus> => {
    if (
      !(error instanceof AppError) ||
      !(error.code === "VALIDATION" || error.code === "CONFLICT") ||
      !isSignedOriginal(row, signedXdr)
    )
      return refuse(error);
    const got = await lookUpBeforeRefusal(txHash).catch(refuse);
    if (got.status !== "NOT_FOUND") {
      linkApiTransaction(txHash);
      await recordControlFinality(deployment.id, txHash, got.status, got.ledger);
      return getTransactionStatus(deployment, txHash);
    }
    // A simultaneous request claimed it meanwhile: it is on its way, not refused.
    if (!(await isUnsentSwapIntent(id)))
      return { txHash, network: env().STELLAR_NETWORK, status: "UNKNOWN" };
    return refuse(checkFirst(error, txHash, "It was not found on the network. "));
  };

  if (row.state === "PREPARED") {
    try {
      assertVerified(verifier.checkTransaction(tx, intent, "submission"));
      assertVerified(verifier.checkEnvelope(tx, txHash));
    } catch (error) {
      return refuseUnlessLanded(error);
    }
  } else {
    try {
      verifyControlTransaction(row, signedXdr);
    } catch (error) {
      return refuse(error);
    }
  }

  const token =
    caller.path === "api" ? { tokenId: caller.tokenId, tokenType: caller.tokenType } : {};
  const result = await submitControlIntent({
    deployment,
    ...token,
    action: SWAP_ACTION,
    intent: id,
    signedXdr,
    ip: caller.ip,
    assertEligible: () => assertSwapEligible(tx, candidate, id, intent),
  }).catch(async (error: unknown) => {
    // Past the claim an error is about a payment that may be on its way, not a refusal. Only a
    // failed check is always from before it, whoever has claimed the intent since.
    if (!failedCheck(error) && !(await isUnsentSwapIntent(id))) throw error;
    return refuseUnlessLanded(error);
  });
  if (result.status !== "PENDING" || !input.wait || interactiveRpcBudgetExpired()) return result;
  const slot = await acquireWaitSlot(
    caller.path === "api"
      ? apiTokenKey(caller.tokenId, caller.tokenType)
      : `public-execution:${deployment.id}:${intent.payer}`,
  );
  if (!slot) return result;
  try {
    const got = await waitForFinal(txHash);
    if (got.status === "SUCCESS" || got.status === "FAILED") {
      await recordControlFinality(deployment.id, txHash, got.status, got.ledger);
      return await getTransactionStatus(deployment, txHash);
    }
  } catch {
    // The payment was accepted and stays recoverable by its hash. A failed wait must not read
    // as a failed payment.
  } finally {
    await slot.release();
  }
  return result;
}
