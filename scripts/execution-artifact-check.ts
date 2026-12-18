/** Pure helpers for scripts/check-execution-artifacts.ts (read-only build checks). */
import {
  ADDITIONAL_MUTATION_V1_WASM_HASHES,
  EXECUTION_V1_WASM_HASHES,
  MUTATION_V1_WASM_HASHES,
} from "../lib/stellar/execution-artifacts";

export const ARTIFACT_FILENAMES = {
  DEPOSIT_TRIGGER: "deposit_trigger",
  PAYER: "payer",
  SPLITTER: "paiflow_splitter",
} as const;
export type ArtifactKind = keyof typeof ARTIFACT_FILENAMES;
export const CHECK_USAGE =
  "Usage: check-execution-artifacts.ts [--execution-only] [--kind=KIND] [--dir=PATH]";
export const DEFAULT_RELEASE_DIR = "contracts/target/wasm32v1-none/release";

export function parseCheckArgs(args: readonly string[]): {
  executionOnly: boolean;
  kinds: ArtifactKind[];
  dir: string;
} {
  let executionOnly = false;
  let kind: ArtifactKind | null = null;
  let dir: string | null = null;
  for (const arg of args) {
    if (arg === "--execution-only" && !executionOnly) executionOnly = true;
    else if (arg.startsWith("--kind=") && kind === null) {
      const value = arg.slice("--kind=".length);
      if (!Object.hasOwn(ARTIFACT_FILENAMES, value))
        throw new Error(`Unknown kind ${value}. ${CHECK_USAGE}`);
      kind = value as ArtifactKind;
    } else if (arg.startsWith("--dir=") && dir === null && arg.length > "--dir=".length)
      dir = arg.slice("--dir=".length);
    else throw new Error(CHECK_USAGE);
  }
  return {
    executionOnly,
    kinds: kind ? [kind] : (Object.keys(ARTIFACT_FILENAMES) as ArtifactKind[]),
    dir: dir ?? DEFAULT_RELEASE_DIR,
  };
}

/** The reviewed hashes a local build of `kind` may have. */
export function acceptedHashes(kind: ArtifactKind, executionOnly: boolean): readonly string[] {
  return executionOnly
    ? [EXECUTION_V1_WASM_HASHES[kind]]
    : [MUTATION_V1_WASM_HASHES[kind], ...ADDITIONAL_MUTATION_V1_WASM_HASHES[kind]];
}
