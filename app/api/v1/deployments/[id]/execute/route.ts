import { NextResponse } from "next/server";
import { withInteractiveRpcBudget } from "@/lib/stellar/interactive-rpc-budget";
import { audit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { assertAmountMatchesFlow } from "@/lib/stellar/assert-inbound-amount";
import { env, stellarPassphrase } from "@/lib/env";
import { v1Route } from "@/lib/api/v1/handler";
import { V1_RATE_LIMITS } from "@/lib/api/v1/limits";
import { envelopeExpiresAt, resolveExecutablePipeline } from "@/lib/api/v1/execute";
import { ExecutePrepareSchema, type ExecutePrepared } from "@/lib/api/v1/schema";
import { clientIp } from "@/lib/rate-limit";
import { buildPipelineErrorHint } from "@/lib/stellar/pipeline-error-hint";
import { prepareFailure } from "@/lib/api/v1/prepare-error";
import { prepareTriggerTx } from "@/lib/stellar/trigger";
import { prepareExecutionPayment } from "@/lib/api/v1/execution-payments";
import { executionIdempotencyKey } from "@/lib/api/v1/execution-intent";
import { linkApiTransaction } from "@/lib/api/request-history/context";
import { hasExecutionPolicies } from "@/lib/api/v1/execution-schema";
import { hasConditionalDeploymentDeclaration } from "@/lib/flows/conditional-deployment";
import {
  ConditionalExecutePrepareSchema,
  conditionalExecutionVersion,
} from "@/lib/api/v1/conditional-execution-schema";
import { recogniseSwapSnapshots } from "@/lib/swap-payments/recognition";
import { prepareSwapPayment } from "@/lib/swap-payments/service";
import { prepareConditionalExecutionPayment } from "@/lib/api/v1/conditional-execution-payments";

/**
 * Prepare the unsigned deposit that executes a deposit-triggered flow, or the protected
 * swap payment when the deployment takes one. The caller signs it with the `from` key and
 * posts it to `…/execute/submit`; no key is held here.
 */
export const POST = v1Route(
  { operation: "POST execute", rateLimit: V1_RATE_LIMITS.execute },
  async ({ req, params, token, tokenType, deployment }) =>
    withInteractiveRpcBudget(async () => {
      const version = conditionalExecutionVersion(new URL(req.url).searchParams);
      const body = await req.json().catch(() => {
        throw new AppError("VALIDATION", "Request body must be valid JSON");
      });
      if (version === 2) {
        const input = ConditionalExecutePrepareSchema.parse(body);
        const data = await prepareConditionalExecutionPayment(
          deployment,
          input,
          executionIdempotencyKey(req.headers.get("idempotency-key")),
        );
        linkApiTransaction(data.txHash);
        await audit({
          action: "API_EXECUTE_PREPARED",
          userId: deployment.ownerId,
          ip: clientIp(req),
          metadata: {
            deploymentId: params.id,
            tokenId: token.id,
            tokenType,
            intent: data.intent,
            txHash: data.txHash,
            executionVersion: 2,
          },
        });
        return NextResponse.json({ data });
      }
      if (hasConditionalDeploymentDeclaration(deployment.paramsSnapshot))
        throw new AppError("VALIDATION", "Conditional execution requires explicit version2 opt-in");
      const input = ExecutePrepareSchema.parse(body);
      const { nodes, triggerAddress } = resolveExecutablePipeline(deployment);

      if (hasExecutionPolicies(deployment.graphSnapshot)) {
        const data = await prepareExecutionPayment(
          deployment,
          input,
          executionIdempotencyKey(req.headers.get("idempotency-key")),
        );
        linkApiTransaction(data.txHash!);
        await audit({
          action: "API_EXECUTE_PREPARED",
          userId: deployment.ownerId,
          ip: clientIp(req),
          metadata: {
            deploymentId: params.id,
            tokenId: token.id,
            tokenType,
            intent: data.intent,
            txHash: data.txHash,
          },
        });
        return NextResponse.json({ data });
      }
      if (input.arguments !== undefined)
        throw new AppError("VALIDATION", "Legacy deployments do not accept execution arguments", {
          arguments: ["This deployment has no execution input capability"],
        });

      const recognition = recogniseSwapSnapshots(deployment);
      if (recognition.kind === "candidate" || recognition.kind === "refused") {
        const { prepared: data } = await prepareSwapPayment({
          deployment,
          recognition,
          payer: input.from,
          amountStroops: input.amount,
          caller: { path: "api", ip: clientIp(req), tokenId: token.id, tokenType },
        });
        return NextResponse.json({ data });
      }

      assertAmountMatchesFlow(deployment.id, deployment.graphSnapshot, input.amount, {
        fixedSplitBatching: true,
      });

      const { xdr } = await prepareTriggerTx({
        contractAddress: triggerAddress,
        amount: input.amount,
        fromAddress: input.from,
        isPipeline: true,
        hint: () => buildPipelineErrorHint(nodes),
      }).catch((err: unknown) => {
        throw prepareFailure(err);
      });

      await audit({
        action: "API_EXECUTE_PREPARED",
        userId: deployment.ownerId,
        ip: clientIp(req),
        metadata: {
          deploymentId: params.id,
          tokenId: token.id,
          tokenType,
          from: input.from,
          amount: input.amount,
        },
      });

      const data: ExecutePrepared = {
        xdr,
        networkPassphrase: stellarPassphrase(),
        network: env().STELLAR_NETWORK,
        expiresAt: envelopeExpiresAt(xdr),
      };
      return NextResponse.json({ data });
    }),
);
