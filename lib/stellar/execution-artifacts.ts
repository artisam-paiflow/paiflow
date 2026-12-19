import type { ArtifactCapabilities } from "@/lib/flows/field-policies";

/** Reviewed build outputs, not registry activation. Rebuild with Rust 1.95.0,
 * locked dependencies, release/wasm32v1-none; update only with ABI/security review.
 * A registry/env hash alone never grants policy enforcement capabilities. */
export const EXECUTION_V1_WASM_HASHES = {
  DEPOSIT_TRIGGER: "501864f26d6acfe1e2c6992caa585a5e7b1b40380b622ba3ba03df16b7a209a3",
  PAYER: "be042aff166c3295cba284600e8455409323491a4e0256524a575d342c5e103b",
  SPLITTER: "5b4303816afddb482e3a850ea9d461d6c5bce0e5ef9a92a5b4e5e9d5dc852f57",
} as const;
/** Distinct new artifacts. Retained execution-only snapshots remain supported. */
export const MUTATION_V1_WASM_HASHES = {
  DEPOSIT_TRIGGER: "2bd7fd8d6251092f49833513f50e3c04b9188f8da47a7cb73e5c84b521dc16ec",
  PAYER: "dcfc03ef0b4f608148313059c531e034ae43d3c2b6ae6149f9766e341c887318",
  SPLITTER: "589df78f21dfacceaefb59a2b66b019afb487090c3cd31beaf04d5f540768da9",
} as const;
/** Further reviewed builds, each trusted for guarded mutation v1 and so for
 * execution v1. Kept apart from the pins above, which fixtures and stored
 * snapshots read as one string per kind. Add a build only after its ABI review
 * and the hash-bound mutation acceptance pass against it. Never remove one a
 * deployment may use: readers must keep serving every deployed contract. */
export const ADDITIONAL_MUTATION_V1_WASM_HASHES: {
  readonly [K in keyof typeof MUTATION_V1_WASM_HASHES]: readonly string[];
} = {
  // Sprint 2 D1 protected swap trigger (#1278): adds execute_swap_v1, every
  // other entry point unchanged. Built from public b42574aa (private develop
  // d6e3d68b, the same contracts/ tree c9e4198c) with Rust 1.95.0 `stable`
  // and rust-src, locked, release/wasm32v1-none, conditional-v2 off; 41,765
  // bytes (recipe: docs/soroban-smart-contracts.md). Mutation
  // acceptance: docs/instawards/sprint-2/evidence/d1/04-mutation-acceptance.txt.
  DEPOSIT_TRIGGER: ["9404daa608b8002cbe5c32413f92ec2efa71c44bf3d631190c672b5eaeec98cf"],
  PAYER: [],
  SPLITTER: [],
};
type ArtifactKind = keyof typeof MUTATION_V1_WASM_HASHES;
function isArtifactKind(kind: string): kind is ArtifactKind {
  return Object.hasOwn(MUTATION_V1_WASM_HASHES, kind);
}
/** Whether `wasmHash` is a reviewed build of `kind` that enforces guarded mutation v1. */
export function isMutationArtifact(kind: string, wasmHash: string): boolean {
  return (
    isArtifactKind(kind) &&
    (MUTATION_V1_WASM_HASHES[kind] === wasmHash ||
      ADDITIONAL_MUTATION_V1_WASM_HASHES[kind].includes(wasmHash))
  );
}
/** Whether `wasmHash` is any kind's reviewed mutation-v1 build. */
export function isAnyMutationArtifactHash(wasmHash: string): boolean {
  return Object.keys(MUTATION_V1_WASM_HASHES).some((kind) => isMutationArtifact(kind, wasmHash));
}
export function assertMutationArtifact(kind: string, wasmHash: string): void {
  if (!isMutationArtifact(kind, wasmHash))
    throw new Error(`The pinned ${kind} artifact does not enforce guarded mutation v1`);
}
export function assertExecutionArtifact(kind: string, wasmHash: string): void {
  if (
    !isArtifactKind(kind) ||
    (EXECUTION_V1_WASM_HASHES[kind] !== wasmHash && !isMutationArtifact(kind, wasmHash))
  )
    throw new Error(`The pinned ${kind} artifact does not enforce execution v1 policies`);
}
export function executionArtifactMetadata(kind: string, wasmHash: string): ArtifactCapabilities {
  assertExecutionArtifact(kind, wasmHash);
  return {
    policyVersion: 1,
    wasmHash,
    executionAbi: 1,
    execution: true,
    mutation: isMutationArtifact(kind, wasmHash),
    immutablePolicies: true,
    revisionBinding: true,
  };
}
