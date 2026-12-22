import "server-only";
import { rpc, xdr, type Transaction } from "@stellar/stellar-sdk";
import { AppError } from "@/lib/errors";
import type { SwapIntent } from "@/lib/swap-payments/schema";
import { checkFailed, type VerificationResult } from "@/lib/swap-payments/verification";
import { sorobanRpc } from "./client";
import { depositSimulationFailure } from "./deposit-simulation-error";
import { withInteractiveRpcBudget } from "./interactive-rpc-budget";
import { protectedSwapErrorHint } from "./prepare-protected-swap";
import { observeRpcPhase } from "./rpc-phase";

const keys = (entries: xdr.LedgerKey[]) => entries.map((entry) => entry.toXDR("base64"));

/** Footprint keys, plus those the transaction restores from the archive while it runs. */
function footprint(data: xdr.SorobanTransactionData) {
  const readOnly = keys(data.resources().footprint().readOnly());
  const readWrite = keys(data.resources().footprint().readWrite());
  const archived =
    data.ext().switch() === 1
      ? data
          .ext()
          .resourceExt()
          .archivedSorobanEntries()
          .map((index) => readWrite[index])
      : [];
  return { readOnly, readWrite, archived };
}

/** What the call needs now that the signed transaction does not declare, or `null`. */
function shortfall(
  needed: xdr.SorobanTransactionData,
  declared: xdr.SorobanTransactionData,
): string | null {
  const need = footprint(needed);
  const have = footprint(declared);
  const readable = new Set([...have.readOnly, ...have.readWrite]);
  const writable = new Set(have.readWrite);
  if (
    need.readOnly.some((key) => !readable.has(key)) ||
    need.readWrite.some((key) => !writable.has(key))
  )
    return "it needs ledger entries outside the footprint it declares";
  if (need.archived.some((key) => key === undefined || !have.archived.includes(key)))
    return "it needs archived ledger entries restored first";
  for (const [name, resource] of [
    ["instructions", "instructions"],
    ["disk read bytes", "diskReadBytes"],
    ["write bytes", "writeBytes"],
  ] as const)
    if (needed.resources()[resource]() > declared.resources()[resource]())
      return `it needs more ${name} than it declares`;
  return null;
}

/**
 * Run the signed transaction against current state, exactly as signed: it is never
 * re-assembled. A read, not a guarantee; the contract's own minimum and expiry checks
 * remain the protection. `enforce` makes RPC check the authorization the transaction
 * carries instead of recording a new one.
 *
 * An RPC failure or an unusable answer throws `UPSTREAM_RPC`; it is not a refusal.
 */
export async function simulateSignedSwap(
  tx: Transaction,
  intent: SwapIntent,
): Promise<VerificationResult> {
  let simulation: rpc.Api.SimulateTransactionResponse;
  try {
    simulation = await withInteractiveRpcBudget(() =>
      observeRpcPhase("swap.submission", intent.deploymentId, () =>
        sorobanRpc().simulateTransaction(tx, undefined, "enforce"),
      ),
    );
  } catch {
    // observeRpcPhase has logged the category; upstream detail never reaches the caller.
    throw unavailable();
  }
  if (rpc.Api.isSimulationError(simulation)) {
    const failure = depositSimulationFailure(
      simulation,
      protectedSwapErrorHint(intent),
      intent.payer,
    );
    return checkFailed("simulation", failure.message, failure.details);
  }
  if (rpc.Api.isSimulationRestore(simulation))
    return checkFailed("simulation", "it needs archived ledger entries restored first");
  // The SDK reads an answer with no transaction data as one that needs nothing.
  if (
    !rpc.Api.isSimulationSuccess(simulation) ||
    !simulation.result ||
    !/^[1-9]\d*$/.test(simulation.minResourceFee) ||
    simulation.transactionData.getReadOnly().length === 0
  )
    throw unavailable();

  const ext = tx.toEnvelope().v1().tx().ext();
  if (ext.switch() !== 1) return checkFailed("simulation", "the transaction declares no resources");
  const declared = ext.sorobanData();
  const missing = shortfall(simulation.transactionData.build(), declared);
  if (missing) return checkFailed("simulation", missing);
  const fee = BigInt(simulation.minResourceFee);
  if (fee > BigInt(declared.resourceFee().toString()))
    return checkFailed("simulation", "it needs a higher resource fee than it declares");
  if (fee > BigInt(tx.fee))
    return checkFailed("simulation", "its fee does not cover the resources it needs");
  return { ok: true };
}

const unavailable = () =>
  new AppError(
    "UPSTREAM_RPC",
    "The simulation check for this swap payment could not run: Stellar RPC did not return a usable result. Nothing was sent. Please try again.",
  );
