#!/usr/bin/env tsx
/**
 * Uploads Soroban WASM artifacts whose locally-built hash differs from the
 * value already stored in .env.local. Writes updated hashes back to .env.local
 * under per-network env-var names (STELLAR_WASM_HASH_<KIND>_<TESTNET|MAINNET>).
 * Run after `pnpm contracts:build`.
 *
 * Each newly uploaded code entry is then extended to the network's maximum TTL:
 * a fresh upload only lives for the minimum persistent TTL (~7 days on testnet)
 * and would archive before it is used. Pass --no-extend-ttl to skip that. A
 * failed extension never undoes the upload; it is reported with the manual
 * `pnpm contracts:extend-ttl` command and the script exits non-zero.
 *
 * Usage:
 *   pnpm contracts:upload
 *   pnpm contracts:upload --network=testnet
 *   pnpm contracts:upload --network=mainnet
 *   pnpm contracts:upload --network=testnet --no-extend-ttl
 */
import { config as dotenvConfig } from "dotenv";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  rpc,
  hash,
} from "@stellar/stellar-sdk";
import { TemplateKind } from "@prisma/client";
import { db } from "@/lib/prisma";
import { setWasmHash } from "@/lib/stellar/template-db";
import { extractWasmAbi } from "@/lib/stellar/wasm-abi";
import { assertLegacyArtifactRegistryHash } from "@/lib/stellar/conditional-artifact-config-schema";
import { writeEnvLocal } from "./env-file";
import { ExtendTtlTimeoutError, extendCodeToMax } from "./wasm-ttl";

const WASM_DIR = "contracts/target/wasm32v1-none/release";

// Neither call overrides, so dotenv's first-write-wins gives shell > .env.local
// > .env. The shell has to win: this script records each uploaded hash against
// whatever DATABASE_URL names, and an operator uploading to a deployed
// environment must not have a local .env.local silently redirect every
// setWasmHash into their dev Postgres. Same reason UPLOADER_SECRET must be
// overridable from the shell to choose a signer.
dotenvConfig({ path: resolve(".env.local") });
dotenvConfig({ path: resolve(".env") });

type NetworkName = "testnet" | "mainnet";

function parseNetworkFlag(): NetworkName {
  const fromFlag = process.argv
    .slice(2)
    .find((arg) => arg.startsWith("--network="))
    ?.slice("--network=".length);
  const value = fromFlag ?? process.env.STELLAR_NETWORK ?? "testnet";

  if (value !== "testnet" && value !== "mainnet") {
    throw new Error(`Invalid network: ${value}. Only 'testnet' or 'mainnet' are permitted.`);
  }

  return value;
}

function getRpcUrl(network: NetworkName): string {
  if (network === "mainnet") {
    return process.env.STELLAR_SOROBAN_RPC_URL_MAINNET ?? "https://mainnet.sorobanrpc.com";
  }
  return process.env.STELLAR_SOROBAN_RPC_URL_TESTNET ?? "https://soroban-testnet.stellar.org";
}

function getPassphrase(network: NetworkName): string {
  if (network === "mainnet") {
    return process.env.STELLAR_NETWORK_PASSPHRASE_MAINNET ?? Networks.PUBLIC;
  }
  return process.env.STELLAR_NETWORK_PASSPHRASE_TESTNET ?? Networks.TESTNET;
}

