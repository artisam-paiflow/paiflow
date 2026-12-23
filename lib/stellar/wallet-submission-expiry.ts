import "server-only";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { lookUpExpiry, readBackLatestLedger } from "./allowance-status";

// Retained history must start this long before the recorded preparation, so a difference between
// the database clock and ledger close times can never hide the start of the validity window.
const CLOCK_MARGIN_SECONDS = 300n;

/**
 * Whether a wallet payment or control prepared for this deployment can provably never land.
 * The time limit and preparation time come from the row written before the unsigned envelope
 * was returned, never from the caller. Local time only avoids needless RPC reads; the answer
 * comes from a closed ledger past the limit and a lookup covering the whole validity window.
 * Anything less is `false`: the outcome stays unknown.
 */
export async function walletSubmissionHasExpired(
  deploymentId: string,
  txHash: string,
): Promise<boolean> {
  try {
    const prepared = await db.walletSubmissionPreparation.findUnique({
      where: { txHash },
      select: { deploymentId: true, network: true, maxTime: true, createdAt: true },
    });
    if (
      !prepared ||
      prepared.deploymentId !== deploymentId ||
      prepared.network !== env().STELLAR_NETWORK ||
      !/^[1-9][0-9]*$/.test(prepared.maxTime) ||
      BigInt(prepared.maxTime) >= BigInt(Math.floor(Date.now() / 1000))
    )
      return false;
    const preparedAt =
      BigInt(Math.floor(prepared.createdAt.getTime() / 1000)) - CLOCK_MARGIN_SECONDS;
    const lookup = await lookUpExpiry(
      { txHash, maxTime: prepared.maxTime, preparedAt },
      await readBackLatestLedger(),
    );
    return lookup.state === "EXPIRED";
  } catch (err) {
    log.warn({ err, deploymentId, txHash }, "Expiry not proven; transaction outcome stays unknown");
    return false;
  }
}
