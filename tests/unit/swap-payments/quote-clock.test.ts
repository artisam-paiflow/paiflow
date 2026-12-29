import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { quoteTimeLeftMs, startQuoteClock } from "@/lib/swap-payments/quote-clock";

const quote = {
  serverTime: "2026-12-28T09:00:00.000Z",
  expiresAt: "2026-12-28T09:00:50.000Z",
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "performance"], now: Date.parse(quote.serverTime) });
});
afterEach(() => vi.useRealTimers());

describe("the time left to sign a quote", () => {
  it("counts from before the request, whatever the device's clock says", () => {
    vi.setSystemTime(0);
    const clock = startQuoteClock();
    expect(quoteTimeLeftMs(clock, quote)).toBe(50_000);
    vi.advanceTimersByTime(12_500);
    expect(quoteTimeLeftMs(clock, quote)).toBe(37_500);
  });
  it("uses the clock that moved further", () => {
    const clock = startQuoteClock();
    vi.advanceTimersByTime(10_000);
    // Set back by the user: `performance` still knows.
    vi.setSystemTime(Date.now() - 60_000);
    expect(quoteTimeLeftMs(clock, quote)).toBe(40_000);
    // Asleep, with `performance` paused: the date still knows.
    vi.setSystemTime(Date.parse(quote.serverTime) + 55_000);
    expect(quoteTimeLeftMs(clock, quote)).toBe(-5_000);
  });
});
