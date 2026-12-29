import "server-only";
import { prepareFailure } from "@/lib/api/v1/prepare-error";
import { AppError } from "@/lib/errors";
import { PAYER_RESERVE_MESSAGE } from "@/lib/stellar/deposit-simulation-error";
import { MissingPaymentAccountError } from "@/lib/stellar/load-payment-account";
import { SimulationError } from "@/lib/stellar/sim-error";
import { CONTRACT_ERRORS } from "@/lib/stellar/soroban-errors";

/** Shared messages that speak about "the payer" to a developer, for the payer instead. */
const FOR_PAYERS: Record<string, string> = {
  [CONTRACT_ERRORS.deposit_trigger[103]!.friendly]:
    "Your balance is too low for this amount, or this flow doesn’t accept the amount. Add XLM or enter a different amount, then get a new quote.",
  [PAYER_RESERVE_MESSAGE]:
    "You don’t have enough XLM for this amount. Your account must keep a small reserve of XLM and pay the network fee. Add XLM or enter a smaller amount, then get a new quote.",
};

/** `prepareFailure()` in words for the payer on Paiflow's own page: the same codes, without the
 * partner API's field names and prerequisites. */
export function payerPrepareFailure(error: unknown): AppError {
  if (error instanceof MissingPaymentAccountError)
    return new AppError(
      "INSUFFICIENT_FUNDS",
      "Your wallet’s account is not funded on this network yet. Send it some XLM or use another wallet, then get a new quote.",
    );
  if (error instanceof SimulationError)
    return new AppError(
      "VALIDATION",
      FOR_PAYERS[error.message] ?? error.message,
      undefined,
      error.details,
    );
  return prepareFailure(error);
}
