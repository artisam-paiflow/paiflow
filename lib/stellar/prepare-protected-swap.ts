import "server-only";
import {
  BASE_FEE,
  Contract,
  SorobanDataBuilder,
  TransactionBuilder,
  rpc,
  type Account,
  type Transaction,
} from "@stellar/stellar-sdk";
import { stellarPassphrase } from "@/lib/env";
import { AppError } from "@/lib/errors";
import type { SwapIntent } from "@/lib/swap-payments/schema";
import { SWAP_INSTRUCTION_HEADROOM, declaredResourceFee } from "@/lib/swap-payments/terms";
import { sorobanRpc } from "./client";
import { depositSimulationFailure } from "./deposit-simulation-error";
import { PROTECTED_SWAP_METHOD, protectedSwapArgs } from "./protected-swap-call";
import { observeRpcPhase } from "./rpc-phase";
import type { SorobanErrorHint } from "./soroban-errors";

/** Explains a revert anywhere in the flow. From the intent alone, so it costs no RPC call. */
export function protectedSwapErrorHint(intent: SwapIntent): SorobanErrorHint {
  return {
    addressMap: {
      [intent.trigger.contract]: "deposit_trigger",
      [intent.swapper.contract]: "swapper",
      [intent.pay.contract]: "payer",
      [intent.quote.router]: "soroswap_router",
      [intent.asset]: "stellar_asset",
      [intent.assetOut]: "stellar_asset",
    },
    assetLabels: { [intent.asset]: "XLM", [intent.assetOut]: "USDC" },
  };
}

/** A complete answer. The SDK reads one with no transaction data as a call that needs
 * nothing, so an empty footprint is never taken at its word. */
export function isUsableSwapSimulation(
  simulation: rpc.Api.SimulateTransactionResponse,
): simulation is rpc.Api.SimulateTransactionSuccessResponse {
  return (
    rpc.Api.isSimulationSuccess(simulation) &&
    simulation.result !== undefined &&
    /^[1-9]\d*$/.test(simulation.minResourceFee) &&
    simulation.transactionData.getReadOnly().length > 0
  );
}

/**
 * Build the unsigned `execute_swap_v1` transaction for an intent. The payer is source,
 * signer and fee payer; no key ever enters this service. The caller verifies the result
 * against the intent before returning it for signing.
 */
export async function buildProtectedSwapTransaction(
  intent: SwapIntent,
  source: Account,
): Promise<Transaction> {
  if (source.accountId() !== intent.payer)
    throw new AppError("VALIDATION", "Payment source must match its payer");
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: stellarPassphrase(),
  })
    .addOperation(
      new Contract(intent.trigger.contract).call(
        PROTECTED_SWAP_METHOD,
        ...Object.values(protectedSwapArgs(intent)),
      ),
    )
    .setTimebounds(0, Number(intent.maxTime))
    .build();
  let simulation: rpc.Api.SimulateTransactionResponse;
  try {
    simulation = await observeRpcPhase("swap.preparation", intent.deploymentId, () =>
      sorobanRpc().simulateTransaction(tx, { cpuInstructions: SWAP_INSTRUCTION_HEADROOM }),
    );
  } catch {
    // observeRpcPhase has logged the category; upstream detail never reaches the caller.
    throw new AppError("UPSTREAM_RPC", "Swap payment simulation unavailable. Please try again.");
  }
  if (rpc.Api.isSimulationError(simulation))
    throw depositSimulationFailure(simulation, protectedSwapErrorHint(intent), intent.payer);
  if (rpc.Api.isSimulationRestore(simulation))
    throw new AppError(
      "UPSTREAM_RPC",
      "This swap payment needs archived ledger entries restored first, so it cannot be prepared.",
    );
  if (!isUsableSwapSimulation(simulation)) throw unusable();
  try {
    // The transaction's fee becomes BASE_FEE plus the resource fee in this data.
    const transactionData = new SorobanDataBuilder(
      simulation.transactionData.build(),
    ).setResourceFee(declaredResourceFee(simulation.minResourceFee));
    return rpc.assembleTransaction(tx, { ...simulation, transactionData }).build();
  } catch {
    // Only a fee the transaction format cannot hold (32 bits) gets here.
    throw unusable();
  }
}

const unusable = () =>
  new AppError(
    "UPSTREAM_RPC",
    "Swap payment simulation returned no usable result. Please try again.",
  );
