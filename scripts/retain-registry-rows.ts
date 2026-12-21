#!/usr/bin/env tsx
/**
 * One-time (#1307): registers the DEPOSIT_TRIGGER and SWAPPER builds that
 * Instawards Sprint 2 D1 replaced on testnet again, as RETAINED rows alongside
 * the active ones, in ONE database transaction. Dry run by default; --apply
 * writes. Runbook: docs/protected-swap-rollout.md.
 *
 * Usage:
 *   pnpm contracts:retain-registry --network=testnet \
 *     --trigger=<dir>/deposit_trigger.wasm --swapper=<dir>/paiflow_swapper.wasm [--apply]
 *
 * The two files are the exact old builds (2bd7fd8d… and b26ca591…), fetched
 * read-only from the network. The plan prints each build's ABI digest and
 * compares it with the digest every published flow-template version pinning
 * the build holds; a version whose digest differs keeps failing closed.
 *
 * Writes to the database DATABASE_URL names (shell first, then .env.local,
 * then .env). Never writes env files, Railway variables or the network.
 */
import { config as dotenvConfig } from "dotenv";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { rpc } from "@stellar/stellar-sdk";
import { db } from "@/lib/prisma";
import { retainWasmHashes } from "@/lib/stellar/template-db";
import { describeDatabase } from "./registry-switch";
import { parseRetainArgs, pinnedNodesOf, runRetain } from "./registry-retain";
import { rpcUrlFor } from "./wasm-upload-only";
import { codeKey, liveUntil } from "./wasm-ttl";

dotenvConfig({ path: resolve(".env.local") });
dotenvConfig({ path: resolve(".env") });

async function main() {
  const args = parseRetainArgs(process.argv.slice(2));
  const server = new rpc.Server(rpcUrlFor(args.network), { allowHttp: false });
  console.log(
    `[retain-registry] network=${args.network} database=${describeDatabase(process.env.DATABASE_URL)}` +
      (args.apply ? "" : " (dry run)"),
  );
  const { plan, result } = await runRetain(
    args,
    {
      readFile: (path) => readFileSync(resolve(path)),
      codeLiveUntil: (wasmHash) => liveUntil(server, codeKey(wasmHash)),
      latestLedger: async () => (await server.getLatestLedger()).sequence,
      registryRows: (network, kinds) =>
        db.contractTemplate.findMany({
          where: { network, kind: { in: kinds } },
          select: { kind: true, wasmHash: true, active: true, abiJson: true },
        }),
      pinnedNodes: async (network, wasmHashes) => {
        const now = new Date();
        const versions = await db.flowTemplateVersion.findMany({
          where: { network },
          select: {
            id: true,
            artifacts: true,
            retiredAt: true,
            expiresAt: true,
            template: { select: { retiredAt: true } },
          },
        });
        return versions.flatMap((version) =>
          pinnedNodesOf(
            { ...version, templateRetiredAt: version.template.retiredAt },
            wasmHashes,
            now,
          ),
        );
      },
    },
    retainWasmHashes,
  );
  console.log(
    JSON.stringify({ network: plan.network, apply: args.apply, rows: plan.rows }, null, 2),
  );
  const differing = plan.rows.flatMap((row) => row.pinnedVersions.differing);
  if (differing.length > 0)
    console.log(
      `[retain-registry] WARNING: ${differing.length} pinned node(s) hold another ABI digest; ` +
        "those versions keep failing closed even with the build retained. Stop and ask the owner.",
    );
  if (result === "dry-run") {
    console.log("[retain-registry] dry run: nothing written. Re-run with --apply to retain.");
    return;
  }
  console.log(`[retain-registry] ${result}`);
  if (result === "retained")
    console.log(
      "[retain-registry] next: read back every DEPOSIT_TRIGGER and SWAPPER row. New deployments " +
        "and new publications keep using the active rows; the pin check reads the registry " +
        "on every preparation, so no cached hash changes.",
    );
}

main()
  .catch((error) => {
    console.error(`[retain-registry] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
