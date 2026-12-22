import "server-only";
import type { Prisma } from "@prisma/client";
import { reconcileControlIntent } from "@/lib/api/v1/control-intent";
import { createLimiter } from "@/lib/concurrency";
import { CRON_LIMITS } from "@/lib/cron/config";
import { db } from "@/lib/db";
import {
  limitLockWait,
  runDeploymentWork,
  withDeploymentLockLimit,
} from "@/lib/deployments/service-work";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { readLatestLedger, type ClosedLedger } from "./allowance-status";
import { withInteractiveRpcBudget } from "./interactive-rpc-budget";

/** One slow row must not use up the shared cron's time. */
const ROW_RPC_BUDGET_MS = 3_000;
/** Nor may a deployment lock that another connection holds. A payment holds it for a few ms. */
const ROW_LOCK_WAIT_MS = 500;

/**
 * Close swap intents past their `maxTime`: never sent, or sent and never landed. Swap intents
 * have no reconcile route, and an open one blocks retirement. `reconcileControlIntent` records
 * the real result of a transaction that landed and marks one `EXPIRED` only when the ledger
 * proves it never will; without that proof the intent stays as it is and is tried again. The
 * clock only selects rows here, it never expires one, and nothing is ever sent.
 *
 * The newest ledger is read once, before every lookup, so each row costs one RPC call.
 *
 * A row whose deployment is locked for too long fails and is tried again later: an expiry is
 * never recorded without that lock.
 *
 * Retirement reconciles its own intents, so only `ACTIVE` deployments are selected.
 */
export async function reconcileExpiredSwapIntents({
  batch = CRON_LIMITS.reconcileExpiredSwapIntents.batch,
  budgetMs = CRON_LIMITS.reconcileExpiredSwapIntents.budgetMs,
  concurrency = CRON_LIMITS.reconcileExpiredSwapIntents.concurrency,
}: { batch?: number; budgetMs?: number; concurrency?: number } = {}) {
  const started = Date.now();
  let visited = 0,
    checked = 0,
    closed = 0,
    failed = 0;
  const retained = (id: string) => {
    failed++;
    log.warn({ intentId: id }, "swap intent expiry unproven; intent left open for a retry");
  };
  // CASE, because Postgres may evaluate a bare cast on rows the other conditions exclude.
  const rows = await db.$queryRaw<
    Array<{ id: string; deploymentId: string; finalityNextCheckAt: Date }>
  >`
    SELECT i."id", i."deploymentId", i."finalityNextCheckAt"
    FROM "WalletControlIntent" i
    JOIN "Deployment" d ON d."id" = i."deploymentId"
    WHERE i."network" = ${env().STELLAR_NETWORK}
      AND d."network" = i."network" AND d."serviceState" = 'ACTIVE'
      AND i."action" = 'swap.execute' AND i."state" IN ('PREPARED', 'SUBMITTING')
      AND i."finalityNextCheckAt" <= ${new Date()}
      AND CASE WHEN i."maxTime" ~ '^[0-9]{1,15}$'
        THEN i."maxTime"::bigint < ${BigInt(Math.floor(started / 1000))} ELSE false END
    ORDER BY i."finalityNextCheckAt", i."id"
    LIMIT ${Math.max(0, Math.min(100, Math.floor(batch)))}
  `;
  if (!rows.length) return { checked, closed, failed, truncated: false };
  let ledger: ClosedLedger;
  try {
    // Inside the batch's own budget: a slow answer costs rows, never the cron's time.
    ledger = await withInteractiveRpcBudget(
      readLatestLedger,
      Math.max(0, budgetMs - (Date.now() - started)),
    );
  } catch (error) {
    // The name only: an RPC error's message can hold the endpoint's URL.
    log.warn(
      { error: error instanceof Error ? error.name : "unknown" },
      "latest ledger unavailable; expired swap intents left open for a retry",
    );
    return { checked, closed, failed: rows.length, truncated: true };
  }
  /** Before a row is tried, so that one that keeps failing goes behind the others. */
  const postpone = (row: (typeof rows)[number], client: Prisma.TransactionClient) =>
    client.walletControlIntent.updateMany({
      where: { id: row.id, finalityNextCheckAt: row.finalityNextCheckAt },
      data: { finalityNextCheckAt: new Date(Date.now() + 60_000) },
    });
  const check = async (row: (typeof rows)[number]) => {
    if (Date.now() - started >= budgetMs) return;
    visited++;
    try {
      await runDeploymentWork(row.deploymentId, "swap-intent-expiry", async () => {
        const claim = await postpone(row, db);
        if (!claim.count) return;
        checked++;
        try {
          const intent = await withInteractiveRpcBudget(
            () => reconcileControlIntent(row.id, row.deploymentId, "swap.execute", ledger),
            ROW_RPC_BUDGET_MS,
          );
          if (intent.state !== "PREPARED" && intent.state !== "SUBMITTING") closed++;
        } catch {
          // Here, because `runDeploymentWork` hides a finality conflict.
          retained(row.id);
        }
      });
    } catch {
      retained(row.id);
      // Not admitted, so not postponed yet.
      await db
        .$transaction(async (tx) => {
          await limitLockWait(tx);
          await postpone(row, tx);
        })
        .catch(() => undefined);
    }
  };
  // One at a time, a row's lookup would let only a few close in the budget.
  const limit = createLimiter(concurrency);
  await Promise.all(
    rows.map((row) => limit(() => withDeploymentLockLimit(ROW_LOCK_WAIT_MS, () => check(row)))),
  );
  return { checked, closed, failed, truncated: visited < rows.length };
}
