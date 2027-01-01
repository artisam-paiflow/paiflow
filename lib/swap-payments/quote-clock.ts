/**
 * How long a prepared payment can still be signed, without trusting the device's clock.
 * docs/design/2026-12-28-quote-approval.md, "Countdown and signing cut-off".
 */
export type QuoteClock = { perfAtSend: number; dateAtSend: number };

/** Call it before the prepare request is sent, so that the time left can only be understated. */
export function startQuoteClock(): QuoteClock {
  return { perfAtSend: performance.now(), dateAtSend: Date.now() };
}

/**
 * Milliseconds until `expiresAt`, in server time. `performance.now()` can pause while a phone sleeps
 * and the user can change `Date.now()`, so whichever says that more time has passed wins.
 */
export function quoteTimeLeftMs(
  clock: QuoteClock,
  quote: { serverTime: string; expiresAt: string },
): number {
  const elapsed = Math.max(performance.now() - clock.perfAtSend, Date.now() - clock.dateAtSend);
  return Date.parse(quote.expiresAt) - Date.parse(quote.serverTime) - elapsed;
}
