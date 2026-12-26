import "server-only";
import { AppError } from "@/lib/errors";
import { sorobanRpc } from "./client";

type ExpirySubject = {
  txHash: string;
  maxTime: string;
  preparationLedger?: number;
  /** Unix seconds at which the envelope was recorded, before anyone could sign it. Used only
   * when no preparation ledger was stored. */
  preparedAt?: bigint;
};
/** A ledger the network has closed. Read it before the lookup it is used to judge. */
export type ClosedLedger = { sequence: number; closeTime: bigint };
/** `OPEN`: the network's own clock has not passed `maxTime` yet, so nothing is known. */
export type ExpiryLookup =
  | { state: "SUCCESS" | "FAILED"; ledger: number }
  | { state: "EXPIRED" }
  | { state: "OPEN" };

const validSequence = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 0xffff_ffff;
const validTime = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9]+$/.test(value) && BigInt(value) <= 0xffff_ffff_ffff_ffffn;

/** Throws rather than answer from an unclear reply. */
function closedLedger(sequence: unknown, closeTime: unknown): ClosedLedger {
  if (!validSequence(sequence) || !validTime(closeTime)) throw new Error("Invalid latest ledger");
  return { sequence, closeTime: BigInt(closeTime) };
}

/** The newest ledger, with the close time that `getLatestLedger` reports for it. For a batch:
 * every ledger call answers with the whole ledger, about 1 MB and 1 s on public testnet. */
export async function readLatestLedger(): Promise<ClosedLedger> {
  const latest = await sorobanRpc().getLatestLedger();
  return closedLedger(latest.sequence, latest.closeTime);
}

/** The newest ledger, with its close time read back by its sequence. */
export async function readBackLatestLedger(): Promise<ClosedLedger> {
  const server = sorobanRpc();
  const { sequence } = await server.getLatestLedger();
  if (!validSequence(sequence)) throw new Error("Invalid latest ledger");
  const { ledgers } = await server.getLedgers({
    startLedger: sequence,
    pagination: { limit: 1 },
  });
  if (ledgers[0]?.sequence !== sequence) throw new Error("Invalid latest ledger");
  return closedLedger(sequence, ledgers[0].ledgerCloseTime);
}

/** Whether the lookup's retained history reaches back to before the envelope existed. */
function coversPreparation(tx: ExpirySubject, oldestLedger: number, oldestCloseTime: string) {
  if (tx.preparationLedger !== undefined)
    return validSequence(tx.preparationLedger) && oldestLedger <= tx.preparationLedger;
  return tx.preparedAt !== undefined && BigInt(oldestCloseTime) <= tx.preparedAt;
}

/**
 * The proof that a transaction can never land, from one lookup made after `closed` was read.
 * `closed` may be shared by many lookups: it only sets how recent each must be, and every
 * lookup must show by itself that it covers the whole validity window. Throws when the lookup
 * cannot settle it.
 */
export async function lookUpExpiry(tx: ExpirySubject, closed: ClosedLedger): Promise<ExpiryLookup> {
  if (closed.closeTime <= BigInt(tx.maxTime)) return { state: "OPEN" };
  // A transaction may have landed while fetching the closing ledger.
  const final = await sorobanRpc().getTransaction(tx.txHash);
  if (final.status === "SUCCESS" || final.status === "FAILED")
    return { state: final.status, ledger: final.ledger };
  // The independently read ledger does not establish the lookup backend's
  // freshness or history coverage (RPC requests may hit different replicas).
  // Legacy intents without a preparation bound must retain unknown finality.
  if (
    final.status !== "NOT_FOUND" ||
    !validSequence(final.latestLedger) ||
    !validSequence(final.oldestLedger) ||
    !validTime(final.latestLedgerCloseTime) ||
    !validTime(final.oldestLedgerCloseTime) ||
    !coversPreparation(tx, final.oldestLedger, final.oldestLedgerCloseTime) ||
    final.latestLedger < closed.sequence ||
    final.latestLedger < final.oldestLedger ||
    BigInt(final.latestLedgerCloseTime) < closed.closeTime ||
    BigInt(final.latestLedgerCloseTime) <= BigInt(tx.maxTime) ||
    BigInt(final.oldestLedgerCloseTime) > BigInt(final.latestLedgerCloseTime) ||
    BigInt(final.oldestLedgerCloseTime) > BigInt(tx.maxTime)
  )
    throw new Error("The lookup does not prove expiry");
  return { state: "EXPIRED" };
}

/** NOT_FOUND plus wall-clock time cannot prove an uncertain approval expired. */
export async function allowanceHasExpired(tx: ExpirySubject): Promise<boolean> {
  try {
    const got = await sorobanRpc().getTransaction(tx.txHash);
    if (got.status === "SUCCESS" || got.status === "FAILED") return false;
    if (got.status !== "NOT_FOUND") throw new Error();
    return (await lookUpExpiry(tx, await readBackLatestLedger())).state === "EXPIRED";
  } catch {
    throw new AppError(
      "UPSTREAM_RPC",
      "Cannot establish approval finality; check its status again before approving",
    );
  }
}
