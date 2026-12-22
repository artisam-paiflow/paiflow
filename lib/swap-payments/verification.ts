import type { Deployment } from "@prisma/client";
import type { Transaction } from "@stellar/stellar-sdk";
import { AppError } from "@/lib/errors";

// What a verified payment checks, whatever its flow type. The design, and the order the
// checks run in: docs/design/2026-12-21-verified-swap-payments.md, "The verifier".

export type VerificationCheck =
  | "amount"
  | "tokens"
  | "minimum"
  | "expiry"
  | "time_bounds"
  | "auth"
  | "recipient"
  | "wiring"
  | "floor"
  | "envelope"
  | "simulation";

export type VerificationFailure = {
  ok: false;
  /** Absent only when the transaction is not the prepared call at all (another contract,
   * function, payer or nonce, a second operation): that keeps the generic message. */
  check?: VerificationCheck;
  message: string;
  /** Raw simulation diagnostics, never an envelope. */
  details?: string;
};
export type VerificationResult = { ok: true } | VerificationFailure;

/** `submission` is the first send of a signed transaction, not a retry. */
export type VerificationStage = "preparation" | "submission";

export type FlowRecognition<Candidate> =
  | { kind: "conditional" | "policy" | "legacy" }
  | { kind: "refused"; check: VerificationCheck; message: string }
  | { kind: "candidate"; candidate: Candidate };

/** One implementation per flow type. */
export interface FlowPaymentVerifier<Intent, Candidate, LedgerState> {
  readonly flowType: string;
  /** From the database row only, never RPC. */
  recognise(
    deployment: Pick<
      Deployment,
      "id" | "graphSnapshot" | "paramsSnapshot" | "pipelineSnapshot" | "unsignedXdr"
    >,
  ): FlowRecognition<Candidate>;
  /** One ledger read. An RPC failure throws `UPSTREAM_RPC`; it is never a refusal. */
  readState(candidate: Candidate): Promise<LedgerState>;
  /** `wiring`, `recipient`: the ledger against the snapshots and, when given, the intent. */
  checkState(candidate: Candidate, state: LedgerState, intent?: Intent): VerificationResult;
  /** Every field of the transaction against the intent. Pure: it makes no RPC call. */
  checkTransaction(tx: Transaction, intent: Intent, stage: VerificationStage): VerificationResult;
  /** `envelope`: the exact prepared transaction. Submission only. */
  checkEnvelope(tx: Transaction, preparedTxHash: string): VerificationResult;
}

export const checkFailedMessage = (check: VerificationCheck, detail: string) =>
  `Swap payment refused: ${check} check failed (${detail})`;

export function checkFailed(
  check: VerificationCheck,
  detail: string,
  details?: string,
): VerificationFailure {
  return { ok: false, check, message: checkFailedMessage(check, detail), details };
}

/** Throw a failed check as the `VALIDATION` error a route returns. */
export function assertVerified(result: VerificationResult): asserts result is { ok: true } {
  if (!result.ok)
    throw new AppError(
      "VALIDATION",
      result.message,
      result.check ? { check: [result.check] } : undefined,
      result.details,
    );
}
