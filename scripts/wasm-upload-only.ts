/**
 * Upload-only logic for `pnpm contracts:upload-only` (scripts/upload-wasm-only.ts).
 * Script-only: never import from app code.
 *
 * Uploads exactly the `.wasm` files named on the command line and extends each
 * code entry to the network's maximum TTL. Unlike `pnpm contracts:upload`, it
 * never writes the contract registry, `.env.local` or any other file, and it
 * never picks files by itself: the registry is switched separately and
 * atomically by `pnpm contracts:switch-registry` (see
 * docs/protected-swap-rollout.md). This module deliberately imports nothing
 * that can reach the database.
 */
import { createHash } from "node:crypto";
import { basename } from "node:path";
import {
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  rpc,
} from "@stellar/stellar-sdk";
import { ExtendTtlTimeoutError, codeKey, extendCodeToMax, liveUntil } from "./wasm-ttl";

export type NetworkName = "testnet" | "mainnet";

export type UploadOnlyArgs = {
  network: NetworkName;
  files: string[];
  extendTtl: boolean;
  dryRun: boolean;
};

const USAGE =
  "usage: pnpm contracts:upload-only --network=testnet|mainnet [--dry-run] [--no-extend-ttl] <file.wasm>...";

/** Parses the command line. The network must be named explicitly and at least
 *  one file given; every positional argument must be a `.wasm` path. */
export function parseUploadOnlyArgs(argv: string[]): UploadOnlyArgs {
  let network: string | undefined;
  let extendTtl = true;
  let dryRun = false;
  const files: string[] = [];
  for (const arg of argv) {
    if (arg.startsWith("--network=")) network = arg.slice("--network=".length);
    else if (arg === "--no-extend-ttl") extendTtl = false;
    else if (arg === "--dry-run") dryRun = true;
    else if (arg.startsWith("--")) throw new Error(`unknown flag ${arg}; ${USAGE}`);
    else files.push(arg);
  }
  if (network !== "testnet" && network !== "mainnet")
    throw new Error(`--network=testnet or --network=mainnet is required; ${USAGE}`);
  if (files.length === 0) throw new Error(`name at least one .wasm file; ${USAGE}`);
  for (const file of files)
    if (!file.endsWith(".wasm")) throw new Error(`${file} is not a .wasm file; ${USAGE}`);
  if (new Set(files.map((file) => basename(file))).size !== files.length)
    throw new Error("each file may be named only once");
  return { network, files, extendTtl, dryRun };
}

export function rpcUrlFor(
  network: NetworkName,
  environment: Record<string, string | undefined> = process.env,
): string {
  if (network === "mainnet")
    return environment.STELLAR_SOROBAN_RPC_URL_MAINNET ?? "https://mainnet.sorobanrpc.com";
  return environment.STELLAR_SOROBAN_RPC_URL_TESTNET ?? "https://soroban-testnet.stellar.org";
}

export function passphraseFor(
  network: NetworkName,
  environment: Record<string, string | undefined> = process.env,
): string {
  if (network === "mainnet")
    return environment.STELLAR_NETWORK_PASSPHRASE_MAINNET ?? Networks.PUBLIC;
  return environment.STELLAR_NETWORK_PASSPHRASE_TESTNET ?? Networks.TESTNET;
}

export function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export type UploadOnlyResult = {
  file: string;
  wasmHash: string;
  sizeBytes: number;
  upload: "uploaded" | "already-on-network" | "archived" | "dry-run";
  uploadTx?: string;
  ttl: "extended" | "already-max" | "skipped" | "failed";
  liveUntilLedger?: number;
  ttlTx?: string;
  error?: string;
};

type Deps = {
  server: rpc.Server;
  keypair: Keypair;
  passphrase: string;
  readFile: (path: string) => Buffer;
  log: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
};

