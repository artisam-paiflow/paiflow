/**
 * The page half of `scripts/instawards-transactions.ts`: turns swapper-flow
 * snapshots into the transaction-list page. `renderPage` takes snapshots
 * already read and touches no files, so the page's shape per sprint can be
 * unit tested; `renderSprintPage` reads a sprint's committed snapshots, so a
 * test can rebuild the committed page exactly as the script does.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { type SprintConfig, linkFromEvidence } from "./instawards-sprint";

export const EXPLORER = "https://stellar.expert/explorer/testnet";

export type Swap = {
  txHash: string;
  ledger: number;
  occurredAt: string;
  amountInStroops: string;
  amountOutStroops: string;
};
export type Flow = {
  n: number;
  deploymentId: string;
  confirmedAt: string;
  owner: string;
  signer: string;
  deployTxHash: string;
  swapper: string;
  swaps: Swap[];
};

/** A snapshot: its file name, relative to the sprint's evidence directory, and its flows. */
export type FlowList = { name: string; flows: Flow[] };

export type PageInput = {
  sprint: SprintConfig;
  /** Sprint 1's frozen pre-cutover list; must be null for a sprint without one. */
  archive: FlowList | null;
  live: FlowList;
  /** Transaction hash → the deliverables whose evidence records it. */
  mentions: Map<string, string[]>;
};

/** Values under any `…txHash` key, however deep. */
export function txHashes(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => txHashes(v, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (/txhash$/i.test(k) && typeof v === "string" && /^[0-9a-f]{64}$/.test(v)) out.add(v);
      else txHashes(v, out);
    }
  }
  return out;
}

const packLinks = (packs: string[] | undefined) =>
  (packs ?? []).map((p) => `[${p.toUpperCase()}](../deliverables/${p}.md)`).join(", ");

/** Stroops as an amount: whole units when exact, otherwise all 7 decimals. */
export function units(stroops: string): string {
  const v = BigInt(stroops);
  const whole = v / 10_000_000n;
  const frac = v % 10_000_000n;
  return frac === 0n ? `${whole}` : `${whole}.${frac.toString().padStart(7, "0")}`;
}

const short = (s: string, head = 8, tail = 4) => `${s.slice(0, head)}…${s.slice(-tail)}`;
const txLink = (h: string) => `[\`${h.slice(0, 8)}…\`](${EXPLORER}/tx/${h})`;
const contractLink = (c: string) => `[\`${short(c)}\`](${EXPLORER}/contract/${c})`;
const day = (iso: string) => iso.slice(0, 10);

function settlementsTable(flows: Flow[], mentions: Map<string, string[]>): string {
  const rows = flows.flatMap((f) => f.swaps.map((s) => ({ f, s })));
  rows.sort((a, b) => a.s.occurredAt.localeCompare(b.s.occurredAt));
  const lines = [
    "| #   | Date (UTC) | Deployment | Session | XLM in | USDC out | Transaction | Evidence |",
    "| --- | ---------- | ---------- | ------- | ------ | -------- | ----------- | -------- |",
  ];
  rows.forEach(({ f, s }, i) => {
    const packs = packLinks(mentions.get(s.txHash));
    lines.push(
      `| ${i + 1} | ${day(s.occurredAt)} | \`${f.deploymentId.slice(0, 8)}\` | ${f.owner} | ${units(s.amountInStroops)} | ${units(s.amountOutStroops)} | ${txLink(s.txHash)} | ${packs} |`,
    );
  });
  return lines.join("\n");
}

function deploymentsTable(flows: Flow[], mentions: Map<string, string[]>): string {
  const lines = [
    "| #   | Confirmed (UTC) | Deployment | Session | Signer | Swapper contract | Deploy transaction | Evidence |",
    "| --- | --------------- | ---------- | ------- | ------ | ---------------- | ------------------ | -------- |",
  ];
  [...flows]
    .sort((a, b) => a.confirmedAt.localeCompare(b.confirmedAt))
    .forEach((f, i) => {
      const packs = packLinks(mentions.get(f.deployTxHash));
      lines.push(
        `| ${i + 1} | ${day(f.confirmedAt)} | \`${f.deploymentId.slice(0, 8)}\` | ${f.owner} | \`${short(f.signer, 8, 4)}\` | ${contractLink(f.swapper)} | ${txLink(f.deployTxHash)} | ${packs} |`,
      );
    });
  return lines.join("\n");
}

/** Every swap in both lists is XLM → USDC; the snapshots do not record assets, so check. */
export function assertXlmToUsdc(flows: Flow[], label: string) {
  for (const f of flows) {
    for (const s of f.swaps) {
      // XLM trades near 0.1 USDC on the testnet pool; the reverse would be ~10x.
      if (BigInt(s.amountOutStroops) * 2n >= BigInt(s.amountInStroops)) {
        throw new Error(`${label}: ${s.txHash} does not look like XLM → USDC`);
      }
    }
  }
}

