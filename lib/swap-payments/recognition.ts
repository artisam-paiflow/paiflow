import "server-only";
import type { Deployment } from "@prisma/client";
import { z } from "zod";
import { hasExecutionPolicies } from "@/lib/api/v1/execution-schema";
import { soroswapRouterAddress } from "@/lib/env";
import { hasConditionalDeploymentDeclaration } from "@/lib/flows/conditional-deployment";
import { ContractAddressSchema, WalletAddressSchema } from "@/lib/flows/field-policies";
import { TOTAL_BPS } from "@/lib/flows/primitives";
import { FlowGraphSchema, pctToBps, type Asset, type FlowNode } from "@/lib/flows/schema";
import { pipelineNodesOfKind } from "@/lib/pipeline-snapshot";
import { assetContractId } from "@/lib/stellar/assets";
import { PROTECTED_SWAP_WASM_HASHES } from "@/lib/stellar/protected-swap-artifacts";
import {
  readProtectedSwapState,
  type OnChainNextStep,
  type ProtectedSwapState,
} from "@/lib/stellar/protected-swap-state";
import { storedTriggerBuild } from "@/lib/stellar/trigger-build";
import type { SwapIntent } from "./schema";
import { checkFailedMessage } from "./verification";

// Does this deployment take the protected swap path? The rows named below are those of the
// decision table in docs/design/2026-12-21-verified-swap-payments.md ("Recognition").

type SwapDeployment = Pick<
  Deployment,
  "id" | "graphSnapshot" | "paramsSnapshot" | "pipelineSnapshot" | "unsignedXdr"
>;

/** The deployment takes no payment on this path, and never falls back to plain `deposit`. */
export type SwapPaymentRefusal = {
  kind: "refused";
  check: "wiring" | "recipient";
  message: string;
};

type PaySettings = Pick<SwapIntent["pay"], "recipient" | "amountStroops" | "percentageBps">;

/** The protected shape on the protected trigger build, still to be confirmed on the ledger. */
export type SwapCandidate = {
  deploymentId: string;
  trigger: SwapIntent["trigger"];
  swapper: SwapIntent["swapper"];
  payer: SwapIntent["trigger"];
  /** What the snapshots say the contracts were built with; `null` when the graph and the
   * constructor parameters are unreadable or disagree, which matches nothing on-chain. */
  expected: { slippageBps: number | null; pay: PaySettings | null };
};

/** Everything a swap intent takes from the deployment, as read from the ledger. */
export type ProtectedSwapDeployment = Pick<
  SwapIntent,
  "trigger" | "swapper" | "pay" | "asset" | "assetOut" | "stateLedger" | "codeHashes"
> & {
  router: string;
  /** The swapper's own setting, before the floor's cap. */
  slippageBps: number;
};

export type SwapSnapshotRecognition =
  | { kind: "conditional" }
  | { kind: "policy" }
  | { kind: "legacy" }
  | SwapPaymentRefusal
  | { kind: "candidate"; candidate: SwapCandidate };

export type SwapPaymentRecognition =
  | Exclude<SwapSnapshotRecognition, { kind: "candidate" }>
  | { kind: "protected"; deployment: ProtectedSwapDeployment };

function refused(check: SwapPaymentRefusal["check"], detail: string): SwapPaymentRefusal {
  return { kind: "refused", check, message: checkFailedMessage(check, detail) };
}

const xlm = () => assetContractId({ kind: "native" });
const usdc = () => assetContractId({ kind: "known", symbol: "USDC" });

function isAsset(asset: Asset, contractId: string): boolean {
  try {
    return assetContractId(asset) === contractId;
  } catch {
    return false; // A custom asset with a placeholder issuer has no contract.
  }
}

type NodeOf<T extends FlowNode["type"]> = Extract<FlowNode, { type: T }>;

/** Exactly Receive XLM -> Swap (XLM -> USDC) -> Pay, with nothing after Pay. */
function protectedShape(graphSnapshot: unknown) {
  const parsed = FlowGraphSchema.safeParse(graphSnapshot);
  if (!parsed.success) return null;
  const { nodes, edges } = parsed.data;
  if (nodes.length !== 3 || edges.length !== 2) return null;
  const receive = nodes.find((node): node is NodeOf<"on_receive"> => node.type === "on_receive");
  const swap = nodes.find((node): node is NodeOf<"swap"> => node.type === "swap");
  const pay = nodes.find((node): node is NodeOf<"pay"> => node.type === "pay");
  if (!receive || !swap || !pay) return null;
  const linked = (source: string, target: string) =>
    edges.some(
      (edge) => edge.source === source && edge.target === target && edge.sourceHandle === undefined,
    );
  // Two edges in all, so these two leave none out of Pay.
  if (!linked(receive.id, swap.id) || !linked(swap.id, pay.id)) return null;
  if (
    !isAsset(receive.config.asset, xlm()) ||
    !isAsset(swap.config.assetIn, xlm()) ||
    !isAsset(swap.config.assetOut, usdc())
  )
    return null;
  return { receive, swap, pay };
}

