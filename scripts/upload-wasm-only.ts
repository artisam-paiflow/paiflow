#!/usr/bin/env tsx
/**
 * Uploads exactly the named .wasm files and extends each to the network's
 * maximum TTL. Never writes the contract registry, .env.local or any file;
 * switch registry rows separately with `pnpm contracts:switch-registry`.
 * Runbook: docs/protected-swap-rollout.md.
 *
 * Usage:
 *   pnpm contracts:upload-only --network=testnet --dry-run <file.wasm>...
 *   pnpm contracts:upload-only --network=testnet <file.wasm>...
 *   pnpm contracts:upload-only --network=testnet --no-extend-ttl <file.wasm>...
 *
 * Requires UPLOADER_SECRET (a funded account on that network) unless --dry-run.
 * Prints a JSON summary of every file's hash, size, upload and TTL result.
 */
import { config as dotenvConfig } from "dotenv";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { parseUploadOnlyArgs, passphraseFor, rpcUrlFor, uploadWasmOnly } from "./wasm-upload-only";

// Shell > .env.local > .env, as in the other contract scripts: an operator
// exporting UPLOADER_SECRET to choose a signer must not be overridden.
dotenvConfig({ path: resolve(".env.local") });
dotenvConfig({ path: resolve(".env") });

async function main() {
  const args = parseUploadOnlyArgs(process.argv.slice(2));
  const secret = process.env.UPLOADER_SECRET;
  if (!secret && !args.dryRun) throw new Error("UPLOADER_SECRET env var is required");
  // A dry run only reads the network; any key will do for the (unused) signer.
  const keypair = secret ? Keypair.fromSecret(secret) : Keypair.random();
  const server = new rpc.Server(rpcUrlFor(args.network), { allowHttp: false });
  console.log(`[upload-only] network=${args.network}${args.dryRun ? " (dry run)" : ""}`);
  const results = await uploadWasmOnly(args, {
    server,
    keypair,
    passphrase: passphraseFor(args.network),
    readFile: (path) => readFileSync(resolve(path)),
    log: (line) => console.log(line),
  });
  console.log(JSON.stringify({ network: args.network, results }, null, 2));
  if (results.length < args.files.length || results.some((r) => r.ttl === "failed"))
    process.exitCode = 1;
}

main().catch((error) => {
  console.error(`[upload-only] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
