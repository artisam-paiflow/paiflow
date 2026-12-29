import { TOTAL_BPS } from "@/lib/flows/primitives";
import { SWAP_FLOOR_CAP_BPS, type SwapIntent, type SwapPaymentTerms } from "./schema";

// The limits a payer signs, from one router quote. The reasoning behind each number:
// docs/design/2026-12-21-verified-swap-payments.md, "The floor", "Expiry and time bounds"
// and decision 15.

/** About 60 s at 5 s a ledger, counted from the ledger the quote was simulated on. */
export const SWAP_EXPIRY_LEDGERS = 12;
/** The contracts' own limit on how far ahead a quote may expire. */
export const MAX_QUOTE_LEDGERS = 720;
/** Ends the time bounds before the first ledger in which the contract would refuse the
 * transaction as expired, so a payer pays no fee for one that can only fail. */
export const SWAP_VALIDITY_SECONDS = 50;
/** The payment page warns that the quote is about to expire. */
export const SWAP_EXPIRING_SECONDS = 15;
/** The page asks for no signature with less than this left (docs/design/2026-12-28-quote-approval.md,
 * "Countdown and signing cut-off"). It must be no shorter than `ACCOUNT_READ_TIMEOUT_MS`
 * (components/deploy/selected-wallet-connection.ts): a browser extension's account is read once more
 * after the last check. */
export const SWAP_SIGN_CUTOFF_SECONDS = 5;

/** Submission simulates again with the signed authorization, which costs more than recording
 * it did (about 45,000 instructions on testnet), and refuses any shortfall. RPC declares the
 * larger of its own margin (about 4%) and this one, so a small value would add nothing. */
export const SWAP_INSTRUCTION_HEADROOM = 1_000_000;
/** The fee a call needs rises a little every ledger. The network returns what is unused. */
export const SWAP_RESOURCE_FEE_HEADROOM_BPS = 500;

/** The resource fee to declare for a simulated one: 5% more, rounded up. */
export function declaredResourceFee(minResourceFee: string): string {
  const fee = BigInt(minResourceFee);
  const total = BigInt(TOTAL_BPS);
  return (fee + (fee * BigInt(SWAP_RESOURCE_FEE_HEADROOM_BPS) + total - 1n) / total).toString();
}

/** The least output a payer may sign for: the quote less the deployment's slippage or 5%,
 * whichever discount is smaller, rounded up. */
export function swapFloor(quotedOutStroops: string, slippageBps: number): SwapIntent["floor"] {
  const applied = Math.min(slippageBps, SWAP_FLOOR_CAP_BPS);
  const total = BigInt(TOTAL_BPS);
  const amount = (BigInt(quotedOutStroops) * (total - BigInt(applied)) + total - 1n) / total;
  return { slippageBps: applied, amountStroops: amount.toString() };
}

/** What the Pay step sends its recipient when the swap delivers `outStroops`, as
 * `execute_payment` works it out (contracts/actions/payer/src/lib.rs). It never falls when the
 * output rises, so its value at the signed minimum is the recipient's guaranteed minimum. */
export function recipientMinimum(
  pay: Pick<SwapIntent["pay"], "amountStroops" | "percentageBps">,
  outStroops: string,
): string {
  const out = BigInt(outStroops);
  if (pay.percentageBps > 0)
    return ((out * BigInt(pay.percentageBps)) / BigInt(TOTAL_BPS)).toString();
  const fixed = BigInt(pay.amountStroops);
  return (out > fixed ? fixed : out).toString();
}

function recipientTerms(pay: SwapIntent["pay"], minOutStroops: string) {
  const base = {
    address: pay.recipient,
    minimumStroops: recipientMinimum(pay, minOutStroops),
  };
  if (pay.percentageBps === TOTAL_BPS)
    return { ...base, setting: { mode: "full" as const }, remainder: "none" as const };
  if (pay.percentageBps > 0)
    return {
      ...base,
      setting: { mode: "percentage" as const, percentageBps: pay.percentageBps },
      remainder: "always" as const,
    };
  return {
    ...base,
    setting: { mode: "fixed" as const, amountStroops: pay.amountStroops },
    remainder:
      BigInt(minOutStroops) > BigInt(pay.amountStroops)
        ? ("always" as const)
        : ("possible" as const),
  };
}

/** The terms the payer approves, read from the stored intent. Nothing is quoted again. */
export function swapPaymentTerms(intent: SwapIntent): SwapPaymentTerms {
  return {
    amountStroops: intent.amountStroops,
    estimatedOutStroops: intent.quote.amountOutStroops,
    minOutStroops: intent.minOutStroops,
    expiresAtLedger: intent.expiresAtLedger,
    recipient: recipientTerms(intent.pay, intent.minOutStroops),
    contracts: {
      trigger: intent.trigger.contract,
      swapper: intent.swapper.contract,
      pay: intent.pay.contract,
      asset: intent.asset,
      assetOut: intent.assetOut,
    },
  };
}
