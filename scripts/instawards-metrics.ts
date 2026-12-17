#!/usr/bin/env tsx
/**
 * Snapshots the Instawards success metrics (SOW §6.3 and §3.8) from the
 * application's own database, read-only, with the same definitions every time.
 *
 * WHICH DATABASE: on 16 September 2026 the beta moved onto the staging service,
 * which was repointed at a new Postgres holding a copy of the beta's data. The
 * database every committed snapshot was taken against is now the separate
 * `postgres-staging-archive` service — NOT `Postgres`, which since that date is
 * the live beta database and yields different figures. Name the service
 * explicitly; the old command said `-s Postgres` and would now silently read the
 * wrong system while --source still claimed otherwise.
 *
 * The archive has no public endpoint by design (it holds KYC data, bank details
 * and password hashes). Create one for the run and delete it straight after:
 *
 *   railway tcp-proxy create --project <id> -e staging -s postgres-staging-archive --port 5432
 *
 *   railway run -p <project> -s postgres-staging-archive -e staging -- \
 *     bash -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" pnpm -s tsx scripts/instawards-metrics.ts \
 *       --source="Read-only SQL against the archived paiflow.xyz application database (Railway project paiflow, environment staging, service postgres-staging-archive)."' \
 *     > docs/instawards/evidence/metrics-$(date +%F).json
 *
 *   railway tcp-proxy delete --project <id> -e staging -s postgres-staging-archive -y <proxy-id>
 *
 * SPRINT 2 reads the live database (service `Postgres`; see
 * docs/instawards/metrics.md for building its DATABASE_URL through a temporary
 * proxy) and writes into the Sprint 2 evidence directory:
 *
 *   … pnpm -s tsx scripts/instawards-metrics.ts --sprint=2 --source="…" \
 *     > docs/instawards/sprint-2/evidence/metrics-live-$(date +%F).json
 *   … pnpm -s tsx scripts/instawards-metrics.ts --sprint=2 --flows \
 *     > docs/instawards/sprint-2/evidence/swapper-flows-live-$(date +%F).json
 *
 * Options:
 *   --sprint=1|2         which sprint's settings to use (default 1); see
 *                        scripts/instawards-sprint.ts. Sprint 2's start date
 *                        there is provisional until confirmed.
 *   --since=2026-09-07   start of the counting window (default: the sprint's start)
 *   --wasm-count=1       contract WASM binaries uploaded to testnet for the sprint
 *   --flows              emit the executed swapper-flow list instead of the metrics
 *                        (Sprint 1's d1/14-swapper-flows.json, or a
 *                        swapper-flows-live-*.json that instawards:transactions reads)
 *   --source="…"         how the snapshot names the database it read. Defaults to
 *                        naming DATABASE_URL rather than asserting which system
 *                        that is; pass the descriptive label when running against
 *                        the archive, as the command above does. Since two
 *                        databases now exist, a snapshot that does not say which
 *                        one it read is not evidence of anything.
 */
import { config as dotenvConfig } from "dotenv";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { sprintConfig, swapperFlowsListing } from "./instawards-sprint";

// Neither call overrides, so dotenv's first-write-wins gives shell > .env.local
// > .env. That ordering is the point of this script: `railway run` exports the
// public app's DATABASE_URL, and .env.local would otherwise replace it with the
// local development database and report figures for the wrong system.
dotenvConfig({ path: resolve(".env.local") });
dotenvConfig({ path: resolve(".env") });

const SPRINT = sprintConfig(process.argv.slice(2));

/** Owners reported by name in the evidence file. These are the project's own
 *  operational accounts, and naming them tells a reviewer which runs were the
 *  builder's and which were the QA pass. Every other owner is reported as
 *  "user": the flow list is committed and published on the public mirror. */
const NAMED_OWNERS = ["admin", "judge"];

const DEFAULT_SOURCE = "Read-only SQL against the application database selected by DATABASE_URL.";

