import { notFound } from "next/navigation";
import Link from "next/link";
import { TemplateKind } from "@prisma/client";
import { requirePageSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { type Asset, type FlowGraph, assetLabel } from "@/lib/flows/schema";
import { validateFlow } from "@/lib/flows/validate";
import { OrdinaryFlowGraphSchema, isConditionalCanvas } from "@/lib/flows/ordinary-schema";
import { validateOrdinaryFlow } from "@/lib/flows/ordinary-flow";
import { conditionalArtifactAvailability } from "@/lib/flows/conditional-canvas";
import { flowToEnglish } from "@/lib/flows/english";
import { deployPreviewFromGraph } from "@/lib/flows/deploy-preview";
import { TEMPLATE_LABELS } from "@/lib/flows/template-labels";
import { payoutRecipients } from "@/lib/flows/payout-recipients";
import { checkPayoutTrustlines } from "@/lib/stellar/trustline-check";
import { env } from "@/lib/env";
import { serverFeatures } from "@/lib/features";
import { getConditionalWasmHashes } from "@/lib/stellar/conditional-artifact-config";
import { getWasmHash } from "@/lib/stellar/config";
import Topbar from "@/components/app/topbar";
import DeployReview from "@/components/deploy/deploy-review";
import {
  executionArtifactsFromHashes,
  executionDeploymentAvailable,
  EXECUTION_ARTIFACTS_UNAVAILABLE,
} from "@/components/builder/field-policy.utils";
import { FieldPolicyNotice } from "@/components/builder/field-policy-notice";
export const dynamic = "force-dynamic";
export default async function DeployReviewPage({
  params,
}: {
  params: Promise<{
    flowId: string;
  }>;
}) {
  const user = await requirePageSession();
  const { flowId } = await params;
  const flow = await db.flow.findFirst({ where: { id: flowId, ownerId: user.id } });
  if (!flow) notFound();
  const graph = OrdinaryFlowGraphSchema.safeParse(flow.graph);
  const hashes =
    graph.success && !isConditionalCanvas(graph.data) && graph.data.fieldPolicies !== undefined
      ? new Map(
          await Promise.all(
            [
              TemplateKind.DEPOSIT_TRIGGER,
              TemplateKind.PAYER,
              TemplateKind.SPLITTER,
              TemplateKind.ROUTER,
            ].map(async (kind) => [kind, (await getWasmHash(kind)) ?? ""] as const),
          ),
        )
      : new Map<string, string>();
  const conditionalGraph = graph.success && isConditionalCanvas(graph.data);
  const conditionalHashes = conditionalGraph
    ? await getConditionalWasmHashes().catch(() => new Map<TemplateKind, string>())
    : new Map<TemplateKind, string>();
  const executionAvailable =
    graph.success &&
    (isConditionalCanvas(graph.data)
      ? conditionalArtifactAvailability(graph.data, Object.fromEntries(conditionalHashes)).available
      : executionDeploymentAvailable(graph.data, executionArtifactsFromHashes(hashes)));
  const validation = graph.success
    ? isConditionalCanvas(graph.data)
      ? validateOrdinaryFlow(graph.data)
      : validateFlow(graph.data, { features: serverFeatures(), ignoreOwnerEmail: true })
    : null;
  const english = graph.success ? flowToEnglish(graph.data) : "(invalid graph)";
  const pipeline = validation?.ok && "pipeline" in validation ? validation.pipeline : null;
  // Not awaited: the Horizon lookups stream into the review behind a Suspense
  // boundary, so a slow Horizon never holds up the page (#574).
  const trustlineCheck =
    validation?.ok && graph.success && !isConditionalCanvas(graph.data)
      ? checkPayoutTrustlines(payoutRecipients(graph.data))
      : undefined;
  let streamerPreview: {
    totalStroops: string;
    perPeriodStroops: string;
    durationSecs: number;
    intervalLabel: string;
    startDate: string;
    endDate: string;
    asset: Asset;
  } | null = null;
  // One per swap node: nothing caps a flow at a single swap, and a chained
  // swap -> swap would otherwise show a quote for the first leg only.
  const swapPreviews = graph.success
    ? graph.data.nodes
        .filter(
          (
            n,
          ): n is Extract<
            FlowGraph["nodes"][number],
            {
              type: "swap";
            }
          > => n.type === "swap",
        )
        .map((n) => ({
          id: n.id,
          assetIn: n.config.assetIn,
          assetOut: n.config.assetOut,
          slippageBps: n.config.slippageBps,
        }))
    : [];
  const isSubscriptionTrigger =
    graph.success && graph.data.nodes.some((n) => n.type === "subscription");
  if (pipeline && graph.success && !isConditionalCanvas(graph.data)) {
    const sp = deployPreviewFromGraph(graph.data!);
    if (sp) {
      const triggerNode = graph.data!.nodes.find(
        (n) => n.type === "on_schedule" || n.type === "subscription",
      ) as
        | {
            type: "on_schedule" | "subscription";
            config: {
              intervalAmount?: number;
              intervalUnit?: string;
              interval?: string;
            };
          }
        | undefined;
      const intervalAmount = triggerNode?.config.intervalAmount ?? 1;
      const intervalUnit =
        triggerNode?.config.intervalUnit ?? triggerNode?.config.interval ?? "hour";
      const intervalLabel =
        intervalAmount === 1 ? `every ${intervalUnit}` : `every ${intervalAmount} ${intervalUnit}s`;
      const action = graph.data!.nodes.find(
        (n) => n.type === "pay" || n.type === "split" || n.type === "swap" || n.type === "yield",
      );
      const asset: Asset =
        action?.type === "swap"
          ? action.config.assetIn
          : (action?.config.asset ?? { kind: "native" });
      // Prefer the preview's per-period amount, but fall back to summing the
      // action's fixed recipients so fixed-split previews never show 0 when
      // the recipients have real fixed amounts.
      const previewPerPeriod =
        "amountPerPeriodStroops" in sp
          ? sp.amountPerPeriodStroops
          : "amountPerIntervalStroops" in sp
            ? sp.amountPerIntervalStroops
            : "0";
      const actionPerPeriod =
        action?.type === "split"
          ? action.config.recipients
              .filter((r) => r.mode === "fixed")
              .reduce((sum, r) => sum + BigInt(r.amountStroops || "0"), 0n)
              .toString()
          : action?.type === "pay"
            ? (action.config.amountStroops ?? "0")
            : "0";
      const perPeriodStroops = previewPerPeriod !== "0" ? previewPerPeriod : actionPerPeriod;
      streamerPreview = {
        totalStroops: sp.totalStroops,
        perPeriodStroops: perPeriodStroops,
        durationSecs: sp.durationSecs,
        intervalLabel,
        startDate: new Date(sp.startTs * 1000).toISOString(),
        endDate: new Date(sp.endTs * 1000).toISOString(),
        asset,
      };
    }
  }
  return (
    <>
      <Topbar username={user.username} />
      <main className="px-margin py-lg mx-auto max-w-3xl">
        <Link
          href={`/flows/${flow.id}`}
          className="text-label-sm text-on-surface-variant hover:text-primary inline-flex items-center gap-1 font-mono transition-colors"
        >
          <span className="material-symbols-outlined text-[14px]">arrow_back</span>
          BACK TO CANVAS
        </Link>

        <p className="mt-md text-label-sm text-primary font-mono">/ DEPLOY · REVIEW</p>
        <h1 className="font-display text-on-surface mt-2 text-[40px] leading-[1.1] font-semibold tracking-[-0.02em]">
          Review &amp; deploy.
        </h1>
        <p className="text-body-md text-on-surface-variant mt-3">
          Confirm the English summary below and sign with your wallet.
        </p>

        <section className="glass-panel mt-md p-md rounded-xl">
          <div className="text-label-sm text-primary flex items-center gap-2 font-mono">
            <span className="material-symbols-outlined text-[14px]">subject</span>
            ENGLISH PREVIEW
          </div>
          <p className="text-body-md text-on-surface mt-2 break-words">{english}</p>
          {graph.success && graph.data.fieldPolicies && (
            <div className="mt-3">
              <FieldPolicyNotice available={executionAvailable} />
            </div>
          )}
          {pipeline && pipeline.length > 0 && (
            <div className="mt-md">
              <div className="text-label-sm text-on-surface-variant font-mono">
                PIPELINE ARCHITECTURE
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {pipeline.map((kind, i) => (
                  <span key={`${kind}-${i}`} className="inline-flex items-center gap-1.5">
                    <span className="text-label-sm border-primary/20 bg-primary/10 text-primary inline-flex items-center rounded-md border px-2 py-1 font-mono">
                      {TEMPLATE_LABELS[kind]}
                    </span>
                    {i < pipeline.length - 1 && (
                      <span className="material-symbols-outlined text-on-surface-variant text-[14px]">
                        arrow_forward
                      </span>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>

        {pipeline && pipeline.length > 1 && (
          <section className="glass-panel mt-md p-md rounded-xl">
            <div className="text-label-sm text-primary flex items-center gap-2 font-mono">
              <span className="material-symbols-outlined text-[14px]">dataset</span>
              PIPELINE PREVIEW
            </div>
            <p className="text-body-md text-on-surface-variant mt-2">
              This deployment will create{" "}
              <strong className="text-on-surface">{pipeline.length} contracts</strong> in a single
              transaction:
            </p>
            <ul className="mt-3 space-y-2">
              {pipeline.map((kind, i) => (
                <li key={`${kind}-${i}`} className="flex items-start gap-2">
                  <span className="text-label-sm text-on-surface-variant mt-0.5 font-mono">
                    {i + 1}.
                  </span>
                  <div>
                    <span className="text-label-md text-on-surface font-mono">
                      {TEMPLATE_LABELS[kind]}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {streamerPreview && (
          <section className="mt-4 rounded-xl border border-amber-900 bg-amber-950/20 p-4">
            <div className="text-[10px] font-medium tracking-wide text-amber-400 uppercase">
              {isSubscriptionTrigger ? "Subscription schedule" : "Streamer funding required"}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-4 text-sm">
              <div>
                <div className="text-xs text-zinc-400">
                  {isSubscriptionTrigger ? "Amount per interval" : "Total vest amount"}
                </div>
                <div className="font-mono text-lg text-amber-200">
                  {
                    <>
                      {(Number(streamerPreview.perPeriodStroops) / 10000000).toLocaleString()}{" "}
                      {assetLabel(streamerPreview.asset)}
                    </>
                  }
                </div>
              </div>
              <div>
                <div className="text-xs text-zinc-400">
                  {isSubscriptionTrigger ? "Billing interval" : "Vesting interval"}
                </div>
                <div className="font-mono text-lg text-amber-200">
                  {streamerPreview.intervalLabel}
                </div>
              </div>
              <div>
                <div className="text-xs text-zinc-400">Start</div>
                <div className="text-xs text-zinc-300">{streamerPreview.startDate}</div>
              </div>
              <div>
                <div className="text-xs text-zinc-400">End</div>
                <div className="text-xs text-zinc-300">{streamerPreview.endDate}</div>
              </div>
            </div>
            <p className="mt-3 text-xs text-amber-300">
              {isSubscriptionTrigger ? (
                <>
                  This subscription will pull{" "}
                  <strong>
                    {`${(Number(streamerPreview.perPeriodStroops) / 10000000).toLocaleString()} ${assetLabel(streamerPreview.asset)}`}
                  </strong>{" "}
                  each billing interval from the subscriber. The subscriber must maintain sufficient
                  token allowance for each charge to succeed.
                </>
              ) : (
                <>
                  This contract will vest{" "}
                  <strong>
                    {(Number(streamerPreview.totalStroops) / 10000000).toLocaleString()}{" "}
                    {assetLabel(streamerPreview.asset)}
                  </strong>{" "}
                  over its lifetime. You must top up the contract with sufficient funds for claims
                  to succeed.
                </>
              )}
            </p>
          </section>
        )}

        {validation && !validation.ok && (
          <div className="glass-panel mt-md border-error/40 p-md rounded-xl">
            <div className="text-label-sm text-error flex items-center gap-2 font-mono">
              <span className="material-symbols-outlined text-[14px]">error</span>
              CANNOT DEPLOY · VALIDATION ERRORS
            </div>
            <ul className="text-body-md text-on-surface mt-3 space-y-1.5">
              {validation.errors.map((e, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="text-error mt-1">·</span>
                  <span className="min-w-0 break-words">{e.friendlyMessage}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {validation?.ok && !executionAvailable && !conditionalGraph && (
          <p role="alert" className="text-error mt-md">
            {EXECUTION_ARTIFACTS_UNAVAILABLE}
          </p>
        )}
        {(conditionalGraph || (validation?.ok && executionAvailable)) && (
          <DeployReview
            flowId={flow.id}
            preparationUnavailableReason={
              conditionalGraph
                ? !validation?.ok
                  ? "Resolve the current draft before preparing a new deployment; the original remains recoverable."
                  : !executionAvailable
                    ? EXECUTION_ARTIFACTS_UNAVAILABLE
                    : undefined
                : undefined
            }
            conditional={graph.success && isConditionalCanvas(graph.data)}
            network={env().STELLAR_NETWORK}
            swapPreviews={swapPreviews}
            trustlineCheck={trustlineCheck}
          />
        )}
      </main>
    </>
  );
}