const ParamsSnapshotSchema = z.array(z.object({ nodeId: z.string(), params: z.unknown() }));
const SwapperParamsSchema = z.object({
  kind: z.literal("swapper"),
  slippageBps: z.number().int(),
});
const PayerParamsSchema = z.object({
  kind: z.literal("payer"),
  recipient: WalletAddressSchema,
  amountStroops: z.string().regex(/^\d+$/),
  percentageBps: z.number().int().default(0),
});

/** A node's constructor parameters, as `flowToPipeline` wrote them at preparation. */
function nodeParams(paramsSnapshot: unknown, nodeId: string): unknown {
  const nodes = ParamsSnapshotSchema.safeParse(paramsSnapshot);
  const matches = nodes.success ? nodes.data.filter((node) => node.nodeId === nodeId) : [];
  return matches.length === 1 ? matches[0]!.params : undefined;
}

function expectedSlippage(paramsSnapshot: unknown, swap: NodeOf<"swap">): number | null {
  const params = SwapperParamsSchema.safeParse(nodeParams(paramsSnapshot, swap.id));
  return params.success && params.data.slippageBps === swap.config.slippageBps
    ? params.data.slippageBps
    : null;
}

function expectedPay(paramsSnapshot: unknown, { id, config }: NodeOf<"pay">): PaySettings | null {
  const params = PayerParamsSchema.safeParse(nodeParams(paramsSnapshot, id));
  if (!params.success) return null;
  const { recipient, percentageBps } = params.data;
  const amount = BigInt(params.data.amountStroops);
  // The graph's settings in the encoding of `flowToPipeline` (lib/flows/to-params.ts).
  const isPercentage = config.fullAmount || config.mode === "percentage";
  const graphBps = config.fullAmount
    ? TOTAL_BPS
    : isPercentage
      ? pctToBps(config.percentage ?? 0)
      : 0;
  const graphAmount = isPercentage ? 0n : BigInt(config.amountStroops ?? "0");
  if (
    recipient !== config.recipient ||
    percentageBps !== graphBps ||
    amount !== graphAmount ||
    (amount === 0n) === (percentageBps === 0)
  )
    return null;
  return { recipient, amountStroops: amount.toString(), percentageBps };
}

/** The deployed contract of each step: three snapshot entries, one per graph node. */
function pipelineContracts(
  pipelineSnapshot: unknown,
  { receive, swap, pay }: NonNullable<ReturnType<typeof protectedShape>>,
) {
  if (!Array.isArray(pipelineSnapshot) || pipelineSnapshot.length !== 3) return null;
  const contract = (kind: "DEPOSIT_TRIGGER" | "SWAPPER" | "PAYER", nodeId: string) => {
    const nodes = pipelineNodesOfKind(pipelineSnapshot, kind);
    if (nodes.length !== 1 || nodes[0]!.nodeId !== nodeId) return null;
    const address = ContractAddressSchema.safeParse(nodes[0]!.contractAddress);
    return address.success ? { nodeId, contract: address.data } : null;
  };
  const trigger = contract("DEPOSIT_TRIGGER", receive.id);
  const swapper = contract("SWAPPER", swap.id);
  const payer = contract("PAYER", pay.id);
  if (!trigger || !swapper || !payer) return null;
  if (new Set([trigger.contract, swapper.contract, payer.contract]).size !== 3) return null;
  return { trigger, swapper, payer };
}

/** Rows 1-5: from the database row only, never an RPC call. */
export function recogniseSwapSnapshots(deployment: SwapDeployment): SwapSnapshotRecognition {
  if (hasConditionalDeploymentDeclaration(deployment.paramsSnapshot))
    return { kind: "conditional" };
  if (hasExecutionPolicies(deployment.graphSnapshot)) return { kind: "policy" };
  const shape = protectedShape(deployment.graphSnapshot);
  if (!shape) return { kind: "legacy" };
  if (storedTriggerBuild(deployment) !== PROTECTED_SWAP_WASM_HASHES.trigger)
    return { kind: "legacy" };
  const contracts = pipelineContracts(deployment.pipelineSnapshot, shape);
  if (!contracts)
    return refused("wiring", "the deployment record does not match its flow's three steps");
  return {
    kind: "candidate",
    candidate: {
      deploymentId: deployment.id,
      ...contracts,
      expected: {
        slippageBps: expectedSlippage(deployment.paramsSnapshot, shape.swap),
        pay: expectedPay(deployment.paramsSnapshot, shape.pay),
      },
    },
  };
}

