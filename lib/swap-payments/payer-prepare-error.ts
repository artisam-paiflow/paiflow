import "server-only";
import { prepareFailure } from "@/lib/api/v1/prepare-error";
import { AppError } from "@/lib/errors";
import { PAYER_RESERVE_MESSAGE } from "@/lib/stellar/deposit-simulation-error";
import { MissingPaymentAccountError } from "@/lib/stellar/load-payment-account";
import { SimulationError } from "@/lib/stellar/sim-error";
import { CONTRACT_ERRORS } from "@/lib/stellar/soroban-errors";

/** Shared messages for a developer or the flow's owner, for the payer instead. */
const FOR_PAYERS: Record<string, string> = {
  [CONTRACT_ERRORS.deposit_trigger[102]!.friendly]:
    "This flow can’t take a payment with these details. Pay from a standard Stellar account (G…), then get a new quote.",
  [CONTRACT_ERRORS.deposit_trigger[103]!.friendly]:
    "Your balance is too low for this amount, or this flow doesn’t accept the amount. Add XLM or enter a different amount, then get a new quote.",
  [CONTRACT_ERRORS.deposit_trigger[104]!.friendly]:
    "This payment doesn’t match what the flow was set up to take. Get a new quote. If it still fails, contact whoever sent you this page.",
  // The router says the same for its 507.
  [CONTRACT_ERRORS.soroswap_router[513]!.friendly]:
    "Right now the swap would return less than this flow allows. Enter a smaller amount, or try again later.",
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
