export type QuoteChange = { direction: "up" | "down" | "same"; differenceStroops: string };

/** How one amount of a new quote differs from the quote before it. The difference has no sign. */
export function compareQuotes(previousStroops: string, nextStroops: string): QuoteChange {
  const difference = BigInt(nextStroops) - BigInt(previousStroops);
  if (difference === 0n) return { direction: "same", differenceStroops: "0" };
  return difference > 0n
    ? { direction: "up", differenceStroops: difference.toString() }
    : { direction: "down", differenceStroops: (-difference).toString() };
}
