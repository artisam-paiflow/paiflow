import { NextResponse } from "next/server";
import { ExecuteSubmitQuerySchema } from "@/lib/api/v1/schema";
import { deploymentServiceRoute } from "@/lib/deployments/service-route";
import { withInteractiveRpcBudget } from "@/lib/stellar/interactive-rpc-budget";
import { loadAppSwapDeployment, readAppSwapBody } from "@/lib/swap-payments/app-request";
import { SwapSubmitRequestSchema } from "@/lib/swap-payments/schema";
import { submitSwapPayment } from "@/lib/swap-payments/service";

/** Send the exact transaction `…/prepare` returned, signed by its payer, or report the one
 * already sent. */
export const POST = deploymentServiceRoute<{ id: string }>(
  (req, ctx) =>
    withInteractiveRpcBudget(async () => {
      const { id } = await ctx.params;
      const input = SwapSubmitRequestSchema.parse(await readAppSwapBody(req, id, "submit"));
      const { wait } = ExecuteSubmitQuerySchema.parse({
        wait: new URL(req.url).searchParams.get("wait") ?? undefined,
      });
      const data = await submitSwapPayment({
        ...(await loadAppSwapDeployment(req, id)),
        signedXdr: input.signedXdr,
        wait,
      });
      return NextResponse.json({ data });
    }),
  "public",
);
