import { compareQuotes } from "@/lib/swap-payments/compare-quotes";
import type { SwapPaymentTerms } from "@/lib/swap-payments/schema";
import { formatStroops } from "@/lib/utils";
import { usdc } from "./swap-quote-preview";

const LOOK = {
  up: { icon: "arrow_upward", style: "text-secondary", text: "more" },
  down: { icon: "arrow_downward", style: "text-tertiary", text: "less" },
  same: { icon: "equal", style: "text-on-surface-variant", text: "" },
} as const;

function Change({ label, before, now }: { label: string; before: string; now: string }) {
  const { direction, differenceStroops } = compareQuotes(before, now);
  const { icon, style, text } = LOOK[direction];
  return (
    <div data-direction={direction}>
      <dt className="text-label-sm text-on-surface-variant font-mono">{label}</dt>
      <dd className="font-mono text-sm break-words">
        <span className="sr-only">Was </span>
        {formatStroops(before)}
        <span aria-hidden="true"> → </span>
        <span className="sr-only">, now </span>
        {usdc(now)}
        <span className={`flex items-center gap-1 font-bold ${style}`}>
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            {icon}
          </span>
          {direction === "same" ? "No change" : `${usdc(differenceStroops)} ${text}`}
        </span>
      </dd>
    </div>
  );
}

/** What changed since the last quote this payer saw for the same amount. */
export default function SwapQuoteChange({
  previous,
  terms,
}: {
  previous: SwapPaymentTerms;
  terms: SwapPaymentTerms;
}) {
  const unchanged =
    previous.recipient.minimumStroops === terms.recipient.minimumStroops &&
    previous.estimatedOutStroops === terms.estimatedOutStroops;
  return (
    <section
      aria-labelledby="quote-change-title"
      className={`space-y-2 rounded-lg border px-3 py-2 ${unchanged ? "border-outline-variant" : "border-secondary"}`}
      data-testid="quote-change"
    >
      <h3 id="quote-change-title" className="text-body-sm font-semibold">
        {unchanged ? "New quote: same price" : "New quote: price changed"}
      </h3>
      <dl className="space-y-2">
        <Change
          label="Recipient gets at least"
          before={previous.recipient.minimumStroops}
          now={terms.recipient.minimumStroops}
        />
        <Change
          label="Estimated from the swap"
          before={previous.estimatedOutStroops}
          now={terms.estimatedOutStroops}
        />
      </dl>
    </section>
  );
}
