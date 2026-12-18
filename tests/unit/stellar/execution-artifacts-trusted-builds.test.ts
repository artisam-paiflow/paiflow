/** The separate set of further reviewed builds (Sprint 2 D1, #1280): the D1
 * protected-swap trigger is trusted for execution and guarded mutation, the
 * original pins keep their exact behaviour, and nothing else is trusted. */
import { describe, expect, it } from "vitest";
import { decodeExecutionCapabilities } from "@/lib/stellar/execution-v1";
import {
  ADDITIONAL_MUTATION_V1_WASM_HASHES,
  assertExecutionArtifact,
  assertMutationArtifact,
  EXECUTION_V1_WASM_HASHES,
  executionArtifactMetadata,
  isAnyMutationArtifactHash,
  isMutationArtifact,
  MUTATION_V1_WASM_HASHES,
} from "@/lib/stellar/execution-artifacts";

const D1_TRIGGER = "9404daa608b8002cbe5c32413f92ec2efa71c44bf3d631190c672b5eaeec98cf";
const KINDS = ["DEPOSIT_TRIGGER", "PAYER", "SPLITTER"] as const;
const capabilities = (mutation: boolean) => ({
  policy_version: 1,
  execution_abi: 1,
  execution: true,
  mutation,
  immutable_policies: true,
  revision_binding: true,
});

describe("trusted builds", () => {
  it("keeps the original pins byte-identical", () => {
    expect(EXECUTION_V1_WASM_HASHES).toEqual({
      DEPOSIT_TRIGGER: "501864f26d6acfe1e2c6992caa585a5e7b1b40380b622ba3ba03df16b7a209a3",
      PAYER: "be042aff166c3295cba284600e8455409323491a4e0256524a575d342c5e103b",
      SPLITTER: "5b4303816afddb482e3a850ea9d461d6c5bce0e5ef9a92a5b4e5e9d5dc852f57",
    });
    expect(MUTATION_V1_WASM_HASHES).toEqual({
      DEPOSIT_TRIGGER: "2bd7fd8d6251092f49833513f50e3c04b9188f8da47a7cb73e5c84b521dc16ec",
      PAYER: "dcfc03ef0b4f608148313059c531e034ae43d3c2b6ae6149f9766e341c887318",
      SPLITTER: "589df78f21dfacceaefb59a2b66b019afb487090c3cd31beaf04d5f540768da9",
    });
  });

  it("adds exactly the D1 trigger build, and no build is listed twice", () => {
    expect(ADDITIONAL_MUTATION_V1_WASM_HASHES).toEqual({
      DEPOSIT_TRIGGER: [D1_TRIGGER],
      PAYER: [],
      SPLITTER: [],
    });
    const all = [
      ...Object.values(EXECUTION_V1_WASM_HASHES),
      ...Object.values(MUTATION_V1_WASM_HASHES),
      ...Object.values(ADDITIONAL_MUTATION_V1_WASM_HASHES).flat(),
    ];
    expect(new Set(all).size).toBe(all.length);
    for (const hash of all) expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("still accepts every old pin with its old capabilities", () => {
    for (const kind of KINDS) {
      expect(executionArtifactMetadata(kind, EXECUTION_V1_WASM_HASHES[kind])).toEqual({
        policyVersion: 1,
        wasmHash: EXECUTION_V1_WASM_HASHES[kind],
        executionAbi: 1,
        execution: true,
        mutation: false,
        immutablePolicies: true,
        revisionBinding: true,
      });
      expect(() => assertMutationArtifact(kind, EXECUTION_V1_WASM_HASHES[kind])).toThrow();
      expect(executionArtifactMetadata(kind, MUTATION_V1_WASM_HASHES[kind]).mutation).toBe(true);
      expect(() => assertMutationArtifact(kind, MUTATION_V1_WASM_HASHES[kind])).not.toThrow();
    }
  });

  it("accepts the D1 trigger as execution- and mutation-capable, in the same metadata shape", () => {
    expect(() => assertExecutionArtifact("DEPOSIT_TRIGGER", D1_TRIGGER)).not.toThrow();
    expect(() => assertMutationArtifact("DEPOSIT_TRIGGER", D1_TRIGGER)).not.toThrow();
    expect(isMutationArtifact("DEPOSIT_TRIGGER", D1_TRIGGER)).toBe(true);
    expect(executionArtifactMetadata("DEPOSIT_TRIGGER", D1_TRIGGER)).toEqual({
      policyVersion: 1,
      wasmHash: D1_TRIGGER,
      executionAbi: 1,
      execution: true,
      mutation: true,
      immutablePolicies: true,
      revisionBinding: true,
    });
    // The on-chain capability read must report mutation, as the build does.
    expect(decodeExecutionCapabilities(capabilities(true), D1_TRIGGER)).toMatchObject({
      mutation: true,
      wasmHash: D1_TRIGGER,
    });
    expect(() => decodeExecutionCapabilities(capabilities(false), D1_TRIGGER)).toThrow(
      "Mutation capability differs from the pinned reviewed artifact",
    );
  });

  it("refuses the D1 trigger bytes as any other kind, and unknown or malformed hashes", () => {
    for (const kind of ["PAYER", "SPLITTER", "SWAPPER", "constructor", "__proto__"]) {
      expect(isMutationArtifact(kind, D1_TRIGGER)).toBe(false);
      expect(() => assertExecutionArtifact(kind, D1_TRIGGER)).toThrow();
    }
    for (const hash of ["e".repeat(64), D1_TRIGGER.toUpperCase(), D1_TRIGGER.slice(1), ""]) {
      expect(() => assertExecutionArtifact("DEPOSIT_TRIGGER", hash)).toThrow(
        "The pinned DEPOSIT_TRIGGER artifact does not enforce execution v1 policies",
      );
      expect(() => assertMutationArtifact("DEPOSIT_TRIGGER", hash)).toThrow();
      expect(isAnyMutationArtifactHash(hash)).toBe(false);
      expect(() => decodeExecutionCapabilities(capabilities(true), hash)).toThrow();
    }
    expect(isAnyMutationArtifactHash(D1_TRIGGER)).toBe(true);
  });
});
