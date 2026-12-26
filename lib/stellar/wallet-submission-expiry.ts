import "server-only";
import { Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { db } from "@/lib/db";
import { env, stellarPassphrase } from "@/lib/env";
import { log } from "@/lib/log";
import { lookUpExpiry, readBackLatestLedger } from "./allowance-status";

// Retained history must start this long before the recorded preparation, so a difference between
// the database clock and ledger close times can never hide the start of the validity window.
const CLOCK_MARGIN_SECONDS = 300n;

type Prepared = { network: string; maxTime: string; createdAt: Date };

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
