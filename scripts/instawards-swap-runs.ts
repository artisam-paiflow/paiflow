/**
 * Sprint 2's swap runs split by the path that submitted them, for
 * `scripts/instawards-metrics.ts`. Kept apart from that script, which connects
 * and runs on import, so the SQL can be tested against a scratch database.
 */
import type { PrismaClient } from "@prisma/client";

export type SwapRuns = { apiSdk: number; app: number };

async function count(rows: Promise<{ n: bigint }[]>): Promise<number> {
  return Number((await rows)[0]?.n ?? 0n);
}

/** Distinct swap transactions on deployments created on or after `windowStart`,
 *  by the SignedTransaction kind that submitted them.
 *
 *  - API/SDK: `API_EXECUTE`, the `/api/v1` execute submission.
 *  - App: `TRIGGER` only, the payer's deposit through the app. `INVOKE` covers
 *    other wallet actions (subscription charges, schedule funding, …) that are
 *    not payer runs even when a downstream swapper emits a swap, and `DEPLOY`
 *    never carries a swap.
 *
 *  A swap with no SignedTransaction row (relayer or cron) counts as neither. */
export async function countSwapRuns(db: PrismaClient, windowStart: Date): Promise<SwapRuns> {
  const apiSdk = await count(db.$queryRaw`
    SELECT COUNT(DISTINCT e."txHash")::bigint AS n FROM "ContractEvent" e
    JOIN "Deployment" d ON d."id" = e."deploymentId"
    JOIN "SignedTransaction" s ON s."txHash" = e."txHash"
    WHERE d."createdAt" >= ${windowStart} AND e."payload" -> 'topics' ->> 0 = 'swap'
      AND s."kind" = 'API_EXECUTE'`);
  const app = await count(db.$queryRaw`
    SELECT COUNT(DISTINCT e."txHash")::bigint AS n FROM "ContractEvent" e
    JOIN "Deployment" d ON d."id" = e."deploymentId"
    JOIN "SignedTransaction" s ON s."txHash" = e."txHash"
    WHERE d."createdAt" >= ${windowStart} AND e."payload" -> 'topics' ->> 0 = 'swap'
      AND s."kind" = 'TRIGGER'`);
  return { apiSdk, app };
}
