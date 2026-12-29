import "server-only";
import { Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { db } from "@/lib/db";
import { env, stellarPassphrase } from "@/lib/env";
import { retainedControlFinality } from "@/lib/deployments/control-finality";
import { log } from "@/lib/log";
import { SWAP_ACTION } from "@/lib/swap-payments/persistence";
import { lookUpExpiry, readBackLatestLedger } from "./allowance-status";

// Retained history must start this long before the recorded preparation, so a difference between
// the database clock and ledger close times can never hide the start of the validity window.
const CLOCK_MARGIN_SECONDS = 300n;

type Prepared = { network: string; maxTime: string; createdAt: Date };

/** A bounded time limit behind the local clock. It only avoids needless RPC reads. */
const timeLimitPassed = (maxTime: string) =>
  /^[1-9][0-9]*$/.test(maxTime) && BigInt(maxTime) < BigInt(Math.floor(Date.now() / 1000));

/**
 * The deploy transaction itself has no preparation row: only payments and controls write one.
 * Its deployment row, created before the unsigned envelope was returned, holds that envelope,
 * so the time limit is read from the exact transaction this hash names.
 */
async function preparedDeploy(deploymentId: string, txHash: string): Promise<Prepared | null> {
  const deployment = await db.deployment.findUnique({
    where: { id: deploymentId },
    select: { network: true, unsignedXdr: true, createdAt: true },
  });
  if (!deployment?.unsignedXdr || deployment.network !== env().STELLAR_NETWORK) return null;
  const tx = TransactionBuilder.fromXDR(deployment.unsignedXdr, stellarPassphrase());
  if (!(tx instanceof Transaction) || !tx.timeBounds || tx.hash().toString("hex") !== txHash)
    return null;
  return {
    network: deployment.network,
    maxTime: tx.timeBounds.maxTime,
    createdAt: deployment.createdAt,
  };
}

/**
 * Whether a wallet payment, control or deploy prepared for this deployment can provably never
 * land. The time limit and preparation time come from the row written before the unsigned
 * envelope was returned, never from the caller. Local time only avoids needless RPC reads; the answer
 * comes from a closed ledger past the limit and a lookup covering the whole validity window.
 * Anything less is `false`: the outcome stays unknown.
 */
export async function walletSubmissionHasExpired(
  deploymentId: string,
  txHash: string,
): Promise<boolean> {
  try {
    const recorded = await db.walletSubmissionPreparation.findUnique({
      where: { txHash },
      select: { deploymentId: true, network: true, maxTime: true, createdAt: true },
    });
    if (recorded && recorded.deploymentId !== deploymentId) return false;
    const prepared = recorded ?? (await preparedDeploy(deploymentId, txHash));
    if (
      !prepared ||
      prepared.network !== env().STELLAR_NETWORK ||
      !timeLimitPassed(prepared.maxTime)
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

/**
 * The final result of a protected swap payment that RPC no longer, or never, finds. A stored
 * result or expiry was written only on proof from the ledger. An open intent, sent or not, needs
 * that same proof here: RPC can refuse a payment after Paiflow claimed it, which proves nothing.
 * Anything less is `null`. Writes nothing: the expiry cron closes the intent.
 * docs/design/2026-12-28-quote-approval.md, "`tx-status` for swap payments".
 */
export async function swapPaymentOutcome(
  deploymentId: string,
  txHash: string,
): Promise<"SUCCESS" | "FAILED" | "EXPIRED" | null> {
  try {
    const intent = await db.walletControlIntent.findFirst({
      where: { txHash, deploymentId, network: env().STELLAR_NETWORK, action: SWAP_ACTION },
      select: {
        txHash: true,
        network: true,
        state: true,
        ledger: true,
        maxTime: true,
        preparationLedger: true,
      },
    });
    if (!intent) return null;
    if (intent.state === "EXPIRED") return "EXPIRED";
    if (intent.state !== "PREPARED" && intent.state !== "SUBMITTING")
      return retainedControlFinality(intent)?.state ?? null;
    if (!timeLimitPassed(intent.maxTime)) return null;
    const lookup = await lookUpExpiry(intent, await readBackLatestLedger());
    // One that landed meanwhile is reported, with its bookkeeping, by the next status check.
    return lookup.state === "EXPIRED" ? "EXPIRED" : null;
  } catch (err) {
    log.warn({ err, deploymentId, txHash }, "Swap payment result not proven; it stays unknown");
    return null;
  }
}
