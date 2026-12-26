import "server-only";
import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { clientIp, enforceRateLimit } from "@/lib/rate-limit";
import { recogniseSwapSnapshots } from "./recognition";
import type { SwapPaymentCaller } from "./service";

// The public app routes `/api/deployments/:id/protected-swap/{prepare,submit}`. Anyone may call
// them for any confirmed deployment: the payer's signature is the authorization.
// docs/design/2026-12-21-verified-swap-payments.md, "App routes".

/** Each request may cost several RPC calls and a stored row, so every limit is per address. */
export const APP_SWAP_RATE_LIMITS = {
  /** Both routes, over all deployments. */
  ip: { limit: 120, windowSeconds: 60 },
  /** Preparing, over all deployments. Each one is an intent the expiry cron must close later. */
  prepareIp: { limit: 30, windowSeconds: 60 },
  /** For one deployment. */
  prepare: { limit: 12, windowSeconds: 60 },
  submit: { limit: 20, windowSeconds: 60 },
} as const;

/** The parsed JSON body, once the caller is within its limits. */
export async function readAppSwapBody(
  req: NextRequest,
  id: string,
  action: "prepare" | "submit",
): Promise<unknown> {
  const ip = clientIp(req);
  // Before the limit both routes share: a refused preparation must not count there, or an address
  // that keeps preparing could no longer submit what it has signed.
  if (action === "prepare")
    await enforceRateLimit({
      key: `protected-swap:prepare-ip:${ip}`,
      ...APP_SWAP_RATE_LIMITS.prepareIp,
    });
  await enforceRateLimit({ key: `protected-swap:ip:${ip}`, ...APP_SWAP_RATE_LIMITS.ip });
  await enforceRateLimit({
    // Postgres reads an id in any case, so its spelling must not open another bucket.
    key: `protected-swap:${id.toLowerCase()}:${action}:${ip}`,
    ...APP_SWAP_RATE_LIMITS[action],
  });
  return req.json().catch(() => {
    throw new AppError("VALIDATION", "Request body must be valid JSON");
  });
}

/** The deployment, if it takes protected swap payments. From the database only, no RPC call. A
 * deployment that does not take them writes no audit row: nothing about a swap was refused. */
export async function loadAppSwapDeployment(req: NextRequest, id: string) {
  const deployment = await db.deployment.findFirst({
    where: { id, status: "CONFIRMED", network: env().STELLAR_NETWORK },
  });
  // The service wrapper's answer for an id that does not exist: neither tells more.
  if (!deployment) throw new AppError("NOT_FOUND", "Deployment not found");
  const recognition = recogniseSwapSnapshots(deployment);
  if (recognition.kind !== "candidate" && recognition.kind !== "refused")
    throw new AppError("VALIDATION", "This deployment does not take protected swap payments");
  const caller: SwapPaymentCaller = { path: "app", ip: clientIp(req) };
  return { deployment, recognition, caller };
}
