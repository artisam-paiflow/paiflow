/**
 * Per-sprint settings shared by the Instawards reporting scripts
 * (`instawards:metrics`, `instawards:transactions`).
 *
 * Every script takes `--sprint=1|2` and defaults to Sprint 1, so an invocation
 * without the flag reads and writes exactly what it did before Sprint 2 existed.
 * Pure: no file system, database or network access, so it can be unit tested.
 */
import path from "node:path";

export type SprintNumber = 1 | 2;

export type SprintConfig = {
  sprint: SprintNumber;
  /** First day of the counting window (UTC, YYYY-MM-DD); `--since` overrides it. */
  start: string;
  /** Where the sprint's evidence snapshots live, relative to the repository root. */
  evidenceDir: string;
  /** The sprint's Statement of Work, relative to the repository root. */
  sowPath: string;
  /** Sprint 1's frozen swapper-flow list from before the 16 September 2026 cutover,
   *  relative to `evidenceDir`. Only Sprint 1 has one; later sprints report the
   *  live database alone. */
  archiveFlows: string | null;
};

export const DEFAULT_SPRINT: SprintNumber = 1;

export const SPRINTS: Record<SprintNumber, SprintConfig> = {
  1: {
    sprint: 1,
    start: "2026-09-07",
    evidenceDir: "docs/instawards/evidence",
    sowPath: "docs/instawards-phase-1-sow.md",
    archiveFlows: "d1/14-swapper-flows.json",
  },
  2: {
    sprint: 2,
    // PROVISIONAL: the Sprint 2 start date is not confirmed yet. Update this
    // entry when it is; until then pass --since=YYYY-MM-DD to count from the
    // real start.
    start: "2026-12-17",
    evidenceDir: "docs/instawards/sprint-2/evidence",
    sowPath: "docs/instawards-sprint-2-sow.md",
    archiveFlows: null,
  },
};

/** The sprint selected by `--sprint=N` in `argv`, or Sprint 1 without the flag. */
export function parseSprint(argv: readonly string[]): SprintNumber {
  const hits = argv.filter((a) => a === "--sprint" || a.startsWith("--sprint="));
  if (hits.length === 0) return DEFAULT_SPRINT;
  if (hits.length > 1) throw new Error("--sprint given more than once");
  const value = hits[0]!.slice("--sprint=".length);
  if (value === "1" || value === "2") return Number(value) as SprintNumber;
  throw new Error(`Invalid --sprint: expected --sprint=1 or --sprint=2`);
}

export function sprintConfig(argv: readonly string[]): SprintConfig {
  return SPRINTS[parseSprint(argv)];
}

/** A repository-relative path as a link from a page in `evidenceDir`. */
export function linkFromEvidence(sprint: SprintConfig, target: string): string {
  return path.posix.relative(sprint.evidenceDir, target);
}

/** Where the metrics snapshot says the executed swapper flows are listed. */
export function swapperFlowsListing(sprint: SprintConfig): string {
  return sprint.archiveFlows ? `listed in ${sprint.archiveFlows}` : "listed by --flows";
}