const swapCount = (fl: Flow[]) => fl.reduce((n, f) => n + f.swaps.length, 0);

/** Unformatted markdown; the caller runs it through prettier. */
export function renderPage(input: PageInput): string {
  const { sprint, archive, live, mentions } = input;
  if (sprint.archiveFlows === null && archive) {
    throw new Error(`Sprint ${sprint.sprint} has no archive list`);
  }
  if (sprint.archiveFlows !== null && !archive) {
    throw new Error(`Sprint ${sprint.sprint} needs its archive list`);
  }
  assertXlmToUsdc(live.flows, "live");
  if (!archive) return renderLiveOnly(sprint, live, mentions);

  assertXlmToUsdc(archive.flows, "archive");
  const archiveTx = new Set(archive.flows.flatMap((f) => f.swaps.map((s) => s.txHash)));
  const overlap = live.flows.flatMap((f) => f.swaps).filter((s) => archiveTx.has(s.txHash));
  if (overlap.length) {
    throw new Error(`a swap is in both lists: ${overlap.map((s) => s.txHash).join(", ")}`);
  }
  return renderWithArchive(sprint, archive, live, mentions);
}

/** Sprint 1: the archive frozen at the 16 September cutover and the live list,
 *  side by side and never summed. Byte-for-byte the page the script produced
 *  before it knew about sprints. */
function renderWithArchive(
  sprint: SprintConfig,
  archive: FlowList,
  live: FlowList,
  mentions: Map<string, string[]>,
): string {
  const liveName = live.name;
  return `# Transaction list

<!-- Generated by \`pnpm instawards:transactions\` from ${archive.name} and ${liveName}. Do not edit by hand. -->

Every swap settlement Paiflow's public application produced on Stellar testnet during the sprint,
and the transaction that deployed each flow, linked on [stellar.expert](${EXPLORER}). This is the
validation package's "tx hash list for all settlements on Stellar Expert" ([Statement of Work](${linkFromEvidence(sprint, sprint.sowPath)})
§6.1).

A settlement here is one swapper execution: a deposit that the flow swapped from XLM to USDC through
the Soroswap router and paid out, all in one transaction. Each transaction below carries the
router's \`swap\` event; ${routerHowTo(sprint)}

The public application's record sits in two databases, so the list does too
([metrics](../metrics.md#counting-rules) explains why). **The two are never added together.**

| Basis                                       | Flows executed | Settlements | Source                                                   |
| ------------------------------------------- | -------------- | ----------- | -------------------------------------------------------- |
| Archive: paiflow.xyz up to 16 September      | ${archive.flows.length}             | ${swapCount(archive.flows)}          | [\`${archive.name}\`](${archive.name})     |
| Live: the current database, since 15 September | ${live.flows.length}             | ${swapCount(live.flows)}          | [\`${liveName}\`](${liveName}) |

${SESSION_KEY}

## Settlements

### Archive (to 16 September)

${settlementsTable(archive.flows, mentions)}

### Live (since 15 September)

${settlementsTable(live.flows, mentions)}

${deploymentsIntro(sprint)}

### Archive

${deploymentsTable(archive.flows, mentions)}

### Live

${deploymentsTable(live.flows, mentions)}

## Rebuilding this page

\`pnpm instawards:transactions\` rewrites it from the snapshots named at the top, and
\`pnpm instawards:transactions --check\` fails when it is out of date. A new
\`swapper-flows-live-*.json\` from \`pnpm instawards:metrics\` is picked up automatically, being the
newest by date.
`;
}

/** A sprint without an archive: the live list alone, linking that sprint's SOW. */
function renderLiveOnly(
  sprint: SprintConfig,
  live: FlowList,
  mentions: Map<string, string[]>,
): string {
  const flag = `--sprint=${sprint.sprint}`;
  return `# Transaction list

<!-- Generated by \`pnpm instawards:transactions ${flag}\` from ${live.name}. Do not edit by hand. -->

Every swap settlement Paiflow's public application produced on Stellar testnet during Sprint ${sprint.sprint},
and the transaction that deployed each flow, linked on [stellar.expert](${EXPLORER}). This is the
validation package's "tx hash list for all settlements on Stellar Expert" for the
[Statement of Work](${linkFromEvidence(sprint, sprint.sowPath)}).

A settlement here is one swapper execution: a deposit that the flow swapped from XLM to USDC through
the Soroswap router and paid out, all in one transaction. Each transaction below carries the
router's \`swap\` event; ${routerHowTo(sprint)}

| Flows executed | Settlements | Source |
| -------------- | ----------- | ------ |
| ${live.flows.length} | ${swapCount(live.flows)} | [\`${live.name}\`](${live.name}) |

${SESSION_KEY}

## Settlements

${settlementsTable(live.flows, mentions)}

${deploymentsIntro(sprint)}

${deploymentsTable(live.flows, mentions)}

## Rebuilding this page

\`pnpm instawards:transactions ${flag}\` rewrites it from the snapshot named at the top, and
\`pnpm instawards:transactions ${flag} --check\` fails when it is out of date. A new
\`swapper-flows-live-*.json\` from \`pnpm instawards:metrics ${flag} --flows\` is picked up
automatically, being the newest by date.
`;
}

