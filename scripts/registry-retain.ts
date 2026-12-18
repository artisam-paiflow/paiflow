/**
 * Logic for `pnpm contracts:retain-registry` (scripts/retain-registry-rows.ts).
 * Script-only: never import from app code.
 *
 * One-time re-add (#1307) of the two builds Instawards Sprint 2 D1 replaced in
 * the testnet registry, the DEPOSIT_TRIGGER and SWAPPER builds before the
 * protected-swap switch, as RETAINED rows alongside the active ones (SOW D1:
 * "registered alongside the existing ones"). New deployments and new
 * publications keep using the active rows; a retained row lets flow-template
 * versions that pinned the build keep preparing, if their pinned ABI digest
 * equals the one registered here. Dry run by default; `--apply` writes through
 * `retainWasmHashes`, in one transaction. Runbook:
 * docs/protected-swap-rollout.md ("Keep the replaced builds registered").
 */
import { TemplateKind } from "@prisma/client";
import { contentHash } from "@/lib/flow-templates/content-hash";
import { assertLegacyArtifactRegistryHash } from "@/lib/stellar/conditional-artifact-config-schema";
import type { RetainedBuild, RetainResult } from "@/lib/stellar/template-db";
import { extractWasmAbi } from "@/lib/stellar/wasm-abi";
import { sha256Hex } from "./wasm-upload-only";

/** The only builds this tool retains (owner decision, 18 December 2026): the
 *  two D1 replaced on testnet. The older trigger 501864f2… is not re-added. */
export const RETAIN_TARGETS = [
  {
    flag: "trigger",
    kind: TemplateKind.DEPOSIT_TRIGGER,
    wasmHash: "2bd7fd8d6251092f49833513f50e3c04b9188f8da47a7cb73e5c84b521dc16ec",
  },
  {
    flag: "swapper",
    kind: TemplateKind.SWAPPER,
    wasmHash: "b26ca591192cf9c092447585f487a2b754e6285dfde7804df144f8116196fe46",
  },
] as const;

export type RetainTarget = { flag: string; kind: TemplateKind; wasmHash: string };

export type RetainArgs = {
  network: "testnet";
  apply: boolean;
  files: { flag: string; file: string }[];
};

const USAGE =
  "usage: pnpm contracts:retain-registry --network=testnet " +
  "--trigger=<old deposit trigger .wasm> --swapper=<old swapper .wasm> [--apply]";

export function parseRetainArgs(
  argv: string[],
  targets: readonly RetainTarget[] = RETAIN_TARGETS,
): RetainArgs {
  const values = new Map<string, string>();
  let apply = false;
  for (const arg of argv) {
    if (arg === "--apply") {
      if (apply) throw new Error("--apply given twice");
      apply = true;
      continue;
    }
    const match = /^--([a-z-]+)=(.+)$/.exec(arg);
    if (!match) throw new Error(`unexpected argument ${arg}; ${USAGE}`);
    const [, name, value] = match as unknown as [string, string, string];
    if (values.has(name)) throw new Error(`--${name} given twice`);
    values.set(name, value);
  }
  const known = new Set(["network", ...targets.map((target) => target.flag)]);
  for (const name of values.keys())
    if (!known.has(name)) throw new Error(`unknown flag --${name}; ${USAGE}`);
  // The retained builds are testnet uploads; no mainnet environment exists.
  if (values.get("network") !== "testnet")
    throw new Error(`--network=testnet is required (the retained builds are testnet's); ${USAGE}`);
  const files = targets.map((target) => {
    const file = values.get(target.flag);
    if (!file) throw new Error(`--${target.flag} is required; ${USAGE}`);
    return { flag: target.flag, file };
  });
  return { network: "testnet", apply, files };
}

/** A registry row of a retained kind, as the database holds it. */
export type RegistryRow = {
  kind: TemplateKind;
  wasmHash: string;
  /** TRUE on the active build, NULL on a retained one. */
  active: boolean | null;
  abiJson: unknown;
};

/** One node of a published flow-template version that pins a retained build. */
export type PinnedNode = {
  versionId: string;
  nodeId: string;
  templateKind: string;
  wasmHash: string;
  abiHash: string;
  retired: boolean;
  expired: boolean;
};

export type PlannedRetain = {
  kind: TemplateKind;
  file: string;
  wasmHash: string;
  sizeBytes: number;
  liveUntilLedger: number;
  specEntries: number;
  /** sha256 of the canonical ABI JSON: the `abiHash` a version pinning this
   *  build must hold for it to prepare again. */
  abiDigest: string;
  activeHash: string;
  status: "will-retain" | "already-retained";
  /** Published versions pinning this build, by whether their pinned ABI
   *  digest equals `abiDigest`. A mismatch keeps them failing closed. */
  pinnedVersions: {
    matching: PinnedNode[];
    differing: PinnedNode[];
  };
};

export type RetainPlan = {
  network: "testnet";
  rows: PlannedRetain[];
  /** Rows ready for `retainWasmHashes`; ABI kept out of the printed plan. */
  builds: RetainedBuild[];
};

type PlanDeps = {
  readFile: (path: string) => Buffer;
  /** Ledger until which the code entry lives, or null if it is not on the network. */
  codeLiveUntil: (wasmHash: string) => Promise<number | null>;
  /** The network's latest ledger: code whose TTL ended before it is archived. */
  latestLedger: () => Promise<number>;
  /** Every registry row (active and retained) of these kinds on the network. */
  registryRows: (network: string, kinds: TemplateKind[]) => Promise<RegistryRow[]>;
  /** Published flow-template version nodes on the network pinning these hashes. Read-only. */
  pinnedNodes: (network: string, wasmHashes: string[]) => Promise<PinnedNode[]>;
};

