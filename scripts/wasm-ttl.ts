/**
 * Shared TTL helpers for the contract ops scripts (`extend-wasm-ttl.ts`,
 * `upload-wasm.ts`). Script-only: never import from app code.
 */
import {
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";

export function codeKey(wasmHash: string): xdr.LedgerKey {
  return xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHash, "hex") }),
  );
}

/** A deployed contract's own instance entry, which is persistent storage and
 *  expires on its own schedule regardless of the code entry it points at. */
export function instanceKey(contractId: string): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent(),
    }),
  );
}

async function maxEntryTtl(server: rpc.Server): Promise<number> {
  const key = xdr.LedgerKey.configSetting(
    new xdr.LedgerKeyConfigSetting({
      configSettingId: xdr.ConfigSettingId.configSettingStateArchival(),
    }),
  );

  const { entries } = await server.getLedgerEntries(key);
  const entry = entries[0];
  if (!entry) throw new Error("could not read the network's state-archival settings");

  return entry.val.configSetting().stateArchivalSettings().maxEntryTtl();
}

/** The largest `extendTo` the network accepts. The host counts the current
 *  ledger inside the entry's total TTL, so it rejects extendTo == maxEntryTtl
 *  ("TTL extension is too large"); the limit is one ledger short of it. */
export async function maxExtendTo(server: rpc.Server): Promise<number> {
  return (await maxEntryTtl(server)) - 1;
}

export async function liveUntil(server: rpc.Server, key: xdr.LedgerKey): Promise<number | null> {
  const { entries } = await server.getLedgerEntries(key);
  const entry = entries[0];
  return entry?.liveUntilLedgerSeq ?? null;
}

/** The extension was sent but not confirmed in time: it may still land and
 *  consume the source account's next sequence number. */
export class ExtendTtlTimeoutError extends Error {
  constructor(readonly txHash: string) {
    super(`transaction polling timed out after 20 attempts (hash ${txHash})`);
    this.name = "ExtendTtlTimeoutError";
  }
}

/** Submits one extendFootprintTtl for `key` and waits for SUCCESS. Loads the
 *  source account itself, so callers holding a cached Account must reload it
 *  before building their next transaction. `onFee` receives the assembled
 *  transaction's total fee (stroops) before it is sent. */
export async function submitExtendTtl(
  server: rpc.Server,
  kp: Keypair,
  passphrase: string,
  key: xdr.LedgerKey,
  extendTo: number,
  onFee?: (feeStroops: string) => void,
): Promise<string> {
  const account = await server.getAccount(kp.publicKey());

  const sorobanData = new SorobanDataBuilder().setReadOnly([key]).build();

  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(Operation.extendFootprintTtl({ extendTo }))
    .setSorobanData(sorobanData)
    .setTimeout(180)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulate failed: ${sim.error}`);

  const prepared = rpc.assembleTransaction(tx, sim).build();
  onFee?.(prepared.fee);
  prepared.sign(kp);

  const send = await server.sendTransaction(prepared);
  if (send.status === "ERROR") throw new Error(`send failed: ${JSON.stringify(send)}`);

  for (let attempt = 0; attempt < 20; attempt++) {
    const got = await server.getTransaction(send.hash);

    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) return send.hash;

    if (got.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`transaction failed: ${JSON.stringify(got)}`);
    }

    await new Promise((r) => setTimeout(r, 1500));
  }

  throw new ExtendTtlTimeoutError(send.hash);
}

export type CodeExtension =
  | { status: "extended"; before: number; after: number | null; txHash: string }
  | { status: "skipped"; before: number }
  | { status: "missing" };

/** Extends an uploaded WASM code entry to the network's maximum TTL. A fresh
 *  upload starts at the network's minimum persistent TTL (~7 days on testnet),
 *  so without this it archives before most work that depends on it is done. */
export async function extendCodeToMax(
  server: rpc.Server,
  kp: Keypair,
  passphrase: string,
  wasmHash: string,
  onFee?: (feeStroops: string) => void,
): Promise<CodeExtension> {
  const key = codeKey(wasmHash);
  const before = await liveUntil(server, key);
  if (before === null) return { status: "missing" };

  const extendTo = await maxExtendTo(server);
  const latest = (await server.getLatestLedger()).sequence;
  if (before >= latest + extendTo) return { status: "skipped", before };

  const txHash = await submitExtendTtl(server, kp, passphrase, key, extendTo, onFee);
  return { status: "extended", before, after: await liveUntil(server, key), txHash };
}
