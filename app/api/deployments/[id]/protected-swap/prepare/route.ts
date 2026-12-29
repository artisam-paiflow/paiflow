import { NextResponse } from "next/server";
import { deploymentServiceRoute } from "@/lib/deployments/service-route";
import { withInteractiveRpcBudget } from "@/lib/stellar/interactive-rpc-budget";
import { loadAppSwapDeployment, readAppSwapBody } from "@/lib/swap-payments/app-request";
import { SwapPrepareRequestSchema, type SwapPrepareResponse } from "@/lib/swap-payments/schema";
import { prepareSwapPayment } from "@/lib/swap-payments/service";
import { swapPaymentTerms } from "@/lib/swap-payments/terms";

/** Quote and prepare one protected swap payment, for its payer to approve, sign and post to
 * `…/submit`. docs/design/2026-12-28-quote-approval.md, "The app's prepare response". */
export const POST = deploymentServiceRoute<{ id: string }>((req, ctx) => {
  // Before any work: the page subtracts the time since it asked, which includes that work.
  const serverTime = new Date().toISOString();
  return withInteractiveRpcBudget(async () => {
    const { id } = await ctx.params;
    const input = SwapPrepareRequestSchema.parse(await readAppSwapBody(req, id, "prepare"));
    const { prepared, intent } = await prepareSwapPayment({
      ...(await loadAppSwapDeployment(req, id)),
      payer: input.userAddress,
      amountStroops: input.amount,
    });
    const data: SwapPrepareResponse = {
      ...prepared,
      serverTime,
      terms: swapPaymentTerms(intent),
    };
    return NextResponse.json({ data });
  });
}, "public");
