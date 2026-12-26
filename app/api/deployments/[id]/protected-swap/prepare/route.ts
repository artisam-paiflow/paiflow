import { NextResponse } from "next/server";
import { deploymentServiceRoute } from "@/lib/deployments/service-route";
import { withInteractiveRpcBudget } from "@/lib/stellar/interactive-rpc-budget";
import { loadAppSwapDeployment, readAppSwapBody } from "@/lib/swap-payments/app-request";
import { SwapPrepareRequestSchema } from "@/lib/swap-payments/schema";
import { prepareSwapPayment } from "@/lib/swap-payments/service";

/** Quote and prepare one protected swap payment, for its payer to sign and post to `…/submit`. */
export const POST = deploymentServiceRoute<{ id: string }>(
  (req, ctx) =>
    withInteractiveRpcBudget(async () => {
      const { id } = await ctx.params;
      const input = SwapPrepareRequestSchema.parse(await readAppSwapBody(req, id, "prepare"));
      const data = await prepareSwapPayment({
        ...(await loadAppSwapDeployment(req, id)),
        payer: input.userAddress,
        amountStroops: input.amount,
      });
      return NextResponse.json({ data });
    }),
  "public",
);
