import { readFileSync } from "node:fs";
import { Keypair, Networks, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";

// Upload-only must never be able to reach the registry, the database or env
// files: if the module (or anything it imports) loads one of these, the import
// below fails.
vi.mock("@/lib/prisma", () => {
  throw new Error("upload-only must not import the database");
});
vi.mock("@/lib/stellar/template-db", () => {
  throw new Error("upload-only must not import the registry");
});
vi.mock("../../../scripts/env-file", () => {
  throw new Error("upload-only must not write env files");
});

const { parseUploadOnlyArgs, passphraseFor, rpcUrlFor, sha256Hex, uploadWasmOnly } =
  await import("../../../scripts/wasm-upload-only");

describe("parseUploadOnlyArgs", () => {
  it("takes an explicit network and the named .wasm files", () => {
    expect(
      parseUploadOnlyArgs(["--network=testnet", "a/deposit_trigger.wasm", "b/x.wasm"]),
    ).toEqual({
      network: "testnet",
      files: ["a/deposit_trigger.wasm", "b/x.wasm"],
      extendTtl: true,
      dryRun: false,
    });
    expect(
      parseUploadOnlyArgs(["--dry-run", "--no-extend-ttl", "--network=mainnet", "x.wasm"]),
    ).toMatchObject({ network: "mainnet", extendTtl: false, dryRun: true });
  });

  it("refuses to run without named files, a network, or with anything but .wasm", () => {
    expect(() => parseUploadOnlyArgs(["--network=testnet"])).toThrow("at least one .wasm");
    expect(() => parseUploadOnlyArgs(["x.wasm"])).toThrow("--network");
    expect(() => parseUploadOnlyArgs(["--network=devnet", "x.wasm"])).toThrow("--network");
    expect(() => parseUploadOnlyArgs(["--network=testnet", "contracts/target"])).toThrow(
      "not a .wasm file",
    );
    expect(() => parseUploadOnlyArgs(["--network=testnet", "--all", "x.wasm"])).toThrow(
      "unknown flag",
    );
    expect(() => parseUploadOnlyArgs(["--network=testnet", "a/x.wasm", "b/x.wasm"])).toThrow(
      "only once",
    );
  });
});

describe("network settings", () => {
  it("defaults to the public RPC and passphrase, and honours overrides", () => {
    expect(rpcUrlFor("testnet", {})).toBe("https://soroban-testnet.stellar.org");
    expect(passphraseFor("testnet", {})).toBe(Networks.TESTNET);
    expect(passphraseFor("mainnet", {})).toBe(Networks.PUBLIC);
    expect(rpcUrlFor("testnet", { STELLAR_SOROBAN_RPC_URL_TESTNET: "https://rpc.example" })).toBe(
      "https://rpc.example",
    );
  });
});

describe("uploadWasmOnly", () => {
  const wasm = Buffer.from("0061736d01000000", "hex");
  const hash = sha256Hex(wasm);

  function server(liveUntil: number | null) {
    return {
      getLedgerEntries: vi.fn(async (key: xdr.LedgerKey) => {
        expect(key.switch()).toBe(xdr.LedgerEntryType.contractCode());
        return { entries: liveUntil === null ? [] : [{ liveUntilLedgerSeq: liveUntil }] };
      }),
      getAccount: vi.fn(),
      simulateTransaction: vi.fn(),
      sendTransaction: vi.fn(),
    };
  }

  const base = {
    keypair: Keypair.random(),
    passphrase: Networks.TESTNET,
    readFile: () => wasm,
    log: () => {},
  };

  it("a dry run reports each hash and size and sends nothing", async () => {
    const s = server(null);
    const results = await uploadWasmOnly(
      { network: "testnet", files: ["x.wasm"], extendTtl: true, dryRun: true },
      { ...base, server: s as never },
    );
    expect(results).toEqual([
      { file: "x.wasm", wasmHash: hash, sizeBytes: wasm.length, upload: "dry-run", ttl: "skipped" },
    ]);
    expect(s.getAccount).not.toHaveBeenCalled();
    expect(s.sendTransaction).not.toHaveBeenCalled();
  });

  it("does not re-upload code that is already on the network", async () => {
    const s = server(7_000_000);
    const results = await uploadWasmOnly(
      { network: "testnet", files: ["x.wasm"], extendTtl: false, dryRun: false },
      { ...base, server: s as never },
    );
    expect(results[0]).toMatchObject({ upload: "already-on-network", ttl: "skipped" });
    expect(s.sendTransaction).not.toHaveBeenCalled();
  });
});

describe("module boundary", () => {
  it("imports nothing that writes the registry, database or env files", () => {
    const source = readFileSync("scripts/wasm-upload-only.ts", "utf8");
    const entry = readFileSync("scripts/upload-wasm-only.ts", "utf8");
    for (const text of [source, entry]) {
      expect(text).not.toMatch(/@\/lib\/prisma|template-db|env-file|writeFileSync|setWasmHash/);
    }
  });
});
