import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { log } from "./log";
export type AuditAction =
  | "USER_LOGIN"
  | "USER_LOGIN_FAILED"
  | "USER_LOGOUT"
  | "USER_GOOGLE_LINK"
  | "USER_REGISTER"
  | "SANDBOX_CREATE"
  | "USER_UPDATE"
  | "USER_PASSWORD_CHANGE"
  | "USER_PASSWORD_RESET_REQUEST"
  | "USER_PASSWORD_RESET_COMPLETE"
  | "USER_SESSIONS_REVOKED"
  | "PASSKEY_ADD"
  | "PASSKEY_REMOVE"
  | "WALLET_CONNECT"
  | "FLOW_CREATE"
  | "FLOW_UPDATE"
  | "FLOW_DELETE"
  | "FLOW_INSTANCE_ADMIT"
  | "FLOW_TEMPLATE_CREATE"
  | "FLOW_TEMPLATE_UPDATE"
  | "FLOW_TEMPLATE_PUBLISH"
  | "FLOW_TEMPLATE_RETIRE"
  | "FLOW_TEMPLATE_VERSION_RETIRE"
  | "DEPLOY_RETIRE_REQUEST"
  | "DEPLOY_RETIRED"
  | "DEPLOY_SETTLEMENT_VERIFIED"
  | "DEPLOY_PREPARE"
  | "DEPLOY_SUBMIT"
  | "DEPLOY_CONFIRM"
  | "DEPLOY_FAIL"
  | "CONTRACT_STORAGE_RESTORED"
  | "CONTRACT_STORAGE_EXTENDED"
  | "CONTRACT_STORAGE_RENT_PENDING"
  | "TRANSACTION_FEE_RESERVED"
  | "TTL_FIXTURE_SETUP_CLAIMED"
  | "DEPLOY_TRIGGER"
  | "DEPLOY_TRIGGER_CONFIRMED"
  | "HOSTED_EXECUTION_VISIBILITY"
  | "CONFIGURATION_MUTATION_PREPARED"
  | "DEPLOY_INVOKE"
  | "DEPLOY_AMOUNT_CHANGE"
  | "DEPLOY_RELAYER_CONFIG"
  | "ADMIN_GOOGLE_SIGNUP_CODE_CREATE"
  | "ADMIN_GOOGLE_SIGNUP_CODE_DISABLE"
  | "ADMIN_USER_CREATE"
  | "ADMIN_USER_UPDATE"
  | "ADMIN_USER_DEACTIVATE"
  | "DEVELOPER_TOKEN_CREATED"
  | "DEVELOPER_TOKEN_SELECTION_UPDATED"
  | "DEVELOPER_TOKEN_REVOKED"
  | "API_TOKEN_CREATED"
  | "API_TOKEN_REVOKED"
  | "API_PAYOUT_SUBMITTED"
  | "API_PAYOUT_CONFIRMED"
  | "API_EXECUTE_PREPARED"
  | "API_EXECUTE_SUBMITTED"
  | "API_EXECUTE_CONFIRMED"
  | "SWAP_PAYMENT_PREPARE_REFUSED"
  | "SWAP_PAYMENT_SUBMIT_REFUSED"
  | "TIMELOCK_RELEASE_BEFORE"
  | "API_TIMELOCK_RELEASE_BEFORE"
  | "API_DEMO_TOKEN_ISSUED";
/**
 * The actions whose metadata carries `{ deploymentId, txHash }` for a transaction
 * this app submitted on a deployment's behalf: `submit-trigger` (DEPLOY_TRIGGER),
 * `submit-invoke` (DEPLOY_INVOKE), `submit` (DEPLOY_CONFIRM) and the partner API's
 * `/api/v1/deployments/:id/execute/submit` (API_EXECUTE_SUBMITTED).
 *
 * `satisfies` rather than a plain array so renaming a member of the union above
 * is a type error here, instead of a list that silently stops matching.
 */
const SUBMITTED_TX_ACTIONS = [
  "DEPLOY_TRIGGER",
  "DEPLOY_INVOKE",
  "DEPLOY_CONFIRM",
  "API_EXECUTE_SUBMITTED",
  "API_PAYOUT_SUBMITTED",
] satisfies AuditAction[];
/**
 * Did this app submit `txHash` for `deploymentId`? Used to decide whether a
 * status poll may run the deployment-specific bookkeeping that follows a
 * confirmation — not to decide whether the caller may read the status, which is
 * public chain data.
 *
 * The audit row is a best-effort write (see `audit` below), so a false here can
 * mean "we lost the row" as well as "not ours". That is why callers must treat
 * it as permission for an optimisation, never as the only thing standing
 * between a caller and a correct answer.
 */
export async function wasTxSubmittedFor(deploymentId: string, txHash: string): Promise<boolean> {
  return hasTxAuditRow(SUBMITTED_TX_ACTIONS, deploymentId, txHash);
}
/**
 * Should a submit route write its audit row for `txHash`? A first send always
 * does. A duplicate send usually means an earlier request wrote it, but that
 * write is best-effort and the envelope may have been queued by something other
 * than this app, so look rather than assume: `tx-status` does no bookkeeping for
 * a hash with no row. A failed look writes, since a second row costs less than
 * none.
 */
export async function needsSubmitRow(
  deploymentId: string,
  txHash: string,
  duplicate: boolean | undefined,
): Promise<boolean> {
  if (!duplicate) return true;
  return !(await wasTxSubmittedFor(deploymentId, txHash).catch(() => false));
}
/**
 * Has the partner API already recorded `txHash` as confirmed for `deploymentId`?
 * A resubmission of a confirmed envelope answers from the chain, and this keeps
 * it from writing a second `API_EXECUTE_CONFIRMED` row each time.
 */
export async function wasTxConfirmedFor(deploymentId: string, txHash: string): Promise<boolean> {
  return hasTxAuditRow(["API_EXECUTE_CONFIRMED", "API_PAYOUT_CONFIRMED"], deploymentId, txHash);
}
async function hasTxAuditRow(
  actions: AuditAction[],
  deploymentId: string,
  txHash: string,
): Promise<boolean> {
  const row = await db.auditLog.findFirst({
    where: {
      action: { in: actions },
      AND: [
        { metadata: { path: ["deploymentId"], equals: deploymentId } },
        { metadata: { path: ["txHash"], equals: txHash } },
      ],
    },
    select: { id: true },
  });
  return row !== null;
}
export async function audit(opts: {
  action: AuditAction;
  userId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  metadata?: Prisma.InputJsonValue;
}) {
  try {
    await db.auditLog.create({
      data: {
        action: opts.action,
        userId: opts.userId ?? null,
        ip: opts.ip ?? null,
        userAgent: opts.userAgent ?? null,
        metadata: opts.metadata,
      },
    });
  } catch (err) {
    log.warn({ err, action: opts.action }, "audit write failed");
  }
}