async function submitUpload(deps: Deps, wasm: Buffer): Promise<string> {
  const { server, keypair, passphrase } = deps;
  const account = await server.getAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(Operation.uploadContractWasm({ wasm }))
    .setTimeout(180)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulate failed: ${sim.error}`);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(keypair);
  const send = await server.sendTransaction(prepared);
  if (send.status === "ERROR")
    throw new Error(
      `send failed: ${send.errorResult ? send.errorResult.result().switch().name : "ERROR"}`,
    );
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  for (let attempt = 0; attempt < 20; attempt++) {
    const got = await server.getTransaction(send.hash);
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) return send.hash;
    if (got.status === rpc.Api.GetTransactionStatus.FAILED)
      throw new Error(`upload transaction ${send.hash} failed`);
    await sleep(1500);
  }
  throw new Error(`upload transaction ${send.hash} not confirmed after 20 attempts`);
}

/**
 * Uploads each named file (skipping one whose code is already on the network)
 * and, unless disabled, extends its code entry to the maximum TTL. Stops at the
 * first failed upload, and after an unconfirmed TTL extension; any other failed
 * extension is recorded and the run goes on, because the upload itself stands.
 */
export async function uploadWasmOnly(
  args: UploadOnlyArgs,
  deps: Deps,
): Promise<UploadOnlyResult[]> {
  const results: UploadOnlyResult[] = [];
  for (const file of args.files) {
    const wasm = deps.readFile(file);
    const wasmHash = sha256Hex(wasm);
    const result: UploadOnlyResult = {
      file,
      wasmHash,
      sizeBytes: wasm.length,
      upload: "dry-run",
      ttl: "skipped",
    };
    results.push(result);
    const existing = await liveUntil(deps.server, codeKey(wasmHash));
    // RPC still returns code whose TTL has ended until it is evicted.
    const latest = existing === null ? null : (await deps.server.getLatestLedger()).sequence;
    const archived = existing !== null && latest !== null && existing < latest;
    deps.log(
      `[upload-only] ${basename(file)} ${wasmHash} ${wasm.length} B` +
        (existing === null
          ? " (not on the network)"
          : archived
            ? ` (ARCHIVED: TTL ended at ledger ${existing}, now ${latest})`
            : ` (on the network until ledger ${existing})`),
    );
    if (archived) {
      result.upload = "archived";
      throw new Error(
        `${basename(file)} ${wasmHash} is archived on ${args.network}; restore it ` +
          "(e.g. stellar contract restore --wasm-hash) before using it",
      );
    }
    if (args.dryRun) continue;
    if (existing === null) {
      result.uploadTx = await submitUpload(deps, wasm);
      result.upload = "uploaded";
      deps.log(`[upload-only] ${basename(file)} uploaded in tx ${result.uploadTx}`);
    } else result.upload = "already-on-network";
    if (!args.extendTtl) continue;
    try {
      const ttl = await extendCodeToMax(deps.server, deps.keypair, deps.passphrase, wasmHash);
      if (ttl.status === "extended") {
        result.ttl = "extended";
        if (ttl.after !== null) result.liveUntilLedger = ttl.after;
        result.ttlTx = ttl.txHash;
      } else if (ttl.status === "skipped") {
        result.ttl = "already-max";
        result.liveUntilLedger = ttl.before;
      } else throw new Error("code entry not found after upload");
      deps.log(
        `[upload-only] ${basename(file)} TTL ${result.ttl}, live until ${result.liveUntilLedger}`,
      );
    } catch (error) {
      result.ttl = "failed";
      result.error = error instanceof Error ? error.message : String(error);
      deps.log(
        `[upload-only] ${basename(file)} TTL extension FAILED (${result.error}); the upload stands. ` +
          `Retry: pnpm contracts:extend-ttl --network=${args.network} --hash=${wasmHash}`,
      );
      // An unconfirmed extension may still land and use the next sequence
      // number, so a further upload built now could collide with it.
      if (error instanceof ExtendTtlTimeoutError) {
        deps.log(`[upload-only] stopping: re-run once tx ${error.txHash} has settled`);
        break;
      }
    }
  }
  return results;
}
