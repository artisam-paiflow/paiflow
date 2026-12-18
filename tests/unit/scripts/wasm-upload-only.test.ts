import { readFileSync } from "node:fs";
import { Account, Keypair, Networks, SorobanDataBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { ExtendTtlTimeoutError } from "../../../scripts/wasm-ttl";

const mocks = vi.hoisted(() => ({ extend: vi.fn() }));
vi.mock("../../../scripts/wasm-ttl", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../scripts/wasm-ttl")>()),
  extendCodeToMax: mocks.extend,
}));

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
  const other = Buffer.from("0061736d0100000000", "hex");
  const hash = sha256Hex(wasm);
  const LATEST = 6_000_000;
  const kp = Keypair.random();

  /** Fake RPC: `live` answers the code-entry lookups in order (null = absent);
   *  simulate/send/get follow `outcome`. */
  function server(
    live: (number | null)[],
    outcome: { simulate?: "error"; send?: "ERROR"; get?: "FAILED" | "NOT_FOUND" } = {},
  ) {
    let reads = 0;
    return {
      getLedgerEntries: vi.fn(async (key: xdr.LedgerKey) => {
        expect(key.switch()).toBe(xdr.LedgerEntryType.contractCode());
        const value = live[Math.min(reads++, live.length - 1)] ?? null;
        return { entries: value === null ? [] : [{ liveUntilLedgerSeq: value }] };
      }),
      getLatestLedger: vi.fn(async () => ({ sequence: LATEST })),
      getAccount: vi.fn(async () => new Account(kp.publicKey(), "100")),
      simulateTransaction: vi.fn(async () =>
        outcome.simulate === "error"
          ? { id: "1", latestLedger: LATEST, events: [], _parsed: true, error: "boom" }
          : {
              id: "1",
              latestLedger: LATEST,
              events: [],
              _parsed: true,
              minResourceFee: "1000",
              transactionData: new SorobanDataBuilder().setResourceFee(1000),
              result: { auth: [], retval: xdr.ScVal.scvVoid() },
            },
      ),
      sendTransaction: vi.fn(async (tx: { hash(): Buffer }) =>
        outcome.send === "ERROR"
          ? { status: "ERROR", hash: tx.hash().toString("hex") }
          : { status: "PENDING", hash: tx.hash().toString("hex") },
      ),
      getTransaction: vi.fn(async () => ({
        status:
          outcome.get === "FAILED"
            ? rpc.Api.GetTransactionStatus.FAILED
            : outcome.get === "NOT_FOUND"
              ? rpc.Api.GetTransactionStatus.NOT_FOUND
              : rpc.Api.GetTransactionStatus.SUCCESS,
      })),
    };
  }

  const args = (over: Partial<{ files: string[]; extendTtl: boolean; dryRun: boolean }> = {}) => ({
    network: "testnet" as const,
    files: ["x.wasm"],
    extendTtl: false,
    dryRun: false,
    ...over,
  });
  const deps = (s: ReturnType<typeof server>) => ({
    server: s as never,
    keypair: kp,
    passphrase: Networks.TESTNET,
    readFile: (path: string) => (path === "y.wasm" ? other : wasm),
    log: () => {},
    sleep: async () => {},
  });

  it("a dry run reports each hash and size and sends nothing", async () => {
    const s = server([null]);
    const results = await uploadWasmOnly(args({ dryRun: true, extendTtl: true }), deps(s));
    expect(results).toEqual([
      { file: "x.wasm", wasmHash: hash, sizeBytes: wasm.length, upload: "dry-run", ttl: "skipped" },
    ]);
    expect(s.getAccount).not.toHaveBeenCalled();
    expect(s.sendTransaction).not.toHaveBeenCalled();
  });

  it("uploads code that is not on the network, as one uploadContractWasm", async () => {
    const s = server([null]);
    const [result] = await uploadWasmOnly(args(), deps(s));
    expect(result).toMatchObject({ upload: "uploaded", ttl: "skipped" });
    expect(s.sendTransaction).toHaveBeenCalledTimes(1);
    const sent = s.sendTransaction.mock.calls[0]![0] as unknown as {
      operations: { type: string; func?: xdr.HostFunction }[];
    };
    expect(sent.operations).toHaveLength(1);
    expect(sent.operations[0]!.type).toBe("invokeHostFunction");
    expect(sent.operations[0]!.func?.switch().name).toBe("hostFunctionTypeUploadContractWasm");
    expect(Buffer.from(sent.operations[0]!.func!.wasm())).toEqual(wasm);
  });

  it("does not re-upload code that is already on the network", async () => {
    const s = server([LATEST + 100]);
    const results = await uploadWasmOnly(args(), deps(s));
    expect(results[0]).toMatchObject({ upload: "already-on-network", ttl: "skipped" });
    expect(s.sendTransaction).not.toHaveBeenCalled();
  });

  it("refuses code whose TTL has ended (archived, not yet evicted), even in a dry run", async () => {
    for (const dryRun of [true, false]) {
      const s = server([LATEST - 1]);
      await expect(uploadWasmOnly(args({ dryRun }), deps(s))).rejects.toThrow("archived");
      expect(s.sendTransaction).not.toHaveBeenCalled();
    }
  });

  it("stops at a failed simulation, send, transaction or confirmation", async () => {
    await expect(
      uploadWasmOnly(args(), deps(server([null], { simulate: "error" }))),
    ).rejects.toThrow("simulate failed");
    await expect(uploadWasmOnly(args(), deps(server([null], { send: "ERROR" })))).rejects.toThrow(
      "send failed",
    );
    await expect(uploadWasmOnly(args(), deps(server([null], { get: "FAILED" })))).rejects.toThrow(
      "failed",
    );
    const pending = server([null], { get: "NOT_FOUND" });
    await expect(uploadWasmOnly(args(), deps(pending))).rejects.toThrow("not confirmed");
    expect(pending.getTransaction).toHaveBeenCalledTimes(20);
  });

  it("stops after an unconfirmed TTL extension, before the next upload", async () => {
    mocks.extend.mockRejectedValueOnce(new ExtendTtlTimeoutError("abc"));
    const s = server([null]);
    const results = await uploadWasmOnly(
      args({ files: ["x.wasm", "y.wasm"], extendTtl: true }),
      deps(s),
    );
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ upload: "uploaded", ttl: "failed" });
    expect(s.sendTransaction).toHaveBeenCalledTimes(1);
  });

  it("records any other failed TTL extension and carries on", async () => {
    mocks.extend.mockRejectedValueOnce(new Error("rpc hiccup"));
    mocks.extend.mockResolvedValueOnce({ status: "skipped", before: LATEST + 5 });
    const s = server([null]);
    const results = await uploadWasmOnly(
      args({ files: ["x.wasm", "y.wasm"], extendTtl: true }),
      deps(s),
    );
    expect(results.map((r) => r.ttl)).toEqual(["failed", "already-max"]);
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
