import "server-only";
import { CRON_LIMITS } from "@/lib/cron/config";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { log } from "@/lib/log";

/** RPC keeps about 7 days. A swap intent older than that can never be proven expired, and blocks
 * its deployment's retirement for good, so this leaves about six days to act. */
const ALERT_AFTER_SECONDS = 24 * 60 * 60;
/** The cron runs every minute; each code is logged once per this long, by this process. */
export const BACKLOG_ALERT_INTERVAL_MS = 60 * 60_000;
const lastLoggedAt = new Map<string, number>();

function logHourly(code: string, details: object, message: string): void {
  if (Date.now() - (lastLoggedAt.get(code) ?? 0) < BACKLOG_ALERT_INTERVAL_MS) return;
  lastLoggedAt.set(code, Date.now());
  log.error({ code, ...details }, message);
}

/** Test hook: forget what was last logged. */
export function resetBacklogAlert(): void {
  lastLoggedAt.clear();
}

/**
 * Report swap intents that are past their `maxTime` and still open, and log an error when the
 * oldest is more than a day overdue (decision 17). It counts retiring deployments too: they
 * reconcile their own intents, but one there can outlive RPC's history in the same way. Only
 * a count and an age leave here, never an address. It never throws and its query has a time
 * limit, so the cron goes on.
 */
export async function checkOverdueSwapIntents({
  budgetMs = CRON_LIMITS.overdueSwapIntents.budgetMs,
}: { budgetMs?: number } = {}) {
  try {
    const now = Math.floor(Date.now() / 1000);
    // One `=` for each state, not `IN`: Postgres then finds the open rows in the index
    // `[deploymentId, network, nodeId, state]` instead of reading every swap ever prepared.
    // CASE, because it may evaluate a bare cast on rows the other conditions exclude.
    const [row] = await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(budgetMs)}, true)`;
        return tx.$queryRaw<Array<{ overdue: bigint; oldest: bigint | null }>>`
          SELECT count(*) AS "overdue", min("maxTime"::bigint) AS "oldest"
          FROM (
            SELECT "maxTime" FROM "WalletControlIntent"
            WHERE "network" = ${env().STELLAR_NETWORK} AND "action" = 'swap.execute'
              AND "state" = 'PREPARED'
            UNION ALL
            SELECT "maxTime" FROM "WalletControlIntent"
            WHERE "network" = ${env().STELLAR_NETWORK} AND "action" = 'swap.execute'
              AND "state" = 'SUBMITTING'
          ) open
          WHERE CASE WHEN "maxTime" ~ '^[0-9]{1,15}$'
            THEN "maxTime"::bigint < ${BigInt(now)} ELSE false END
        `;
      },
      { timeout: budgetMs + 1_000 },
    );
    const overdue = Number(row?.overdue ?? 0);
    const oldestOverdueSeconds = row?.oldest == null ? 0 : now - Number(row.oldest);
    const alert = oldestOverdueSeconds > ALERT_AFTER_SECONDS;
    if (alert)
      logHourly(
        "SWAP_INTENT_BACKLOG",
        { overdue, oldestOverdueHours: Math.floor(oldestOverdueSeconds / 3600) },
        "expired swap payments are not being closed; past about 7 days they block retirement for good",
      );
    return { overdue, oldestOverdueSeconds, alert };
  } catch (error) {
    // An error too: a very large backlog can make the query time out, and must not go quiet.
    // The name only: a database error's message can hold the query and its values.
    logHourly(
      "SWAP_INTENT_BACKLOG_CHECK_FAILED",
      { error: error instanceof Error ? error.name : "unknown" },
      "could not check for overdue swap intents",
    );
    return { unavailable: true as const };
  }
}
