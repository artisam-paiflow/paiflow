/**
 * The `metrics` object of an `instawards:metrics` snapshot, per sprint, from
 * counts already taken. Each sprint's targets and SOW references live in
 * `METRICS` below, keyed by sprint, so one sprint's targets never leak into
 * another's snapshot. Pure: no database, so the shape can be unit tested.
 */
import { type SprintConfig, type SprintNumber, swapperFlowsListing } from "./instawards-sprint";

/** What `scripts/instawards-metrics.ts` counts in the window. */
export type MetricCounts = {
  /** Start of the counting window, YYYY-MM-DD. */
  since: string;
  deployments: number;
  distinctFlows: number;
  events: number;
  swapperFlows: number;
  swapTransactions: number;
  walletsDeploying: number;
  walletsConnected: number;
  sandboxSessions: number;
  usersTotal: number;
  deploymentsAllTime: number;
  eventsAllTime: number;
  /** Sprint 1: `--wasm-count`. */
  wasmUploaded: number;
  /** Sprint 2: swap transactions split by the path that submitted them. */
  swapRuns?: { apiSdk: number; app: number };
};

type Metric = {
  value: number | string | boolean;
  target?: string;
  met?: boolean;
  definition?: string;
  note?: string;
};

type MetricsBuilder = (c: MetricCounts, sprint: SprintConfig) => Record<string, Metric>;

/** Sprint 1: its SOW's §6.3 and §3.8 targets. Byte-for-byte the object the
 *  script wrote before it knew about sprints; a test pins it. */
