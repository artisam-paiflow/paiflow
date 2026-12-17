#!/usr/bin/env tsx
/**
 * Generates a sprint's `transactions.md`, the validation package's "tx hash
 * list for all settlements on Stellar Expert", from the committed snapshots
 * rather than by hand, so it can be rebuilt after the next
 * `pnpm instawards:metrics`. The page itself is rendered by
 * scripts/instawards-transactions-page.ts.
 *
 * Settlements are the swap transactions in the swapper-flow snapshots.
 *
 * Sprint 1 (the default, `docs/instawards/evidence/transactions.md`): the
 * archive list (`d1/14-swapper-flows.json`, frozen at the 16 September
 * cutover) and the newest `swapper-flows-live-*.json`. The two are printed as
 * separate tables and never summed (metrics.md, "Counting rules").
 *
 * Sprint 2 (`docs/instawards/sprint-2/evidence/transactions.md`): the newest
 * `swapper-flows-live-*.json` in that directory alone; there is no archive.
 *
 * A row whose transaction also appears in a deliverable's evidence pack is
 * marked with it.
 *
 * Usage:
 *   pnpm instawards:transactions                       # write the Sprint 1 page
 *   pnpm instawards:transactions --check               # exit 1 if the page is stale
 *   pnpm instawards:transactions --sprint=2            # write the Sprint 2 page
 *   pnpm instawards:transactions --sprint=2 --check
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { format, resolveConfig } from "prettier";
import { type SprintConfig, sprintConfig } from "./instawards-sprint";
import { type Flow, type FlowList, renderPage, txHashes } from "./instawards-transactions-page";

const SPRINT = sprintConfig(process.argv.slice(2));
const EVIDENCE = SPRINT.evidenceDir;
const OUT = path.join(EVIDENCE, "transactions.md");
const PACKS = ["d1", "d2", "d3", "d4"];

function readFlows(name: string): FlowList {
  const flows = JSON.parse(readFileSync(path.join(EVIDENCE, name), "utf8")) as Flow[];
  return { name, flows };
}

function newestLive(): string {
  const files = readdirSync(EVIDENCE)
    .filter((f) => /^swapper-flows-live-\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort();
  const last = files.at(-1);
  if (!last) throw new Error(`no swapper-flows-live-*.json in ${EVIDENCE}`);
  return last;
}

/** Transaction hash → the deliverables whose evidence records it. */
function packMentions(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const pack of PACKS) {
    let files: string[];
    try {
      files = readdirSync(path.join(EVIDENCE, pack));
    } catch {
      continue;
    }
    for (const f of files) {
      // The swapper-flow list is the table's source, and an OpenAPI document's
      // examples reuse real hashes without being a record of that run.
      if (!f.endsWith(".json") || /swapper-flows|openapi/.test(f)) continue;
      const json: unknown = JSON.parse(readFileSync(path.join(EVIDENCE, pack, f), "utf8"));
      for (const hash of txHashes(json)) {
        const packs = out.get(hash) ?? [];
        if (!packs.includes(pack)) packs.push(pack);
        out.set(hash, packs);
      }
    }
  }
  return out;
}

function render(sprint: SprintConfig): string {
  const live = readFlows(newestLive());
  const archive = sprint.archiveFlows ? readFlows(sprint.archiveFlows) : null;
  return renderPage({ sprint, archive, live, mentions: packMentions() });
}

async function main() {
  const flag = SPRINT.sprint === 1 ? "" : ` --sprint=${SPRINT.sprint}`;
  // Formatted as the pre-commit hook would, so --check compares like with like.
  const page = await format(render(SPRINT), { ...(await resolveConfig(OUT)), parser: "markdown" });
  if (process.argv.includes("--check")) {
    if (readFileSync(OUT, "utf8") !== page) {
      console.error(`${OUT} is stale; run pnpm instawards:transactions${flag}`);
      process.exit(1);
    }
  } else {
    writeFileSync(OUT, page);
    console.log(`wrote ${OUT}`);
  }
}

void main();
