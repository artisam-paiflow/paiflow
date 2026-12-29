"use client";

import { useEffect, useReducer } from "react";
import { quoteTimeLeftMs, type QuoteClock } from "@/lib/swap-payments/quote-clock";
import { SWAP_EXPIRING_SECONDS, SWAP_SIGN_CUTOFF_SECONDS } from "@/lib/swap-payments/terms";

export type QuotePhase = "fresh" | "expiring" | "expired";
export type QuoteCountdown = { phase: QuotePhase; secondsLeft: number };
type TimedQuote = { clock: QuoteClock; prepared: { serverTime: string; expiresAt: string } };

function countdown(leftMs: number): QuoteCountdown {
  return {
    phase:
      leftMs <= SWAP_SIGN_CUTOFF_SECONDS * 1000
        ? "expired"
        : leftMs <= SWAP_EXPIRING_SECONDS * 1000
          ? "expiring"
          : "fresh",
    // It stays on screen for up to a second, so show what will still be left at the end of it.
    secondsLeft: Math.max(0, Math.ceil(leftMs / 1000) - 1),
  };
}

/**
 * The time left on a quote, for display. It never decides whether a payment may be signed: the
 * page reads the clock itself for that. `expired` starts at the signing cut-off, while
 * `secondsLeft` runs to the time limit. Pass the same object while it is the same quote.
 */
export function useQuoteCountdown(quote: TimedQuote | null): QuoteCountdown | null {
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!quote) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // On whole seconds, where the phases change.
    const schedule = () => {
      clearTimeout(timer);
      const left = quoteTimeLeftMs(quote.clock, quote.prepared);
      if (left > 0) timer = setTimeout(tick, Math.ceil(left % 1000 || 1000));
    };
    function tick() {
      refresh();
      schedule();
    }
    schedule();
    // A hidden page's timers can stop, so look again as soon as it is back.
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [quote]);
  return quote && countdown(quoteTimeLeftMs(quote.clock, quote.prepared));
}