const sprint1: MetricsBuilder = (c, sprint) => ({
  uniqueFlowsDeployed: {
    value: c.deployments,
    target: "≥ 5",
    met: c.deployments >= 5,
    definition: `COUNT(*) FROM Deployment WHERE status = 'CONFIRMED' AND createdAt >= ${c.since}`,
    note: `${c.distinctFlows} distinct Flow ids; a flow deployed twice counts twice, matching 'deployments' in the SOW wording`,
  },
  contractExecutionsEventsPublished: {
    value: c.events,
    target: "≥ 60",
    met: c.events >= 60,
    definition: "COUNT(*) FROM ContractEvent joined to deployments created in the window",
    note: "Rows the app decoded and published to the live feed. On-chain each swap transaction emits 12 contract events, so the raw on-chain count is higher; the app-recorded figure is the one reported.",
  },
  uniqueSwapperFlowsExecutedOnTestnet: {
    value: c.swapperFlows,
    target: "≥ 5",
    met: c.swapperFlows >= 5,
    definition: "COUNT(DISTINCT deploymentId) FROM ContractEvent WHERE payload.topics[0] = 'swap'",
    note: `Each is a confirmed deployment whose swapper emitted a swap event through the Soroswap router, across ${c.swapTransactions} swap transactions; ${swapperFlowsListing(sprint)}`,
  },
  distinctWalletsDeploying: {
    value: c.walletsDeploying,
    target: "≥ 6",
    met: c.walletsDeploying >= 6,
    definition: `COUNT(DISTINCT sourceAccount) FROM Deployment WHERE status = 'CONFIRMED' AND createdAt >= ${c.since}`,
    note: "SOW §3.8, not §6.3",
  },
  contractWasmUploaded: {
    value: c.wasmUploaded,
    target: "≥ 1",
    met: c.wasmUploaded >= 1,
    definition: `Swapper WASM ${sprint.contracts.swapperWasm} on testnet; ContractTemplate SWAPPER/TESTNET row points at it and every public-app swap flow instantiates it`,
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
  ...context(c),
});

/** Sprint 2: the targets of docs/instawards-sprint-2-sow.md that a database
 *  can show. Its other §6.3 metrics (the 0 and 100% safeguard targets, the SDK
 *  release) are proved by test results and the npm release in the deliverables'
 *  evidence, not counted here. */
const sprint2: MetricsBuilder = (c, sprint) => {
  if (!c.swapRuns) throw new Error("Sprint 2 metrics need the swap runs by path");
  const { triggerWasm, swapperWasm, triggerContract, swapperContract } = sprint.contracts;
  // The SOW asks for "contract IDs and wasm hashes": a hash alone proves an
  // upload, not a deployment, so all four must be recorded.
  const versionsRecorded = Boolean(
    triggerWasm && swapperWasm && triggerContract && swapperContract,
  );
  const runNote =
    "Counts every successful swap transaction in the window; the SOW counts runs with a payer-approved minimum and expiry, so check each hash against the D3 and D4 evidence.";
  return {
    swapRunsThroughApiSdk: {
      value: c.swapRuns.apiSdk,
      target: "≥ 5",
      met: c.swapRuns.apiSdk >= 5,
      definition:
        "COUNT(DISTINCT txHash) FROM ContractEvent WHERE payload.topics[0] = 'swap', joined to SignedTransaction WHERE kind = 'API_EXECUTE'",
      note: `SOW §6.3 and §3.8. ${runNote}`,
    },
    swapRunsThroughApp: {
      value: c.swapRuns.app,
      target: "≥ 2",
      met: c.swapRuns.app >= 2,
      definition:
        "COUNT(DISTINCT txHash) FROM ContractEvent WHERE payload.topics[0] = 'swap', joined to SignedTransaction WHERE kind = 'TRIGGER'",
      note: `SOW §3.8 and §5.1 week 3. ${runNote}`,
    },
    newTriggerAndSwapperVersionsDeployed: {
      value: versionsRecorded,
      target: "Yes (contract IDs and wasm hashes)",
      met: versionsRecorded,
      definition: versionsRecorded
        ? `Deposit trigger ${triggerContract} (WASM ${triggerWasm}) and swapper ${swapperContract} (WASM ${swapperWasm}) on testnet, as recorded in scripts/instawards-sprint.ts from the D1 evidence`
        : "Deposit trigger and swapper contract IDs and WASM hashes to be recorded after the D1 upload/deployment, in scripts/instawards-sprint.ts",
      note: "SOW §6.3; D1 in §6.1",
    },
    endToEndDemoWithRejectedCase: {
      value: false,
      target: "1 recording",
      met: false,
      definition:
        "SOW §6.3 and §5.1 week 4: a screen recording of the full flow, including an expired-quote rejection (D4 in §6.1); not visible to the database",
    },
    uniqueFlowsDeployed: {
      value: c.deployments,
      definition: `COUNT(*) FROM Deployment WHERE status = 'CONFIRMED' AND createdAt >= ${c.since}`,
      note: `${c.distinctFlows} distinct Flow ids; no Sprint 2 target`,
    },
    contractExecutionsEventsPublished: {
      value: c.events,
      definition: "COUNT(*) FROM ContractEvent joined to deployments created in the window",
      note: "No Sprint 2 target",
    },
    uniqueSwapperFlowsExecutedOnTestnet: {
      value: c.swapperFlows,
      definition:
        "COUNT(DISTINCT deploymentId) FROM ContractEvent WHERE payload.topics[0] = 'swap'",
      note: `Across ${c.swapTransactions} swap transactions; ${swapperFlowsListing(sprint)}; no Sprint 2 target`,
    },
    distinctWalletsDeploying: {
      value: c.walletsDeploying,
      definition: `COUNT(DISTINCT sourceAccount) FROM Deployment WHERE status = 'CONFIRMED' AND createdAt >= ${c.since}`,
      note: "No Sprint 2 target",
    },
    ...context(c),
  };
};

/** Untargeted figures every sprint reports. */
function context(c: MetricCounts): Record<string, Metric> {
  return {
    distinctWalletsConnected: {
      value: c.walletsConnected,
      definition: `COUNT(DISTINCT metadata.address) FROM AuditLog WHERE action = 'WALLET_CONNECT' AND createdAt >= ${c.since}`,
    },
    sandboxSessions: {
      value: c.sandboxSessions,
      definition: "COUNT(*) FROM User WHERE role = 'SANDBOX'",
    },
    usersTotal: { value: c.usersTotal },
    deploymentsAllTime: {
      value: c.deploymentsAllTime,
      definition: "COUNT(*) FROM Deployment WHERE status = 'CONFIRMED', no window",
    },
    contractEventsAllTime: {
      value: c.eventsAllTime,
      definition: "COUNT(*) FROM ContractEvent, no window",
    },
  };
}

export const METRICS: Record<SprintNumber, MetricsBuilder> = { 1: sprint1, 2: sprint2 };

/** A sprint-level note for the snapshot JSON, or undefined (Sprint 1 has none,
 *  so its snapshot keeps its shape). */
const NOTES: Record<SprintNumber, string | undefined> = {
  1: undefined,
  2: "SOW §6.3's remaining metrics (the 0 and 100% safeguard targets and the SDK release) are proved by unit, integration, UI and contract test results and the npm release in the D1–D4 evidence, not by these counts.",
};

export function snapshotNote(sprint: SprintConfig): string | undefined {
  return NOTES[sprint.sprint];
}

export function snapshotMetrics(sprint: SprintConfig, counts: MetricCounts) {
  return METRICS[sprint.sprint](counts, sprint);
}
