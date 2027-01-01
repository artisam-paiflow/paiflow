import { z } from "zod";
import { SwapPaymentTermsSchema } from "@/lib/swap-payments/schema";

/**
 * What this tab shows again after a reload. For display only: it never decides whether the payer
 * may pay (`lib/contract-call-pending.ts` does), and it never holds a transaction.
 */
const SwapPaymentSummarySchema = z.object({
  amount: z.string().max(64),
  /** The page's `?amount=` when `amount` was typed, so that a new link is not overridden. */
  link: z.string().nullable(),
  quote: z
    .object({ hash: z.string().regex(/^[a-f0-9]{64}$/), terms: SwapPaymentTermsSchema })
    .optional(),
  result: z.enum(["paid", "failed"]).optional(),
});
export type SwapPaymentSummary = z.infer<typeof SwapPaymentSummarySchema>;

const storageKey = (deploymentId: string, network: string) =>
  `paiflow_swap_payment:${deploymentId}:${network}`;

export function readSwapPaymentSummary(
  deploymentId: string,
  network: string,
): SwapPaymentSummary | null {
  try {
    const raw = sessionStorage.getItem(storageKey(deploymentId, network));
    return raw === null ? null : SwapPaymentSummarySchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveSwapPaymentSummary(
  deploymentId: string,
  network: string,
  summary: SwapPaymentSummary | null,
): void {
  const key = storageKey(deploymentId, network);
  try {
    if (summary)
      sessionStorage.setItem(key, JSON.stringify(SwapPaymentSummarySchema.parse(summary)));
    else sessionStorage.removeItem(key);
  } catch {
    /* The page then shows the transaction hash alone. */
  }
}
