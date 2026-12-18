#!/usr/bin/env tsx
/**
 * Switches the DEPOSIT_TRIGGER and SWAPPER registry rows of one network to the
 * protected-swap builds, in ONE database transaction, only if each row holds
 * the expected current hash. Dry run by default; --apply writes.
 * Runbook: docs/protected-swap-rollout.md.
 *
 * Usage:
 *   pnpm contracts:switch-registry --network=testnet \
 *     --trigger=<path>/deposit_trigger.wasm --expect-trigger=<current hash> \
 *     --swapper=<path>/paiflow_swapper.wasm --expect-swapper=<current hash> [--apply]
 *
 * Writes to the database DATABASE_URL names (shell first, then .env.local,
 * then .env). It never writes .env.local or Railway variables: after applying,
 * the owner updates STELLAR_WASM_HASH_{DEPOSIT_TRIGGER,SWAPPER}_<NETWORK>, or a
 * later `pnpm contracts:update-hashes` switches the rows back.
 */
import { config as dotenvConfig } from "dotenv";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { rpc } from "@stellar/stellar-sdk";
import { db } from "@/lib/prisma";
import { getWasmHashesFromDb, switchWasmHashes } from "@/lib/stellar/template-db";
import { describeDatabase, parseSwitchArgs, runSwitch } from "./registry-switch";
import { rpcUrlFor } from "./wasm-upload-only";
import { codeKey, liveUntil } from "./wasm-ttl";

dotenvConfig({ path: resolve(".env.local") });
dotenvConfig({ path: resolve(".env") });

async function main() {
  const args = parseSwitchArgs(process.argv.slice(2));
  const server = new rpc.Server(rpcUrlFor(args.network), { allowHttp: false });
  console.log(
    `[switch-registry] network=${args.network} database=${describeDatabase(process.env.DATABASE_URL)}` +
      (args.apply ? "" : " (dry run)"),
  );
  const { plan, result } = await runSwitch(
    args,
    {
      readFile: (path) => readFileSync(resolve(path)),
      codeLiveUntil: (wasmHash) => liveUntil(server, codeKey(wasmHash)),
      latestLedger: async () => (await server.getLatestLedger()).sequence,
      currentHashes: (network, kinds) => getWasmHashesFromDb(kinds, network),
    },
    switchWasmHashes,
  );
  console.log(
    JSON.stringify({ network: plan.network, apply: args.apply, rows: plan.rows }, null, 2),
  );
  if (result === "dry-run") {
    console.log("[switch-registry] dry run: nothing written. Re-run with --apply to switch.");
    return;
  }
  console.log(`[switch-registry] ${result}`);
  if (result === "switched")
    console.log(
      "[switch-registry] next: restart every service that caches hashes (app and cron " +
        "workers), republish affected flow-template versions, and have the owner update " +
        `STELLAR_WASM_HASH_DEPOSIT_TRIGGER_${args.network.toUpperCase()} and ` +
        `STELLAR_WASM_HASH_SWAPPER_${args.network.toUpperCase()} in .env.local and Railway.`,
    );
}

main()
  .catch((error) => {
    console.error(`[switch-registry] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
