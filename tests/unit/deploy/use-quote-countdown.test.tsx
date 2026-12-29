import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useQuoteCountdown } from "@/lib/hooks/use-quote-countdown";
import { startQuoteClock } from "@/lib/swap-payments/quote-clock";

const prepared = {
  serverTime: "2026-12-29T09:00:00.000Z",
  expiresAt: "2026-12-29T09:00:50.000Z",
};
const quote = () => ({ clock: startQuoteClock(), prepared });
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date", "performance", "setTimeout", "clearTimeout"],
    now: Date.parse(prepared.serverTime),
  });
});
afterEach(() => vi.useRealTimers());

it("changes phase by itself at 15 seconds, and at the cut-off 5 seconds before the limit", () => {
  const { result } = renderHook((props) => useQuoteCountdown(props), { initialProps: quote() });
  pass(34_999);
  expect(result.current?.phase).toBe("fresh");
  pass(1);
  expect(result.current?.phase).toBe("expiring");
  pass(9_999);
  expect(result.current?.phase).toBe("expiring");
  pass(1);
  expect(result.current?.phase).toBe("expired");
});

it("never shows more time than is left, at any moment", () => {
  const given = quote();
  // Not on a whole second when it is first shown.
  vi.advanceTimersByTime(1_234);
  const { result } = renderHook(() => useQuoteCountdown(given));
  for (let at = 1_234; at < 50_000; at += 250) {
    const left = (50_000 - at) / 1000;
    expect(result.current!.secondsLeft).toBeLessThanOrEqual(left);
    expect(result.current!.secondsLeft).toBeGreaterThanOrEqual(Math.max(0, left - 1.001));
    pass(250);
  }
  expect(result.current!.secondsLeft).toBe(0);
});

it("catches up when a paused page becomes visible, with no timer having run", () => {
  const { result } = renderHook((props) => useQuoteCountdown(props), { initialProps: quote() });
  vi.setSystemTime(Date.now() + 46_000);
  expect(result.current?.phase).toBe("fresh");
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  expect(result.current?.phase).toBe("expired");
});

it("starts again for a new quote, and stops without one", () => {
  const { result, rerender, unmount } = renderHook(
    (props: ReturnType<typeof quote> | null) => useQuoteCountdown(props),
    { initialProps: quote() as ReturnType<typeof quote> | null },
  );
  pass(47_000);
  expect(result.current?.phase).toBe("expired");
  rerender(quote());
  expect(result.current).toEqual({ phase: "fresh", secondsLeft: 49 });
  rerender(null);
  expect(result.current).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  rerender(quote());
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