/** The constructor writes each next step's `data` as the empty string. */
function isOnlyStep(steps: OnChainNextStep[] | null, contract: string): boolean {
  return steps?.length === 1 && steps[0]!.address === contract && steps[0]!.data === "";
}

/** Rows 7-9: the ledger's answer against the snapshots, wiring before recipient. */
export function checkSwapCandidate(
  candidate: SwapCandidate,
  state: ProtectedSwapState,
): SwapPaymentRefusal | { kind: "protected"; deployment: ProtectedSwapDeployment } {
  const { trigger, swapper, payer, expected } = candidate;
  const asset = xlm();
  const assetOut = usdc();
  const router = soroswapRouterAddress();
  const { slippageBps, pay } = expected;

  for (const role of ["trigger", "swapper", "payer"] as const)
    if (state.codeHashes[role] !== PROTECTED_SWAP_WASM_HASHES[role])
      return refused("wiring", `the ${role} contract does not run the trusted code`);
  if (state.trigger.asset !== asset) return refused("wiring", "the trigger does not take XLM");
  if (!isOnlyStep(state.trigger.nextSteps, swapper.contract))
    return refused("wiring", "the trigger does not pay only this deployment's swapper");
  if (state.swapper.assetIn !== asset) return refused("wiring", "the swapper does not take XLM");
  if (state.swapper.assetOut !== assetOut)
    return refused("wiring", "the swapper does not buy USDC");
  if (slippageBps === null || state.swapper.slippageBps !== slippageBps)
    return refused("wiring", "the swapper's slippage differs from the deployed configuration");
  if (!router || state.swapper.router !== router)
    return refused("wiring", "the swapper does not use this environment's Soroswap router");
  if (state.swapper.parentNode !== trigger.contract)
    return refused("wiring", "the swapper's parent is not this deployment's trigger");
  if (!isOnlyStep(state.swapper.nextSteps, payer.contract))
    return refused("wiring", "the swapper does not pay only this deployment's Pay step");
  if (state.payer.asset !== assetOut) return refused("wiring", "the Pay step does not pay USDC");
  if (state.payer.parentNode !== swapper.contract)
    return refused("wiring", "the Pay step's parent is not this deployment's swapper");
  if (state.payer.nextSteps?.length !== 0)
    return refused("wiring", "the Pay step is not the last step");

  if (!pay) return refused("recipient", "the deployed configuration of the Pay step is unclear");
  if (state.payer.recipient !== pay.recipient)
    return refused("recipient", "the recipient differs from the deployed configuration");
  if (state.payer.amountStroops !== pay.amountStroops)
    return refused("recipient", "the Pay amount differs from the deployed configuration");
  if (state.payer.percentageBps !== pay.percentageBps)
    return refused("recipient", "the Pay percentage differs from the deployed configuration");

  return {
    kind: "protected",
    deployment: {
      trigger,
      swapper,
      pay: { ...payer, ...pay },
      asset,
      assetOut,
      router,
      slippageBps,
      stateLedger: state.stateLedger,
      codeHashes: state.codeHashes,
    },
  };
}

/** Row 6: one ledger read. An RPC failure throws `UPSTREAM_RPC`; it is never legacy. */
export function readSwapCandidate(candidate: SwapCandidate): Promise<ProtectedSwapState> {
  return readProtectedSwapState(candidate.deploymentId, {
    trigger: candidate.trigger.contract,
    swapper: candidate.swapper.contract,
    payer: candidate.payer.contract,
  });
}

/** Rows 6-9. */
export async function confirmSwapCandidate(candidate: SwapCandidate) {
  return checkSwapCandidate(candidate, await readSwapCandidate(candidate));
}

/** The whole decision table. */
export async function recogniseSwapPayment(
  deployment: SwapDeployment,
): Promise<SwapPaymentRecognition> {
  const recognition = recogniseSwapSnapshots(deployment);
  return recognition.kind === "candidate"
    ? confirmSwapCandidate(recognition.candidate)
    : recognition;
}