/** Checks everything that can be checked without writing, and refuses on any
 *  problem. Writes nothing. A pinned-digest mismatch is reported, not refused:
 *  the owner decides (runbook). */
export async function planRetain(
  args: RetainArgs,
  deps: PlanDeps,
  targets: readonly RetainTarget[] = RETAIN_TARGETS,
): Promise<RetainPlan> {
  const registry = await deps.registryRows(
    args.network,
    targets.map((target) => target.kind),
  );
  const pinned = await deps.pinnedNodes(
    args.network,
    targets.map((target) => target.wasmHash),
  );
  const latest = await deps.latestLedger();
  const rows: PlannedRetain[] = [];
  const builds: RetainedBuild[] = [];
  for (const target of targets) {
    const file = args.files.find((entry) => entry.flag === target.flag)?.file;
    if (!file) throw new Error(`--${target.flag} is required`);
    const wasm = deps.readFile(file);
    const wasmHash = sha256Hex(wasm);
    if (wasmHash !== target.wasmHash)
      throw new Error(
        `${target.kind}: ${file} hashes to ${wasmHash}, not the retained build ${target.wasmHash}`,
      );
    const abiJson = extractWasmAbi(wasm, wasmHash);
    assertLegacyArtifactRegistryHash(wasmHash, abiJson);
    const liveUntilLedger = await deps.codeLiveUntil(wasmHash);
    if (liveUntilLedger === null)
      throw new Error(`${target.kind}: ${wasmHash} is not on ${args.network}`);
    // RPC still returns code whose TTL has ended until it is evicted; such code
    // is archived, and a deploy pinning it would fail until it is restored.
    if (liveUntilLedger < latest)
      throw new Error(
        `${target.kind}: ${wasmHash} is archived on ${args.network} (TTL ended at ledger ` +
          `${liveUntilLedger}, now ${latest}); restore and extend it first`,
      );
    const ofKind = registry.filter((row) => row.kind === target.kind);
    const active = ofKind.find((row) => row.active === true);
    if (!active) throw new Error(`${target.kind}@${args.network}: no active build`);
    if (active.wasmHash === wasmHash)
      throw new Error(`${target.kind}@${args.network}: ${wasmHash} is the active build`);
    const abiDigest = contentHash(abiJson);
    const existing = ofKind.find((row) => row.wasmHash === wasmHash);
    if (existing && (existing.active !== null || contentHash(existing.abiJson) !== abiDigest))
      throw new Error(
        `${target.kind}@${args.network}: ${wasmHash} is registered with other metadata`,
      );
    const forBuild = pinned.filter(
      (node) => node.templateKind === target.kind && node.wasmHash === wasmHash,
    );
    rows.push({
      kind: target.kind,
      file,
      wasmHash,
      sizeBytes: wasm.length,
      liveUntilLedger,
      specEntries: abiJson.specEntriesXdr.length,
      abiDigest,
      activeHash: active.wasmHash,
      status: existing ? "already-retained" : "will-retain",
      pinnedVersions: {
        matching: forBuild.filter((node) => node.abiHash === abiDigest),
        differing: forBuild.filter((node) => node.abiHash !== abiDigest),
      },
    });
    builds.push({ kind: target.kind, wasmHash, abiJson });
  }
  const retained = rows.filter((row) => row.status === "already-retained").length;
  if (retained > 0 && retained < rows.length)
    throw new Error("Retained builds are partly registered; refusing to continue");
  return { network: args.network, rows, builds };
}

type Writer = (network: string, rows: RetainedBuild[]) => Promise<RetainResult>;

/** Plans, and writes only with `--apply`. A dry run never calls the writer. */
export async function runRetain(
  args: RetainArgs,
  deps: PlanDeps,
  write: Writer,
  targets: readonly RetainTarget[] = RETAIN_TARGETS,
): Promise<{ plan: RetainPlan; result: RetainResult | "dry-run" }> {
  const plan = await planRetain(args, deps, targets);
  if (!args.apply) return { plan, result: "dry-run" };
  return { plan, result: await write(plan.network, plan.builds) };
}

/** Narrows a stored `FlowTemplateVersion.artifacts` JSON to the nodes pinning
 *  one of `wasmHashes`. Malformed evidence yields no nodes (it never prepares). */
export function pinnedNodesOf(
  version: {
    id: string;
    artifacts: unknown;
    retiredAt: Date | null;
    expiresAt: Date | null;
    /** The template's own retirement also stops every version preparing. */
    templateRetiredAt: Date | null;
  },
  wasmHashes: readonly string[],
  now: Date,
): PinnedNode[] {
  const nodes =
    version.artifacts !== null &&
    typeof version.artifacts === "object" &&
    "nodes" in version.artifacts &&
    Array.isArray(version.artifacts.nodes)
      ? (version.artifacts.nodes as unknown[])
      : [];
  return nodes.flatMap((node) => {
    if (node === null || typeof node !== "object") return [];
    const record = node as Record<string, unknown>;
    const { nodeId, templateKind, wasmHash, abiHash } = record;
    if (
      typeof nodeId !== "string" ||
      typeof templateKind !== "string" ||
      typeof wasmHash !== "string" ||
      typeof abiHash !== "string" ||
      !wasmHashes.includes(wasmHash)
    )
      return [];
    return [
      {
        versionId: version.id,
        nodeId,
        templateKind,
        wasmHash,
        abiHash,
        retired: version.retiredAt !== null || version.templateRetiredAt !== null,
        expired: version.expiresAt !== null && version.expiresAt.getTime() <= now.getTime(),
      },
    ];
  });
}
