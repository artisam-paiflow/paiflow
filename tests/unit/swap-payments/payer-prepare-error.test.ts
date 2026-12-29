import { describe, expect, it } from "vitest";
import { prepareFailure } from "@/lib/api/v1/prepare-error";
import { EXECUTE_PREREQUISITES } from "@/lib/api/v1/schema";
import { AppError } from "@/lib/errors";
import { PAYER_RESERVE_MESSAGE } from "@/lib/stellar/deposit-simulation-error";
import { MissingPaymentAccountError } from "@/lib/stellar/load-payment-account";
import { SimulationError } from "@/lib/stellar/sim-error";
import { CONTRACT_ERRORS } from "@/lib/stellar/soroban-errors";
import { payerPrepareFailure } from "@/lib/swap-payments/payer-prepare-error";

const LOW_BALANCE = CONTRACT_ERRORS.deposit_trigger[103]!.friendly;
const reverted = (message: string) =>
  new SimulationError("UPSTREAM_RPC", message, undefined, "Soroban simulate failed: x");

describe("why a payment could not be prepared", () => {
  it.each<[string, Error, string, RegExp, string]>([
    [
      "an amount above the balance",
      reverted(LOW_BALANCE),
      "VALIDATION",
      /^Your balance is too low for this amount/,
      `${LOW_BALANCE} ${EXECUTE_PREREQUISITES}`,
    ],
    [
      "an amount that leaves less than the reserve",
      reverted(PAYER_RESERVE_MESSAGE),
      "VALIDATION",
      /^You don’t have enough XLM for this amount/,
      `${PAYER_RESERVE_MESSAGE} ${EXECUTE_PREREQUISITES}`,
    ],
    [
      "an account that does not exist",
      new MissingPaymentAccountError(),
      "INSUFFICIENT_FUNDS",
      /^Your wallet’s account is not funded on this network yet/,
      `The \`from\` account does not exist on this network. ${EXECUTE_PREREQUISITES}`,
    ],
    [
      "any other revert, in its own words",
      reverted("Soroswap would return less."),
      "VALIDATION",
      /^Soroswap would return less\.$/,
      `Soroswap would return less. ${EXECUTE_PREREQUISITES}`,
    ],
  ])("%s", (_name, error, code, forPayer, forPartner) => {
    const payer = payerPrepareFailure(error);
    expect(payer.code).toBe(code);
    expect(payer.message).toMatch(forPayer);
    expect(payer.message).not.toMatch(/`|envelope|trustline|the payer/i);
    // The partner API keeps its text and codes.
    const partner = prepareFailure(error);
    expect([partner.code, partner.message]).toEqual([code, forPartner]);
    expect(payer.details).toBe(partner.details);
  });
  it("leaves every other failure as the partner API reports it", () => {
    const refusal = new AppError("VALIDATION", "Amount too small", { amount: ["x"] });
    expect(payerPrepareFailure(refusal)).toBe(refusal);
    expect(payerPrepareFailure(new Error("https://rpc.example?key=secret"))).toMatchObject({
      code: "UPSTREAM_RPC",
      message: prepareFailure(new Error()).message,
    });
  });
});
