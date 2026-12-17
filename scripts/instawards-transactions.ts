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
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { format, resolveConfig } from "prettier";
import { sprintConfig } from "./instawards-sprint";
import { renderSprintPage } from "./instawards-transactions-page";

const SPRINT = sprintConfig(process.argv.slice(2));
const EVIDENCE = SPRINT.evidenceDir;
const OUT = path.join(EVIDENCE, "transactions.md");

async function main() {
  const flag = SPRINT.sprint === 1 ? "" : ` --sprint=${SPRINT.sprint}`;
  // Formatted as the pre-commit hook would, so --check compares like with like.
  const page = await format(renderSprintPage(SPRINT, EVIDENCE), {
    ...(await resolveConfig(OUT)),
    parser: "markdown",
  });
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