function arg(name: string, fallback: string): string {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

function hasFlag(flag: string): boolean {
  return process.argv.slice(2).includes(flag);
}

const db = new PrismaClient();

type FlowRow = {
  deploymentId: string;
  confirmedAt: Date | null;
  owner: string;
  signer: string | null;
  deployTxHash: string | null;
  swapper: string | null;
  txHash: string;
  ledger: number;
  occurredAt: Date;
  amountIn: string | null;
  amountOut: string | null;
};

/** The executed swapper flows, newest swap last, in the shape of the evidence
 *  file. Amounts stay strings: a stroop is beyond a float's precision.
 *
 *  The swap event's topics carry the asset-in and asset-out contracts, not the
 *  swapper, so the swapper address is resolved from the deployment's
 *  pipelineSnapshot — the durable nodeId -> contractAddress map.
 *
 *  Sandbox owners are reported as "sandbox": the per-visitor usernames are
 *  disposable identifiers and naming them adds nothing a reviewer can check. */
async function collectSwapperFlows(windowStart: Date) {
  const rows = await db.$queryRaw<FlowRow[]>`
    SELECT d."id"::text        AS "deploymentId",
           d."confirmedAt"     AS "confirmedAt",
           CASE
             WHEN u."role" = 'SANDBOX' THEN 'sandbox'
             WHEN u."username" = ANY (${NAMED_OWNERS}) THEN u."username"
             ELSE 'user'
           END AS "owner",
           d."sourceAccount"   AS "signer",
           d."deployTxHash"    AS "deployTxHash",
           (SELECT n ->> 'contractAddress' FROM jsonb_array_elements(d."pipelineSnapshot"::jsonb) AS n
             WHERE n ->> 'templateKind' = 'SWAPPER' LIMIT 1) AS "swapper",
           e."txHash"          AS "txHash",
           e."ledger"          AS "ledger",
           e."occurredAt"      AS "occurredAt",
           e."payload" -> 'value' ->> 0 AS "amountIn",
           e."payload" -> 'value' ->> 1 AS "amountOut"
    FROM "ContractEvent" e
    JOIN "Deployment" d ON d."id" = e."deploymentId"
    JOIN "User" u ON u."id" = d."ownerId"
    WHERE d."createdAt" >= ${windowStart} AND e."payload" -> 'topics' ->> 0 = 'swap'
    ORDER BY d."confirmedAt" ASC, e."ledger" ASC`;

  const byDeployment = new Map<string, ReturnType<typeof shell>>();

  function shell(r: FlowRow) {
    return {
      n: 0,
      deploymentId: r.deploymentId,
      confirmedAt: r.confirmedAt?.toISOString() ?? null,
      owner: r.owner,
      signer: r.signer,
      deployTxHash: r.deployTxHash,
      swapper: r.swapper,
      swaps: [] as {
        txHash: string;
        ledger: number;
        occurredAt: string;
        amountInStroops: string | null;
        amountOutStroops: string | null;
      }[],
    };
  }

  for (const r of rows) {
    const existing = byDeployment.get(r.deploymentId) ?? shell(r);
    existing.swaps.push({
      txHash: r.txHash,
      ledger: r.ledger,
      occurredAt: r.occurredAt.toISOString().replace(/\.\d{3}Z$/, "Z"),
      amountInStroops: r.amountIn,
      amountOutStroops: r.amountOut,
    });
    byDeployment.set(r.deploymentId, existing);
  }

  return [...byDeployment.values()].map((f, i) => ({ ...f, n: i + 1 }));
}

async function count(rows: Promise<{ n: bigint }[]>): Promise<number> {
  return Number((await rows)[0]?.n ?? 0n);
}

async function main() {
  const since = arg("since", SPRINT.start);
  // The snapshot is committed as evidence, so it must not claim a provenance the
  // run cannot support: DATABASE_URL decides which database is read, and only the
  // operator knows what that is. The default says exactly that.
  const source = arg("source", DEFAULT_SOURCE);
  const wasmUploaded = Number(arg("wasm-count", "1"));
  if (!Number.isSafeInteger(wasmUploaded) || wasmUploaded < 0) {
    throw new Error(`Invalid --wasm-count: expected a non-negative integer`);
  }
  const windowStart = new Date(`${since}T00:00:00Z`);

  if (Number.isNaN(windowStart.getTime())) throw new Error(`Invalid --since=${since}`);

  if (hasFlag("--flows")) {
    console.log(JSON.stringify(await collectSwapperFlows(windowStart), null, 2));
    return;
  }

  const deployments = await count(db.$queryRaw`
    SELECT COUNT(*)::bigint AS n FROM "Deployment"
    WHERE "status" = 'CONFIRMED' AND "createdAt" >= ${windowStart}`);

  const distinctFlows = await count(db.$queryRaw`
    SELECT COUNT(DISTINCT "flowId")::bigint AS n FROM "Deployment"
    WHERE "status" = 'CONFIRMED' AND "createdAt" >= ${windowStart}`);

  const events = await count(db.$queryRaw`
    SELECT COUNT(*)::bigint AS n FROM "ContractEvent" e
    JOIN "Deployment" d ON d."id" = e."deploymentId"
    WHERE d."createdAt" >= ${windowStart}`);

  // A swap is a PAYOUT row the swapper emitted; the contract's first event
  // topic is the literal "swap". There is no SWAP member of EventKind.
  const swapperFlows = await count(db.$queryRaw`
    SELECT COUNT(DISTINCT e."deploymentId")::bigint AS n FROM "ContractEvent" e
    JOIN "Deployment" d ON d."id" = e."deploymentId"
    WHERE d."createdAt" >= ${windowStart} AND e."payload" -> 'topics' ->> 0 = 'swap'`);

  const swapTransactions = await count(db.$queryRaw`
    SELECT COUNT(DISTINCT e."txHash")::bigint AS n FROM "ContractEvent" e
    JOIN "Deployment" d ON d."id" = e."deploymentId"
    WHERE d."createdAt" >= ${windowStart} AND e."payload" -> 'topics' ->> 0 = 'swap'`);

  const walletsDeploying = await count(db.$queryRaw`
    SELECT COUNT(DISTINCT "sourceAccount")::bigint AS n FROM "Deployment"
    WHERE "status" = 'CONFIRMED' AND "createdAt" >= ${windowStart} AND "sourceAccount" IS NOT NULL`);

  const walletsConnected = await count(db.$queryRaw`
    SELECT COUNT(DISTINCT "metadata" ->> 'address')::bigint AS n FROM "AuditLog"
    WHERE "action" = 'WALLET_CONNECT' AND "createdAt" >= ${windowStart}`);

  const sandboxSessions = await count(db.$queryRaw`
    SELECT COUNT(*)::bigint AS n FROM "User" WHERE "role" = 'SANDBOX'`);

  const usersTotal = await count(db.$queryRaw`SELECT COUNT(*)::bigint AS n FROM "User"`);
  const deploymentsAllTime = await count(db.$queryRaw`
    SELECT COUNT(*)::bigint AS n FROM "Deployment" WHERE "status" = 'CONFIRMED'`);
  const eventsAllTime = await count(db.$queryRaw`
    SELECT COUNT(*)::bigint AS n FROM "ContractEvent"`);

  const snapshot = {
    snapshotAt: new Date().toISOString(),
    source: `${source} Window: rows created on or after ${windowStart.toISOString()}, Stellar testnet. Generated by scripts/instawards-metrics.ts.`,
    metrics: {
      uniqueFlowsDeployed: {
        value: deployments,
        target: "≥ 5",
        met: deployments >= 5,
        definition: `COUNT(*) FROM Deployment WHERE status = 'CONFIRMED' AND createdAt >= ${since}`,
        note: `${distinctFlows} distinct Flow ids; a flow deployed twice counts twice, matching 'deployments' in the SOW wording`,
      },
      contractExecutionsEventsPublished: {
        value: events,
        target: "≥ 60",
        met: events >= 60,
        definition: "COUNT(*) FROM ContractEvent joined to deployments created in the window",
        note: "Rows the app decoded and published to the live feed. On-chain each swap transaction emits 12 contract events, so the raw on-chain count is higher; the app-recorded figure is the one reported.",
      },
      uniqueSwapperFlowsExecutedOnTestnet: {
        value: swapperFlows,
        target: "≥ 5",
        met: swapperFlows >= 5,
        definition:
          "COUNT(DISTINCT deploymentId) FROM ContractEvent WHERE payload.topics[0] = 'swap'",
        note: `Each is a confirmed deployment whose swapper emitted a swap event through the Soroswap router, across ${swapTransactions} swap transactions; ${swapperFlowsListing(SPRINT)}`,
      },
      distinctWalletsDeploying: {
        value: walletsDeploying,
        target: "≥ 6",
        met: walletsDeploying >= 6,
        definition: `COUNT(DISTINCT sourceAccount) FROM Deployment WHERE status = 'CONFIRMED' AND createdAt >= ${since}`,
        note: "SOW §3.8, not §6.3",
      },
      contractWasmUploaded: {
        value: wasmUploaded,
        target: "≥ 1",
        met: wasmUploaded >= 1,
        definition:
          "Swapper WASM e9482ff07fcf4791aa3f8deebeda6159081a04f13e8ac63c28e91b7f80b23d1a on testnet; ContractTemplate SWAPPER/TESTNET row points at it and every public-app swap flow instantiates it",
      },
      publicTestnetUrlLive: {
        value: "https://paiflow.xyz",
        target: "Yes",
        met: true,
        definition: "Public app on Stellar testnet, reachable with no account via the sandbox",
      },
      demoVideoPublished: {
        value: false,
        target: "Yes",
        met: false,
        definition: "SOW §5.1 week 4 deliverable; the D1 screen recording is not the demo video",
      },
      distinctWalletsConnected: {
        value: walletsConnected,
        definition: `COUNT(DISTINCT metadata.address) FROM AuditLog WHERE action = 'WALLET_CONNECT' AND createdAt >= ${since}`,
      },
      sandboxSessions: {
        value: sandboxSessions,
        definition: "COUNT(*) FROM User WHERE role = 'SANDBOX'",
      },
      usersTotal: { value: usersTotal },
      deploymentsAllTime: {
        value: deploymentsAllTime,
        definition: "COUNT(*) FROM Deployment WHERE status = 'CONFIRMED', no window",
      },
      contractEventsAllTime: {
        value: eventsAllTime,
        definition: "COUNT(*) FROM ContractEvent, no window",
      },
    },
  };

  console.log(JSON.stringify(snapshot, null, 2));
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
