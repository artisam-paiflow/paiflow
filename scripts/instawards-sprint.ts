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

/** A contract identity the sprint's evidence names, or null until it is recorded. */
export type Recorded = string | null;

/** The on-chain identities a sprint's reports name. Fill a null in only from the
 *  sprint's own evidence (for Sprint 2, the D1 upload); never carry one over from
 *  another sprint. */
export type SprintContracts = {
  /** The factory whose `deploy_pipeline` created the sprint's flows. */
  factory: Recorded;
  /** The swapper WASM hash every flow in the sprint instantiates. */
  swapperWasm: Recorded;
  /** The deposit trigger WASM hash. Absent for a sprint whose reports do not
   *  name it (Sprint 1); null while a sprint that ships one has not recorded it. */
  triggerWasm?: Recorded;
  /** The testnet contract IDs of the new deposit trigger and swapper versions
   *  the sprint's evidence names (SOW: "contract IDs and wasm hashes"). Absent
   *  for a sprint whose reports do not name them (Sprint 1); null until the
   *  sprint's deployment records them. A WASM hash alone proves an upload,
   *  not a deployment. */
  triggerContract?: Recorded;
  swapperContract?: Recorded;
};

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
  contracts: SprintContracts;
  /** Anchor of the router verification steps in the evidence README, or null
   *  when that README has no such section yet. */
  routerVerifyAnchor: string | null;
};

export const DEFAULT_SPRINT: SprintNumber = 1;

export const SPRINTS: Record<SprintNumber, SprintConfig> = {
  1: {
    sprint: 1,
    start: "2026-09-07",
    evidenceDir: "docs/instawards/evidence",
    sowPath: "docs/instawards-phase-1-sow.md",
    archiveFlows: "d1/14-swapper-flows.json",
    contracts: {
      factory: "CBFZTEZZN2M7PV3LHM5TSHO6K45RDKT4ICX2YUNWRX6RXWVIOJ3KZJNK",
      swapperWasm: "e9482ff07fcf4791aa3f8deebeda6159081a04f13e8ac63c28e91b7f80b23d1a",
    },
    routerVerifyAnchor: "how-to-verify-the-router",
  },
  2: {
    sprint: 2,
    // Sprint 2 runs 17 December 2026 – 9 January 2027: week 1 is Thursday 17 to
    // Saturday 19 December, then weeks run Monday to Saturday.
    start: "2026-12-17",
    evidenceDir: "docs/instawards/sprint-2/evidence",
    sowPath: "docs/instawards/sprint-2/sow.md",
    archiveFlows: null,
    contracts: {
      // SOW §4.1 (D1) and §5.1 week 1: the new trigger and swapper versions "are
      // deployed through the existing factory and template registry on Stellar
      // testnet". The factory is kind-agnostic, so this is the existing testnet factory.
      factory: "CBFZTEZZN2M7PV3LHM5TSHO6K45RDKT4ICX2YUNWRX6RXWVIOJ3KZJNK",
      // The D1 builds (uploaded 18 December 2026, #1282) and the trigger and swapper
      // of the protected swap flow deployed with them: evidence/d1/06-testnet-uploads.json
      // and evidence/d1/08-wallet-checks.json. Every Sprint 2 swap flow runs this
      // swapper: the registry switched at 2026-12-18 03:00:08 UTC, and the one factory
      // call between the sprint start and then deployed no swapper (checked on testnet
      // from the factory's transaction list, 18 December 2026).
      swapperWasm: "0d39bd89386a82702baf59eb44dd0c2cf72e518a5c16e94ef3e15ff1ff4be78e",
      triggerWasm: "9404daa608b8002cbe5c32413f92ec2efa71c44bf3d631190c672b5eaeec98cf",
      swapperContract: "CC6IJ3GNN7GP757K76KZROXMKU2ITVC3CEUTLTEQJQEF36TY7GF3JRCS",
      triggerContract: "CDR232DGLPHIGOH4MQNQZHKZZSYTGSIBAKXY627OLPBEEA56ENAS37W6",
    },
    routerVerifyAnchor: null,
  },
};

/** The sprint selected by `--sprint=N` in `argv`, or Sprint 1 without the flag. */
export function parseSprint(argv: readonly string[]): SprintNumber {
  const hits = argv.filter((a) => a === "--sprint" || a.startsWith("--sprint="));
  if (hits.length === 0) return DEFAULT_SPRINT;
  if (hits.length > 1) throw new Error("--sprint given more than once");
  const value = hits[0]!.slice("--sprint=".length);
  if (value === "1" || value === "2") return Number(value) as SprintNumber;
  throw new Error(`Invalid --sprint: expected --sprint=1 or --sprint=2, got "${value}"`);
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
