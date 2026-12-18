#!/usr/bin/env tsx
/**
 * Extends the time-to-live of Soroban contract *code* entries (uploaded WASM)
 * and contract *instance* entries (a deployed contract's own storage).
 *
 * The two expire independently. Rust instance().extend_ttl extends both the
 * instance and its shared WASM, checking their TTLs independently. External
 * extendFootprintTtl operations extend only their named keys. Expired durable
 * entries must be restored; Protocol 23 invocation simulation can include
 * automatic restoration. This legacy manual script covers explicit/env targets;
 * /api/cron/maintain-ttl inventories DB snapshots and actual deployed code.
 *
 * Usage:
 *   pnpm contracts:extend-ttl --network=testnet
 *   pnpm contracts:extend-ttl --network=testnet --hash=<64-hex>
 *   pnpm contracts:extend-ttl --network=testnet --contract=<C...>
 *   pnpm contracts:extend-ttl --network=testnet --extend-to=1000000 --dry-run
 *
 * With neither --hash nor --contract, every STELLAR_WASM_HASH_<KIND>_<NETWORK>
 * in the environment is extended, plus STELLAR_FACTORY_ADDRESS_<NETWORK>.
 * --extend-to defaults to the network's maximum entry TTL.
 */
import { config as dotenvConfig } from "dotenv";
import { resolve } from "node:path";
import { Keypair, Networks, StrKey, rpc, xdr } from "@stellar/stellar-sdk";
import { codeKey, instanceKey, liveUntil, maxExtendTo, submitExtendTtl } from "./wasm-ttl";

// Neither call overrides, so dotenv's first-write-wins gives shell > .env.local
// > .env. An operator who exports UPLOADER_SECRET to choose a signer must not
// have a stale .env.local silently substitute another one.
dotenvConfig({ path: resolve(".env.local") });
dotenvConfig({ path: resolve(".env") });

type NetworkName = "testnet" | "mainnet";

type Target = { label: string; key: xdr.LedgerKey; name: string };

const HASH_RE = /^[0-9a-f]{64}$/i;

function parseNetworkFlag(): NetworkName {
  const fromFlag = argValues("--network=")[0];
  const value = fromFlag ?? process.env.STELLAR_NETWORK ?? "testnet";

  if (value !== "testnet" && value !== "mainnet") {
    throw new Error(`Invalid network: ${value}. Only 'testnet' or 'mainnet' are permitted.`);
  }

  return value;
}

function argValues(prefix: string): string[] {
  return process.argv
    .slice(2)
    .filter((arg) => arg.startsWith(prefix))
    .map((arg) => arg.slice(prefix.length));
}

