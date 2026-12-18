import { describe, expect, it } from "vitest";
import {
  acceptedHashes,
  CHECK_USAGE,
  DEFAULT_RELEASE_DIR,
  parseCheckArgs,
} from "@/scripts/execution-artifact-check";
import {
  ADDITIONAL_MUTATION_V1_WASM_HASHES,
  EXECUTION_V1_WASM_HASHES,
  MUTATION_V1_WASM_HASHES,
} from "@/lib/stellar/execution-artifacts";

describe("check-execution-artifacts arguments", () => {
  it("defaults to every kind, mutation builds, the workspace release dir", () => {
    expect(parseCheckArgs([])).toEqual({
      executionOnly: false,
      kinds: ["DEPOSIT_TRIGGER", "PAYER", "SPLITTER"],
      dir: DEFAULT_RELEASE_DIR,
    });
  });
  it("filters one kind and reads a recipe build's directory", () => {
    expect(
      parseCheckArgs([
        "--kind=DEPOSIT_TRIGGER",
        "--dir=/build/wasm32v1-none/release",
        "--execution-only",
      ]),
    ).toEqual({
      executionOnly: true,
      kinds: ["DEPOSIT_TRIGGER"],
      dir: "/build/wasm32v1-none/release",
    });
  });
  it("refuses unknown kinds, repeats, empty values and stray arguments", () => {
    expect(() => parseCheckArgs(["--kind=SWAPPER"])).toThrow("Unknown kind SWAPPER");
    expect(() => parseCheckArgs(["--kind=__proto__"])).toThrow("Unknown kind");
    for (const args of [
      ["--kind=PAYER", "--kind=SPLITTER"],
      ["--dir=a", "--dir=b"],
      ["--execution-only", "--execution-only"],
      ["--dir="],
      ["--network=testnet"],
      ["PAYER"],
    ])
      expect(() => parseCheckArgs(args)).toThrow(CHECK_USAGE);
  });
});

describe("accepted hashes", () => {
  it("accepts the pin and every additional reviewed build for mutation", () => {
    expect(acceptedHashes("DEPOSIT_TRIGGER", false)).toEqual([
      MUTATION_V1_WASM_HASHES.DEPOSIT_TRIGGER,
      ...ADDITIONAL_MUTATION_V1_WASM_HASHES.DEPOSIT_TRIGGER,
    ]);
    expect(acceptedHashes("DEPOSIT_TRIGGER", false)).toContain(
      "9404daa608b8002cbe5c32413f92ec2efa71c44bf3d631190c672b5eaeec98cf",
    );
    expect(acceptedHashes("PAYER", false)).toEqual([MUTATION_V1_WASM_HASHES.PAYER]);
  });
  it("accepts only the execution-only pin with --execution-only", () => {
    for (const kind of ["DEPOSIT_TRIGGER", "PAYER", "SPLITTER"] as const)
      expect(acceptedHashes(kind, true)).toEqual([EXECUTION_V1_WASM_HASHES[kind]]);
  });
});