/** The sentence pointing at the sprint's own router verification steps. Sprint 2's
 *  evidence README has no such section yet, so its page links the README itself. */
function routerHowTo(sprint: SprintConfig): string {
  const readme = linkFromEvidence(sprint, `${sprint.evidenceDir}/README.md`);
  if (sprint.routerVerifyAnchor) {
    return `[How to verify the router](${readme}#${sprint.routerVerifyAnchor}) shows how to
check one.`;
  }
  return `the [Sprint ${sprint.sprint} evidence index](${readme}) records the contracts and
transactions, and has no router verification steps yet.`;
}

const SESSION_KEY = `"Session" is the kind of account that ran the flow: \`admin\` is the team, \`judge\` the QA account,
\`sandbox\` a no-account visitor, and \`user\` a registered account. "Evidence" marks a transaction
a deliverable's evidence pack also records, with the full request and response there.`;

/** Shown in place of an identity the sprint has not recorded yet. */
export const NOT_YET_RECORDED = "to be recorded after the D1 upload";

/** The deployments heading and the factory and binaries behind them, from the
 *  sprint's recorded contract identities; never another sprint's. */
function deploymentsIntro(sprint: SprintConfig): string {
  const { factory, swapperWasm, triggerWasm } = sprint.contracts;
  const factoryText = factory
    ? `[\`${short(factory)}\`](${EXPLORER}/contract/${factory})`
    : `(${NOT_YET_RECORDED})`;
  const wasm = (hash: string) =>
    `[WASM \`${short(hash, 8, 6)}\`](https://api.stellar.expert/explorer/testnet/wasm/${hash})`;
  const lines = [
    "## Deployments",
    "",
    `The \`deploy_pipeline\` call that created each flow above, through the application's own factory
${factoryText}.`,
  ];
  lines[2] += swapperWasm
    ? `\nEach deployed swapper runs the same uploaded binary,\n${wasm(swapperWasm)}.`
    : `\nThe swapper binary each flow runs is ${NOT_YET_RECORDED}.`;
  if (triggerWasm !== undefined) {
    lines[2] += triggerWasm
      ? `\nEach deposit trigger runs ${wasm(triggerWasm)}.`
      : `\nThe deposit trigger binary is ${NOT_YET_RECORDED}.`;
  }
  return lines.join("\n");
}

const PACKS = ["d1", "d2", "d3", "d4"];

function readFlows(evidenceDir: string, name: string): FlowList {
  const flows = JSON.parse(readFileSync(path.join(evidenceDir, name), "utf8")) as Flow[];
  return { name, flows };
}

function newestLive(evidenceDir: string): string {
  const files = readdirSync(evidenceDir)
    .filter((f) => /^swapper-flows-live-\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort();
  const last = files.at(-1);
  if (!last) throw new Error(`no swapper-flows-live-*.json in ${evidenceDir}`);
  return last;
}

/** Transaction hash → the deliverables whose evidence records it. */
export function packMentions(evidenceDir: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const pack of PACKS) {
    let files: string[];
    try {
      files = readdirSync(path.join(evidenceDir, pack));
    } catch {
      continue;
    }
    for (const f of files) {
      // The swapper-flow list is the table's source, and an OpenAPI document's
      // examples reuse real hashes without being a record of that run.
      if (!f.endsWith(".json") || /swapper-flows|openapi/.test(f)) continue;
      const json: unknown = JSON.parse(readFileSync(path.join(evidenceDir, pack, f), "utf8"));
      for (const hash of txHashes(json)) {
        const packs = out.get(hash) ?? [];
        if (!packs.includes(pack)) packs.push(pack);
        out.set(hash, packs);
      }
    }
  }
  return out;
}

/**
 * The sprint's page, unformatted, from the committed snapshots in
 * `evidenceDir`: the newest live list, the archive list if the sprint has one,
 * and the deliverables' evidence packs.
 */
export function renderSprintPage(sprint: SprintConfig, evidenceDir: string): string {
  const live = readFlows(evidenceDir, newestLive(evidenceDir));
  const archive = sprint.archiveFlows ? readFlows(evidenceDir, sprint.archiveFlows) : null;
  return renderPage({ sprint, archive, live, mentions: packMentions(evidenceDir) });
}