async function main() {
  const network = parseNetworkFlag();
  const rpcUrl = getRpcUrl(network);
  const passphrase = getPassphrase(network);
  const uploaderSecret = process.env.UPLOADER_SECRET;
  const extendTtl = !process.argv.slice(2).includes("--no-extend-ttl");

  if (!uploaderSecret) throw new Error("UPLOADER_SECRET env var is required");

  console.log(`[upload] network=${network} rpc=${rpcUrl}`);

  if (!existsSync(WASM_DIR)) {
    console.error(`[upload] Missing directory: ${WASM_DIR}. Did you run pnpm contracts:build?`);
    process.exit(1);
  }

  const files = readdirSync(WASM_DIR).filter((file) => file.endsWith(".wasm"));
  if (files.length === 0) {
    console.error(`[upload] No .wasm files found in ${WASM_DIR}`);
    process.exit(1);
  }

  const contracts = files
    .map((file) => {
      const baseName = file.replace(".wasm", "");
      const kind = baseName.replace(/^(paiflow_|pinkraft_)/i, "").toUpperCase();
      const templateKind = TemplateKind[kind as keyof typeof TemplateKind];
      return { file, kind, templateKind, path: resolve(WASM_DIR, file) };
    })
    .filter((c) => {
      if (c.templateKind) return true;
      console.warn(`[upload] ${c.file} does not map to a known TemplateKind, skipping`);
      return false;
    });

  // Inspect every local artifact before any upload, registry or env write.
  const inspectedFiles = new Map(
    files.map((file) => {
      const wasm = readFileSync(resolve(WASM_DIR, file)),
        wasmHash = hash(wasm).toString("hex");
      assertLegacyArtifactRegistryHash(wasmHash);
      const abiJson = contracts.some((contract) => contract.file === file)
        ? extractWasmAbi(wasm, wasmHash)
        : undefined;
      assertLegacyArtifactRegistryHash(wasmHash, abiJson);
      return [file, { wasm, wasmHash, abiJson }] as const;
    }),
  );
  const server = new rpc.Server(rpcUrl, { allowHttp: false });
  const kp = Keypair.fromSecret(uploaderSecret);
  const suffix = network.toUpperCase();

  const updates: Record<string, string> = {};
  const ttlFailures: string[] = [];
  let stoppedEarly = false;
  let account: Awaited<ReturnType<typeof server.getAccount>> | null = null;

  // Each upload is recorded in the DB as soon as it lands; .env.local must
  // record it too even if a later artifact throws, or the two drift apart.
  try {
    for (const c of contracts) {
      const { wasm, wasmHash, abiJson } = inspectedFiles.get(c.file)!;
      const envKey = `STELLAR_WASM_HASH_${c.kind}_${suffix}`;
      const existingHash = process.env[envKey];

      if (existingHash === wasmHash) {
        console.log(`[upload] ${c.kind} hash unchanged, skipping`);
        continue;
      }

      if (existingHash) {
        console.log(
          `[upload] ${c.kind} hash changed (${existingHash.slice(0, 12)}... -> ${wasmHash.slice(0, 12)}...), uploading`,
        );
      } else {
        console.log(`[upload] ${c.kind} has no existing hash, uploading`);
      }

      if (!account) {
        account = await server.getAccount(kp.publicKey());
      }

      const op = Operation.uploadContractWasm({ wasm });

      const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
        .addOperation(op)
        .setTimeout(180)
        .build();

      const sim = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) throw new Error(`simulate failed: ${sim.error}`);

      const prepared = rpc.assembleTransaction(tx, sim).build();
      prepared.sign(kp);

      const send = await server.sendTransaction(prepared);
      if (send.status === "ERROR") throw new Error(`send failed: ${JSON.stringify(send)}`);

      let attempts = 0;
      let finalised = false;

      while (attempts++ < 20) {
        const got = await server.getTransaction(send.hash);

        if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) {
          finalised = true;
          break;
        }

        if (got.status === rpc.Api.GetTransactionStatus.FAILED) {
          throw new Error(`transaction failed for ${c.kind}: ${JSON.stringify(got)}`);
        }

        await new Promise((r) => setTimeout(r, 1500));
      }

      if (!finalised) {
        throw new Error(`transaction polling timed out for ${c.kind} after 20 attempts`);
      }

      console.log(`[upload] ${c.kind}@${network} uploaded, hash=${wasmHash}`);
      updates[envKey] = wasmHash;
      await setWasmHash(c.templateKind, network, wasmHash, abiJson);

      if (extendTtl) {
        // extendCodeToMax loads and advances the source account itself, so the
        // cached account's sequence is stale after this; reload it next upload.
        account = null;
        try {
          const result = await extendCodeToMax(server, kp, passphrase, wasmHash, (fee) =>
            console.log(`[upload] ${c.kind} TTL extension fee ${fee} stroops`),
          );
          if (result.status === "extended") {
            console.log(
              `[upload] ${c.kind} TTL extended ${result.before} -> ${result.after} in tx ${result.txHash}`,
            );
          } else if (result.status === "skipped") {
            console.log(`[upload] ${c.kind} TTL already at the maximum (${result.before})`);
          } else {
            throw new Error("code entry not found after upload");
          }
        } catch (err) {
          ttlFailures.push(c.kind);
          console.error(
            `[upload] ${c.kind} TTL extension FAILED: ${err instanceof Error ? err.message : String(err)}`,
          );
          console.error(
            `[upload] the upload stands; extend it before it archives (~7 days): ` +
              `pnpm contracts:extend-ttl --network=${network} --hash=${wasmHash}`,
          );
          if (err instanceof ExtendTtlTimeoutError) {
            // The extension may still land and consume the next sequence number,
            // so a further upload built now could collide with it. Stop here.
            console.error(
              `[upload] stopping: an unconfirmed extension may still be pending; ` +
                `re-run contracts:upload once tx ${err.txHash} has settled`,
            );
            stoppedEarly = true;
            break;
          }
        }
      }
    }
  } finally {
    if (Object.keys(updates).length > 0) {
      writeEnvLocal(updates);
      console.log(`[upload] ${network} hashes written to .env.local`);
    }
  }

  if (Object.keys(updates).length === 0 && !stoppedEarly) {
    console.log(`[upload] done — no uploads were needed`);
  }

  if (ttlFailures.length > 0 || stoppedEarly) {
    console.error(`[upload] TTL extension failed for: ${ttlFailures.join(", ")}`);
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
