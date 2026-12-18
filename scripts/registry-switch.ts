/**
 * Logic for `pnpm contracts:switch-registry` (scripts/switch-registry-rows.ts).
 * Script-only: never import from app code.
 *
 * Switches the DEPOSIT_TRIGGER and SWAPPER registry rows of one network to the
 * protected-swap builds (Instawards Sprint 2 D1), in one database transaction,
 * only if each row still holds the hash the operator expects. The new builds
 * must already be uploaded (`pnpm contracts:upload-only`). Dry run by default.
 * Runbook: docs/protected-swap-rollout.md.
 */
import { basename } from "node:path";
import { TemplateKind } from "@prisma/client";
import { xdr } from "@stellar/stellar-sdk";
import { assertLegacyArtifactRegistryHash } from "@/lib/stellar/conditional-artifact-config-schema";
import type { RegistrySwitchResult, RegistrySwitchRow } from "@/lib/stellar/template-db";
import { extractWasmAbi } from "@/lib/stellar/wasm-abi";
import { sha256Hex, type NetworkName } from "./wasm-upload-only";

/** Each switched row: its kind, the file name its crate builds, and a function
 *  only the new build exports, so the wrong file cannot be registered. */
export const SWITCH_TARGETS = [
  {
    flag: "trigger",
    kind: TemplateKind.DEPOSIT_TRIGGER,
    fileName: "deposit_trigger.wasm",
    requiredFunction: "execute_swap_v1",
  },
  {
    flag: "swapper",
    kind: TemplateKind.SWAPPER,
    fileName: "paiflow_swapper.wasm",
    requiredFunction: "execute_step_protected",
  },
] as const;

export type SwitchArgs = {
  network: NetworkName;
  apply: boolean;
  rows: { kind: TemplateKind; file: string; expectedCurrentHash: string }[];
};

const HASH_RE = /^[a-f0-9]{64}$/;
const USAGE =
  "usage: pnpm contracts:switch-registry --network=testnet|mainnet " +
  "--trigger=<deposit_trigger.wasm> --expect-trigger=<current 64-hex> " +
  "--swapper=<paiflow_swapper.wasm> --expect-swapper=<current 64-hex> [--apply]";

export function parseSwitchArgs(argv: string[]): SwitchArgs {
  const values = new Map<string, string>();
  let apply = false;
  for (const arg of argv) {
    if (arg === "--apply") {
      apply = true;
      continue;
    }
    const match = /^--([a-z-]+)=(.+)$/.exec(arg);
    if (!match) throw new Error(`unexpected argument ${arg}; ${USAGE}`);
    const [, name, value] = match as unknown as [string, string, string];
    if (values.has(name)) throw new Error(`--${name} given twice`);
    values.set(name, value);
  }
  const known = new Set([
    "network",
    ...SWITCH_TARGETS.flatMap((t) => [t.flag, `expect-${t.flag}`]),
  ]);
  for (const name of values.keys())
    if (!known.has(name)) throw new Error(`unknown flag --${name}; ${USAGE}`);
  const network = values.get("network");
  if (network !== "testnet" && network !== "mainnet")
    throw new Error(`--network=testnet or --network=mainnet is required; ${USAGE}`);
  const rows = SWITCH_TARGETS.map((target) => {
    const file = values.get(target.flag);
    const expectedCurrentHash = values.get(`expect-${target.flag}`)?.toLowerCase();
    if (!file || !expectedCurrentHash)
      throw new Error(`--${target.flag} and --expect-${target.flag} are both required; ${USAGE}`);
    if (!HASH_RE.test(expectedCurrentHash))
      throw new Error(`--expect-${target.flag} must be a 64-character hex hash`);
    return { kind: target.kind, file, expectedCurrentHash };
  });
  return { network, apply, rows };
}

export function specFunctionNames(abi: { specEntriesXdr: string[] }): string[] {
  return abi.specEntriesXdr.flatMap((encoded) => {
    const entry = xdr.ScSpecEntry.fromXDR(encoded, "base64");
    return entry.switch().name === "scSpecEntryFunctionV0"
      ? [entry.functionV0().name().toString()]
      : [];
  });
}

export type PlannedRow = {
  kind: TemplateKind;
  file: string;
  from: string | null;
  to: string;
  expectedCurrentHash: string;
  sizeBytes: number;
  liveUntilLedger: number;
  status: "will-switch" | "already-switched";
};

export type SwitchPlan = {
  network: NetworkName;
  rows: PlannedRow[];
  /** Rows ready for `switchWasmHashes`; ABI kept out of the printed plan. */
  changes: RegistrySwitchRow[];
};

