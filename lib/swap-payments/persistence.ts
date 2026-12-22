import "server-only";
import type { Deployment, Prisma, WalletControlIntent } from "@prisma/client";
import { assertControlTransaction, parseControlTransaction } from "@/lib/api/v1/control-intent";
import { db } from "@/lib/db";
import { lockDeployment } from "@/lib/deployments/service-work";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { SwapIntentSchema, type SwapIntent } from "./schema";

/** Stored as `WalletControlIntent` rows. The columns:
 * docs/design/2026-12-21-verified-swap-payments.md, "Storage: `swap.execute`". */
export const SWAP_ACTION = "swap.execute";

/** The longest a prepared swap may stay valid, whoever chose its `maxTime`. */
const MAX_VALIDITY_SECONDS = 60n;

/**
 * Store a verified swap intent with its unsigned transaction, before the transaction is
 * handed out for signing. A payer may hold any number of open swap intents (decisions 7
 * and 14), so unlike `createControlIntent` this has no one-open-intent rule.
 */
export async function createSwapIntent(input: {
  deployment: Pick<Deployment, "id" | "network" | "status">;
  intent: SwapIntent;
  unsignedXdr: string;
}): Promise<WalletControlIntent> {
  const { deployment } = input;
  const intent = SwapIntentSchema.parse(input.intent);
  if (deployment.network !== env().STELLAR_NETWORK || deployment.status !== "CONFIRMED")
    throw new AppError("NOT_FOUND", "Deployment unavailable on this network");
  const tx = parseControlTransaction(input.unsignedXdr);
  const binding = {
    deploymentId: deployment.id,
    network: deployment.network,
    nodeId: intent.trigger.nodeId,
    contractAddress: intent.trigger.contract,
    walletAddress: intent.payer,
    action: SWAP_ACTION,
    txHash: tx.hash().toString("hex"),
    maxTime: intent.maxTime,
    executionIntent: intent,
  };
  assertControlTransaction(tx, binding);
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (
    tx.signatures.length ||
    BigInt(intent.maxTime) <= now ||
    BigInt(intent.maxTime) > now + MAX_VALIDITY_SECONDS
  )
    throw new AppError("VALIDATION", "Swap payment must be unsigned and expire within 60 seconds");
  return db.$transaction(async (client) => {
    const service = await lockDeployment(client, deployment.id);
    if (service.serviceState !== "ACTIVE")
      throw new AppError("CONFLICT", "Deployment service is closed");
    return client.walletControlIntent.create({
      data: {
        ...binding,
        executionIntent: intent as unknown as Prisma.InputJsonValue,
        preparationLedger: intent.stateLedger,
        unsignedXdr: input.unsignedXdr,
      },
    });
  });
}

/** The one intent, in any state, this payer prepared here with this nonce. The nonce has no
 * unique constraint, so an ambiguous match counts as none. */
export async function findSwapIntent(match: {
  deploymentId: string;
  payer: string;
  nonce: string;
}): Promise<WalletControlIntent | null> {
  const rows = await db.walletControlIntent.findMany({
    where: {
      deploymentId: match.deploymentId,
      network: env().STELLAR_NETWORK,
      action: SWAP_ACTION,
      walletAddress: match.payer,
      executionIntent: { path: ["nonce"], equals: match.nonce },
    },
    take: 2,
  });
  return rows.length === 1 ? rows[0]! : null;
}

/** True while Paiflow has not sent it: the claim before a send moves the intent on, and no
 * state ever returns to `PREPARED`. */
export async function isUnsentSwapIntent(id: string): Promise<boolean> {
  const row = await db.walletControlIntent.findUnique({ where: { id }, select: { state: true } });
  return row?.state === "PREPARED";
}
