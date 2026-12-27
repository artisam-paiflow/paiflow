import {
  parseDraft,
  refusalNote,
  STROOP_DECIMALS,
} from "@/components/builder/inputs/numeric.utils";

export type PaymentAmount = {
  /** Exact stroops for a readable amount, zero included; `null` for anything else. */
  stroops: string | null;
  /** Whether a payment may start with this amount: readable and above zero. */
  payable: boolean;
  /** Why what was typed can't be read. `null` while the field is empty or unfinished. */
  error: string | null;
};

/**
 * Reads the amount a payer typed, pasted or followed a link with. It never
 * cleans the text up: `1,5` could mean 1.5 or 15, so it is refused, not guessed.
 */
export function readPaymentAmount(text: string): PaymentAmount {
  const parsed = parseDraft(text, STROOP_DECIMALS);
  if (parsed.kind === "value")
    return { stroops: parsed.units.toString(), payable: parsed.units > 0n, error: null };
  return {
    stroops: null,
    payable: false,
    error: parsed.kind === "refused" ? refusalNote(parsed.reason, STROOP_DECIMALS) : null,
  };
}