type PlanDeps = {
  readFile: (path: string) => Buffer;
  /** Ledger until which the code entry lives, or null if it is not on the network. */
  codeLiveUntil: (wasmHash: string) => Promise<number | null>;
  /** The network's latest ledger: code whose TTL ended before it is archived. */
  latestLedger: () => Promise<number>;
  currentHashes: (network: string, kinds: TemplateKind[]) => Promise<Map<TemplateKind, string>>;
};

/** Checks everything that can be checked without writing, and refuses on any
 *  problem. Writes nothing. */
export async function planSwitch(args: SwitchArgs, deps: PlanDeps): Promise<SwitchPlan> {
  const current = await deps.currentHashes(
    args.network,
    args.rows.map((row) => row.kind),
  );
  const latest = await deps.latestLedger();
  const rows: PlannedRow[] = [];
  const changes: RegistrySwitchRow[] = [];
  for (const row of args.rows) {
    const target = SWITCH_TARGETS.find((t) => t.kind === row.kind);
    if (!target) throw new Error(`${row.kind} is not switched by this tool`);
    if (basename(row.file) !== target.fileName)
      throw new Error(`${row.kind}: expected a file named ${target.fileName}, got ${row.file}`);
    const wasm = deps.readFile(row.file);
    const wasmHash = sha256Hex(wasm);
    const abiJson = extractWasmAbi(wasm, wasmHash);
    assertLegacyArtifactRegistryHash(wasmHash, abiJson);
    if (!specFunctionNames(abiJson).includes(target.requiredFunction))
      throw new Error(
        `${row.kind}: ${row.file} does not export ${target.requiredFunction}; wrong build`,
      );
    if (wasmHash === row.expectedCurrentHash)
      throw new Error(`${row.kind}: the new build equals --expect-${target.flag}`);
    const liveUntilLedger = await deps.codeLiveUntil(wasmHash);
    if (liveUntilLedger === null)
      throw new Error(
        `${row.kind}: ${wasmHash} is not on ${args.network}; run pnpm contracts:upload-only first`,
      );
    // RPC still returns code whose TTL has ended until it is evicted; such code
    // is archived, and every deploy using it would fail until it is restored.
    if (liveUntilLedger < latest)
      throw new Error(
        `${row.kind}: ${wasmHash} is archived on ${args.network} (TTL ended at ledger ` +
          `${liveUntilLedger}, now ${latest}); restore and extend it first`,
      );
    const from = current.get(row.kind) ?? null;
    let status: PlannedRow["status"];
    if (from === wasmHash) status = "already-switched";
    else if (from === row.expectedCurrentHash) status = "will-switch";
    else
      throw new Error(
        `${row.kind}@${args.network}: registry holds ${from ?? "no row"}, ` +
          `expected ${row.expectedCurrentHash}`,
      );
    rows.push({
      kind: row.kind,
      file: row.file,
      from,
      to: wasmHash,
      expectedCurrentHash: row.expectedCurrentHash,
      sizeBytes: wasm.length,
      liveUntilLedger,
      status,
    });
    changes.push({
      kind: row.kind,
      wasmHash,
      abiJson,
      expectedCurrentHash: row.expectedCurrentHash,
    });
  }
  const switched = rows.filter((row) => row.status === "already-switched").length;
  if (switched > 0 && switched < rows.length)
    throw new Error("Registry rows are partly switched; refusing to continue");
  return { network: args.network, rows, changes };
}

type Writer = (network: string, rows: RegistrySwitchRow[]) => Promise<RegistrySwitchResult>;

/** Applies a plan with the transactional writer; returns what happened. */
export async function applySwitch(plan: SwitchPlan, write: Writer): Promise<RegistrySwitchResult> {
  return write(plan.network, plan.changes);
}

/** Plans, and writes only with `--apply`. A dry run never calls the writer. */
export async function runSwitch(
  args: SwitchArgs,
  deps: PlanDeps,
  write: Writer,
): Promise<{ plan: SwitchPlan; result: RegistrySwitchResult | "dry-run" }> {
  const plan = await planSwitch(args, deps);
  if (!args.apply) return { plan, result: "dry-run" };
  return { plan, result: await applySwitch(plan, write) };
}

/** Host, port and database name of a connection URL, never its credentials. */
export function describeDatabase(url: string | undefined): string {
  if (!url) return "(DATABASE_URL not set)";
  try {
    const parsed = new URL(url);
    return `${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}${parsed.pathname}`;
  } catch {
    return "(unparseable DATABASE_URL)";
  }
}
