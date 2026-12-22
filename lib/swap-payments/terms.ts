import { TOTAL_BPS } from "@/lib/flows/primitives";
import { SWAP_FLOOR_CAP_BPS, type SwapIntent } from "./schema";

// The limits a payer signs, from one router quote. The reasoning behind each number:
// docs/design/2026-12-21-verified-swap-payments.md, "The floor" and "Expiry and time bounds".

/** About 60 s at 5 s a ledger, counted from the ledger the quote was simulated on. */
export const SWAP_EXPIRY_LEDGERS = 12;
/** The contracts' own limit on how far ahead a quote may expire. */
export const MAX_QUOTE_LEDGERS = 720;
/** Ends the time bounds before the first ledger in which the contract would refuse the
 * transaction as expired, so a payer pays no fee for one that can only fail. */
export const SWAP_VALIDITY_SECONDS = 50;

/** The least output a payer may sign for: the quote less the deployment's slippage or 5%,
 * whichever discount is smaller, rounded up. */
export function swapFloor(quotedOutStroops: string, slippageBps: number): SwapIntent["floor"] {
  const applied = Math.min(slippageBps, SWAP_FLOOR_CAP_BPS);
  const total = BigInt(TOTAL_BPS);
  const amount = (BigInt(quotedOutStroops) * (total - BigInt(applied)) + total - 1n) / total;
  return { slippageBps: applied, amountStroops: amount.toString() };
}