function hasFlag(flag: string): boolean {
  return process.argv.slice(2).includes(flag);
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

function wasmTarget(raw: string, label: string): Target {
  const wasmHash = raw.trim().toLowerCase();
  if (!HASH_RE.test(wasmHash)) {
    throw new Error(`Invalid WASM hash ${raw}: expected 64 hex characters`);
  }
  return { label, key: codeKey(wasmHash), name: `${wasmHash.slice(0, 8)}…` };
}

function contractTarget(raw: string, label: string): Target {
  const contractId = raw.trim();
  if (!StrKey.isValidContract(contractId)) {
    throw new Error(`Invalid contract id ${raw}`);
  }
  return {
    label,
    key: instanceKey(contractId),
    name: `${contractId.slice(0, 8)}…${contractId.slice(-4)}`,
  };
}

function collectTargets(network: NetworkName): Target[] {
  const hashes = argValues("--hash=");
  const contracts = argValues("--contract=");

  if (hashes.length > 0 || contracts.length > 0) {
    return [
      ...hashes.map((h) => wasmTarget(h, "wasm")),
      ...contracts.map((c) => contractTarget(c, "instance")),
    ];
  }

  const suffix = network.toUpperCase();
  const prefix = "STELLAR_WASM_HASH_";
  const targets: Target[] = [];
  const seen = new Set<string>();

  for (const [key, raw] of Object.entries(process.env)) {
    if (!key.startsWith(prefix) || !key.endsWith(`_${suffix}`)) continue;
    const value = raw?.trim().toLowerCase();
    if (!value) continue;
    if (!HASH_RE.test(value)) {
      throw new Error(`Invalid ${key}: expected 64 hex characters, got ${JSON.stringify(raw)}`);
    }
    if (seen.has(value)) continue;

    seen.add(value);
    targets.push(wasmTarget(value, key.slice(prefix.length, key.length - suffix.length - 1)));
  }

  targets.sort((a, b) => a.label.localeCompare(b.label));

  // The factory is the one instance the whole app depends on: its contract has
  // no extend_ttl of its own, so nothing bumps it as a side effect of deploying.
  const factory = process.env[`STELLAR_FACTORY_ADDRESS_${suffix}`]?.trim();
  if (factory) targets.push(contractTarget(factory, "FACTORY instance"));

  return targets;
}

async function main() {
  const network = parseNetworkFlag();
  const rpcUrl = getRpcUrl(network);
  const passphrase = getPassphrase(network);
  const dryRun = hasFlag("--dry-run");
  const uploaderSecret = process.env.UPLOADER_SECRET;

  if (!uploaderSecret && !dryRun) throw new Error("UPLOADER_SECRET env var is required");

  const server = new rpc.Server(rpcUrl, { allowHttp: false });
  const targets = collectTargets(network);

  if (targets.length === 0) {
    console.error(`[ttl] nothing found for ${network} — pass --hash=<64-hex> or --contract=<C...>`);
    process.exit(1);
  }

  const networkMax = await maxExtendTo(server);
  const requested = argValues("--extend-to=")[0];
  const extendTo = requested ? Number(requested) : networkMax;

  if (!Number.isInteger(extendTo) || extendTo <= 0 || extendTo > networkMax) {
    throw new Error(
      `Invalid --extend-to=${requested}: expected 1..${networkMax} (network maximum)`,
    );
  }

  const latest = (await server.getLatestLedger()).sequence;
  const floor = latest + extendTo;

  // Origin only: an RPC provider's key often rides in the URL path or query.
  console.log(`[ttl] network=${network} rpc=${new URL(rpcUrl).origin}`);
  console.log(`[ttl] latest ledger ${latest}; extending to ${extendTo} ledgers ahead (${floor})`);
  if (dryRun) console.log("[ttl] dry run — nothing will be submitted");

  let extended = 0;
  let failed = 0;

  for (const { label, key, name } of targets) {
    const before = await liveUntil(server, key);

    if (before === null) {
      console.warn(`[ttl] ${label} ${name} NOT FOUND on ${network} (archived?)`);
      failed++;
      continue;
    }

    const daysLeft = (((before - latest) * 5) / 86400).toFixed(1);
    console.log(`[ttl] ${label} ${name} liveUntil=${before} (~${daysLeft}d left)`);

    if (before >= floor) {
      console.log(`[ttl] ${label} already at or beyond the target, skipping`);
      continue;
    }

    if (dryRun) {
      extended++;
      continue;
    }

    try {
      const txHash = await submitExtendTtl(
        server,
        Keypair.fromSecret(uploaderSecret!),
        passphrase,
        key,
        extendTo,
        (fee) => console.log(`[ttl] ${label} ${name} fee ${fee} stroops`),
      );
      const after = await liveUntil(server, key);
      console.log(`[ttl] ${label} ${name} extended ${before} -> ${after} in tx ${txHash}`);
      extended++;
    } catch (err) {
      console.error(`[ttl] ${label} failed: ${err instanceof Error ? err.message : String(err)}`);
      failed++;
    }
  }

  console.log(`[ttl] done — ${extended} extended, ${failed} failed, ${targets.length} inspected`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
