import "server-only";
import { randomBytes } from "node:crypto";
import { stellarPassphrase } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { sorobanRpc } from "@/lib/stellar/client";
import { withInteractiveRpcBudget } from "@/lib/stellar/interactive-rpc-budget";
import { loadPaymentAccount } from "@/lib/stellar/load-payment-account";
import { buildProtectedSwapTransaction } from "@/lib/stellar/prepare-protected-swap";
import { networkPassphraseHash } from "@/lib/stellar/protected-swap-call";
import { observeRpcPhase } from "@/lib/stellar/rpc-phase";
import { readSoroswapLedgerQuote } from "@/lib/stellar/soroswap";
import type { ProtectedSwapDeployment } from "./recognition";
import { SwapIntentSchema, type SwapIntent } from "./schema";
import { SWAP_EXPIRY_LEDGERS, SWAP_VALIDITY_SECONDS, swapFloor } from "./terms";
import { assertVerified } from "./verification";
import { receiveSwapPayVerifier } from "./verifier";

export type SwapPaymentRequest = {
  deploymentId: string;
  /** As recognition just confirmed it on the ledger (`confirmSwapCandidate`). */
  deployment: ProtectedSwapDeployment;
  payer: string;
  amountStroops: string;
  /** The payer's own limits, for D3 and D4 (decision 1). Left out, the server uses the floor
   * and the quote's ledger + 12. A lower minimum is refused under `floor`, and in D2 any
   * other expiry under `expiry`. */
  minOutStroops?: string;
  expiresAtLedger?: number;
};

/**
 * Quote, build and check one protected swap transaction. It is returned only when it
 * encodes the returned intent in every field; the caller stores the intent before handing
 * the transaction out for signing. Nothing here signs, submits or writes.
 */
export function prepareSwapTransaction(
  request: SwapPaymentRequest,
): Promise<{ intent: SwapIntent; xdr: string; txHash: string }> {
  const { deployment, deploymentId, payer, amountStroops } = request;
  return withInteractiveRpcBudget(async () => {
    const source = await observeRpcPhase("swap.account", deploymentId, () =>
      loadPaymentAccount(sorobanRpc(), payer),
    );
    const quote = await readSoroswapLedgerQuote({
      inId: deployment.asset,
      outId: deployment.assetOut,
      routerAddress: deployment.router,
      amountStroops,
    });
    if (quote.quoteLedger < deployment.stateLedger)
      throw new AppError(
        "UPSTREAM_RPC",
        "Stellar RPC answered from an older ledger while preparing this swap payment. Please try again.",
      );
    const floor = swapFloor(quote.amountOutStroops, deployment.slippageBps);
    const intent = SwapIntentSchema.parse({
      version: 1,
      flowType: "receive_swap_pay",
      networkPassphraseHash: networkPassphraseHash(stellarPassphrase()),
      deploymentId,
      payer,
      trigger: deployment.trigger,
      swapper: deployment.swapper,
      pay: deployment.pay,
      asset: deployment.asset,
      assetOut: deployment.assetOut,
      amountStroops,
      quote,
      floor,
      minOutStroops: request.minOutStroops ?? floor.amountStroops,
      expiresAtLedger: request.expiresAtLedger ?? quote.quoteLedger + SWAP_EXPIRY_LEDGERS,
      maxTime: (BigInt(quote.requestedAt) + BigInt(SWAP_VALIDITY_SECONDS)).toString(),
      nonce: randomBytes(32).toString("hex"),
      stateLedger: deployment.stateLedger,
      codeHashes: deployment.codeHashes,
    } satisfies SwapIntent);
    const tx = await buildProtectedSwapTransaction(intent, source);
    assertVerified(receiveSwapPayVerifier.checkTransaction(tx, intent, "preparation"));
    return { intent, xdr: tx.toXDR(), txHash: tx.hash().toString("hex") };
  });
}
