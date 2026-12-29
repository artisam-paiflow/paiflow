import "server-only";
import type { Deployment } from "@prisma/client";
import { parseControlTransaction } from "@/lib/api/v1/control-intent";
import type { TransactionStatus } from "@/lib/api/v1/schema";
import { getTransactionStatus, wasSubmittedHere } from "@/lib/api/v1/transaction-status";
import { AppError } from "@/lib/errors";
import { recogniseSwapSnapshots } from "./recognition";

// The app's old `trigger` and `submit-trigger` routes sign and send a plain `deposit`, which has
// no quote and no minimum. A protected swap deployment never takes one (#1399).
// docs/design/2026-12-28-quote-approval.md, "Old routes (#1399)".

const OUT_OF_DATE = "This payment page is out of date. Reload the page before you pay";

/** From the database row only, never an RPC call. A `refused` deployment takes no payment at all. */
export function takesPlainDeposit(deployment: Deployment): boolean {
  const { kind } = recogniseSwapSnapshots(deployment);
  return kind !== "candidate" && kind !== "refused";
}

export function assertTakesPlainDeposit(deployment: Deployment): void {
  if (!takesPlainDeposit(deployment))
    throw new AppError("VALIDATION", `${OUT_OF_DATE}. This request signed and sent nothing.`);
}

/**
 * `null` when the deployment takes plain deposits. Otherwise nothing is ever sent: the answer is
 * the status of a transaction already submitted here, because refusing that one would invite a
 * second payment, and every other transaction is refused.
 */
export async function submittedBeforeProtection(
  deployment: Deployment,
  signedXdr: string,
): Promise<TransactionStatus | null> {
  if (takesPlainDeposit(deployment)) return null;
  const txHash = parseControlTransaction(signedXdr).hash().toString("hex");
  if (!(await wasSubmittedHere(deployment, txHash)))
    throw new AppError(
      "VALIDATION",
      `${OUT_OF_DATE}. This request sent nothing. If you already sent it yourself, check transaction ${txHash} before paying again.`,
    );
  // As in `submitSwapPayment()`: public lookups do not use up the deployment's allowance.
  return getTransactionStatus(deployment, txHash, `public-swap:${txHash}`);
}
