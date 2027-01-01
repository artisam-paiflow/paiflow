import type { QuoteCountdown } from "@/lib/hooks/use-quote-countdown";

const LOOK = {
  fresh: { icon: "schedule", style: "border-outline-variant text-on-surface" },
  expiring: { icon: "hourglass_bottom", style: "border-tertiary text-tertiary font-bold" },
  expired: { icon: "timer_off", style: "border-error text-error font-bold" },
} as const;

/** The time left on a quote. It is not a live region: the page announces the changes that matter. */
export default function SwapQuoteCountdown({ phase, secondsLeft }: QuoteCountdown) {
  const { icon, style } = LOOK[phase];
  const time = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;
  return (
    <p
      className={`text-label-md flex items-center justify-center gap-2 rounded-lg border px-3 py-1.5 font-mono ${style}`}
      data-testid="quote-countdown"
      data-phase={phase}
    >
      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
        {icon}
      </span>
      {phase === "expired" ? (
        "Quote expired"
      ) : (
        <span role="timer">
          {phase === "expiring" ? "Expires soon:" : "Quote expires in"}{" "}
          <span className="tabular-nums">{time}</span>
        </span>
      )}
    </p>
  );
}
