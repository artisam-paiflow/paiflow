import { NextRequest } from "next/server";
import { z } from "zod";
import QRCode from "qrcode";
import { deploymentServiceRoute } from "@/lib/deployments/service-route";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { sep7PaymentUri } from "@/lib/stellar/sep7";
import { prepareDistributeTx, prepareDepositInvocation } from "@/lib/stellar/invoke";
import { buildPipelineErrorHint } from "@/lib/stellar/pipeline-error-hint";
import { FlowGraphSchema, isTrigger, migrateFlowGraph } from "@/lib/flows/schema";
import { inboundRequirement } from "@/lib/flows/inbound-amount";
import { formatStroops } from "@/lib/utils";
import { withInteractiveRpcBudget } from "@/lib/stellar/interactive-rpc-budget";
import { hasConditionalDeploymentDeclaration } from "@/lib/flows/conditional-deployment";
import { takesPlainDeposit } from "@/lib/swap-payments/plain-deposit";

const Query = z.object({
  size: z.coerce.number().int().min(64).max(1024).default(256),
  format: z.enum(["svg", "png"]).default("svg"),
  action: z.enum(["pay", "invoke", "trigger", "allowance"]).default("pay"),
  amount: z.string().regex(/^\d+$/).optional(),
});

async function GETHandler(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return new Response("Unauthorized", { status: 401 });
  const { id } = await ctx.params;
  const q = Query.parse(Object.fromEntries(new URL(req.url).searchParams));
  const d = await db.deployment.findFirst({
    where: { id, ownerId: session.id },
    include: { flow: { select: { templateKind: true } } },
  });
  if (!d || !d.contractAddress) return new Response("Not ready", { status: 404 });
  if (
    hasConditionalDeploymentDeclaration(d.paramsSnapshot) ||
    hasConditionalDeploymentDeclaration(d.graphSnapshot)
  )
    return new Response("Use the hosted payment page to review conditional payments", {
      status: 422,
    });

  const pipeline = d.pipelineSnapshot as Array<{
    nodeId: string;
    contractAddress: string;
    templateKind: string;
  }> | null;
  const isPipeline = pipeline?.[0]?.templateKind === "DEPOSIT_TRIGGER";

  const graph = FlowGraphSchema.safeParse(migrateFlowGraph(d.graphSnapshot));
  const trigger = graph.success ? graph.data.nodes.find(isTrigger) : null;
  const isWebhookLike = trigger?.type === "webhook" || trigger?.type === "web2_webhook";

  let uri: string;
  if (q.action === "trigger") {
    if (
      !isPipeline &&
      !isWebhookLike &&
      d.flow.templateKind !== "SPLITTER" &&
      d.flow.templateKind !== "STREAMER" &&
      d.flow.templateKind !== "SUBSCRIPTION"
    ) {
      return new Response(
        "Trigger QR only available for splitter, webhook, streamer, or subscription deployments",
        {
          status: 400,
        },
      );
    }
    if (d.status !== "CONFIRMED") {
      return new Response("Contract not yet confirmed", { status: 400 });
    }
    if (!d.contractAddress) {
      return new Response("Contract address not available", { status: 400 });
    }
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
    if (d.flow.templateKind === "SUBSCRIPTION") {
      uri = `${appUrl}/allowance/${d.id}`;
    } else {
      // What the flow itself requires beats `distributeAmountStroops`, which an
      // owner sets by hand and nothing reconciles against the graph. The
      // trigger page reads `?amount=` as a display amount, not stroops.
      const requirement = graph.success ? inboundRequirement(graph.data) : null;
      const prefill =
        requirement && requirement.kind !== "variable"
          ? requirement.stroops
          : (d.distributeAmountStroops ?? null);
      uri = prefill
        ? `${appUrl}/trigger/${d.id}?amount=${formatStroops(prefill)}`
        : `${appUrl}/trigger/${d.id}`;
    }
  } else if (q.action === "allowance") {
    if (d.flow.templateKind !== "SUBSCRIPTION") {
      return new Response("Allowance QR only available for subscription deployments", {
        status: 400,
      });
    }
    if (d.status !== "CONFIRMED") {
      return new Response("Contract not yet confirmed", { status: 400 });
    }
    if (!d.contractAddress) {
      return new Response("Contract address not available", { status: 400 });
    }
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
    uri = `${appUrl}/allowance/${d.id}`;
  } else if (q.action === "invoke") {
    if (!isPipeline && d.flow.templateKind !== "SPLITTER") {
      return new Response("Invoke QR only available for splitter deployments", { status: 400 });
    }
    if (d.status !== "CONFIRMED") {
      return new Response("Contract not yet confirmed", { status: 400 });
    }
    // The link holds a plain deposit, which has no approved quote and no minimum (#1399).
    if (!takesPlainDeposit(d)) {
      return new Response("Use the payment page to pay this deployment, not an invoke link", {
        status: 422,
      });
    }
    const amount = q.amount ?? d.distributeAmountStroops;
    if (!amount) {
      return new Response("Amount required for invoke action", { status: 400 });
    }
    if (!d.sourceAccount) {
      return new Response("Source account not available", { status: 400 });
    }
    if (isPipeline) {
      const { xdr } = await prepareDepositInvocation({
        contractAddress: d.contractAddress,
        amount,
        invokerAddress: d.sourceAccount,
        // Same on-chain path as the trigger route, so it needs the same map:
        // without it a Soroswap revert here renders as a bare error code.
        hint: await buildPipelineErrorHint(pipeline),
      });
      uri = `web+stellar:tx?xdr=${encodeURIComponent(xdr)}`;
    } else {
      const { xdr } = await prepareDistributeTx({
        contractAddress: d.contractAddress,
        amount,
        sourceAccount: d.sourceAccount,
      });
      uri = `web+stellar:tx?xdr=${encodeURIComponent(xdr)}`;
    }
  } else {
    const graph = FlowGraphSchema.safeParse(d.graphSnapshot);
    const trigger = graph.success ? graph.data.nodes.find(isTrigger) : null;
    const asset =
      trigger && "asset" in trigger.config ? trigger.config.asset : ({ kind: "native" } as const);
    uri = sep7PaymentUri({ destination: d.contractAddress, asset });
  }

  if (q.format === "svg") {
    const svg = await QRCode.toString(uri, {
      type: "svg",
      width: q.size,
      margin: 1,
      color: { dark: "#000000", light: "#ffffff" },
    });
    return new Response(svg, {
      headers: {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "private, max-age=60",
      },
    });
  }
  const png = await QRCode.toBuffer(uri, {
    type: "png",
    width: q.size,
    margin: 1,
  });
  return new Response(new Uint8Array(png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=60",
    },
  });
}

export const GET = deploymentServiceRoute(
  (req, ctx) => withInteractiveRpcBudget(() => GETHandler(req, ctx)),
  "owner",
);
