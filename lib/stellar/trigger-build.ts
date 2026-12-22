import "server-only";
import { Transaction, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { stellarPassphrase } from "@/lib/env";

/** The salt `preparePipelineDeployTx` stored for a node. Prisma writes a Buffer inside a
 * Json column as base64; `{ type: "Buffer", data }` is the same Buffer after JSON.stringify. */
function storedSalt(value: unknown): Buffer | null {
  if (typeof value === "string") {
    const salt = Buffer.from(value, "base64");
    // Buffer.from skips characters it cannot read, so accept only the exact encoding.
    return salt.length === 32 && salt.toString("base64") === value ? salt : null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { type, data } = value as { type?: unknown; data?: unknown };
  if (type !== "Buffer" || !Array.isArray(data) || data.length !== 32) return null;
  return data.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
    ? Buffer.from(data as number[])
    : null;
}

/** One 32-byte field of a factory `NodeBlueprint` (encoder: `nodeBlueprint`, ./scval.ts). */
function blueprintBytes(blueprint: xdr.ScVal, field: "salt" | "wasm_hash"): Buffer {
  const entries = (blueprint.map() ?? []).filter(
    (entry) => entry.key().switch().name === "scvSymbol" && entry.key().sym().toString() === field,
  );
  const bytes = entries.length === 1 ? Buffer.from(entries[0]!.val().bytes()) : null;
  if (bytes?.length !== 32) throw new Error("Malformed node blueprint");
  return bytes;
}

/**
 * The WASM hash a deployment's trigger was deployed from, read without any RPC call from
 * the stored deploy transaction: the blueprint whose salt is the one the snapshot keeps for
 * its single DEPOSIT_TRIGGER entry. `null` when it cannot be determined.
 *
 * It only sorts deployments into "worth a ledger read" and "legacy". The ledger read checks
 * the real executable, so a wrong answer here can never make a deployment protected.
 */
export function storedTriggerBuild(deployment: {
  unsignedXdr: string | null;
  pipelineSnapshot: unknown;
}): string | null {
  if (!Array.isArray(deployment.pipelineSnapshot) || !deployment.unsignedXdr) return null;
  const triggers = (deployment.pipelineSnapshot as unknown[]).filter(
    (node): node is { salt?: unknown } =>
      typeof node === "object" &&
      node !== null &&
      (node as { templateKind?: unknown }).templateKind === "DEPOSIT_TRIGGER",
  );
  const salt = triggers.length === 1 ? storedSalt(triggers[0]!.salt) : null;
  if (!salt) return null;
  try {
    const tx = TransactionBuilder.fromXDR(deployment.unsignedXdr, stellarPassphrase());
    if (!(tx instanceof Transaction) || tx.operations.length !== 1) return null;
    const operation = tx.operations[0]!;
    if (operation.type !== "invokeHostFunction") return null;
    // Each union accessor throws on any other arm, which the catch reads as undeterminable.
    const call = operation.func.invokeContract();
    const args = call.args();
    if (call.functionName().toString() !== "deploy_pipeline" || args.length !== 2) return null;
    const matches = (args[1]!.vec() ?? []).filter((blueprint) =>
      blueprintBytes(blueprint, "salt").equals(salt),
    );
    return matches.length === 1 ? blueprintBytes(matches[0]!, "wasm_hash").toString("hex") : null;
  } catch {
    return null;
  }
}
