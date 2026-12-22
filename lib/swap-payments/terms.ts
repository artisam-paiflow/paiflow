import { TOTAL_BPS } from "@/lib/flows/primitives";
import { SWAP_FLOOR_CAP_BPS, type SwapIntent } from "./schema";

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
