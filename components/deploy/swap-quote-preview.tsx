"use client";

import type { ReactNode } from "react";
import type { SwapPaymentTerms } from "@/lib/swap-payments/schema";
import { stellarExpertContractUrl, type StellarNetwork } from "@/lib/stellar/explorer";
import { formatStroops } from "@/lib/utils";

const CONTRACTS = [
  ["trigger", "Payment trigger"],
  ["swapper", "Swap"],
  ["pay", "Pay"],
  ["asset", "XLM token"],
  ["assetOut", "USDC token"],
] as const;

export const xlm = (stroops: string) => `${formatStroops(stroops)} XLM`;
export const usdc = (stroops: string) => `${formatStroops(stroops)} USDC`;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="border-outline-variant/30 border-t py-2.5">
      <dt className="text-label-sm text-on-surface-variant font-mono">{label}</dt>
      <dd className="mt-0.5 font-mono text-sm break-all">{children}</dd>
    </div>
  );
}

function setting({ setting }: SwapPaymentTerms["recipient"]): string {
  switch (setting.mode) {
    case "full":
      return "All the USDC from the swap";
    case "percentage":
      return `${setting.percentageBps / 100}% of the USDC from the swap`;
    case "fixed":
      return `${usdc(setting.amountStroops)}, or all of it if the swap returns less`;
    default: {
      const unknown: never = setting;
      throw new Error(`Unknown Pay setting: ${JSON.stringify(unknown)}`);
    }
  }
}

function remainderNote({ remainder, setting }: SwapPaymentTerms["recipient"]): string | null {
  if (remainder === "none") return null;
  const only = "Only that contract’s admin can take it out.";
  return remainder === "always"
    ? `The rest of the USDC stays in the Pay contract. ${only}`
    : `If the swap returns more than ${setting.mode === "fixed" ? usdc(setting.amountStroops) : "this"}, the rest stays in the Pay contract. ${only}`;
}

/** The terms of one prepared payment, as the server stored them. It fetches nothing.
 * docs/design/2026-12-28-quote-approval.md, "Components". */
export default function SwapQuotePreview({
  terms,
  payer,
  network,
  expiry,
  expired = false,
}: {
  terms: SwapPaymentTerms;
  payer?: string;
  network: StellarNetwork;
  /** What to say about the time left. */
  expiry: ReactNode;
  expired?: boolean;
}) {
  const { recipient } = terms;
  const note = remainderNote(recipient);
  const sameMinimum = recipient.minimumStroops === terms.minOutStroops;
  return (
    <div data-testid="swap-quote-preview">
      <div className="pb-3">
        <p className="text-label-sm text-on-surface-variant font-mono">
          {sameMinimum ? "Recipient gets at least (approved minimum)" : "Recipient gets at least"}
        </p>
        <p
          className={`font-display mt-1 text-2xl font-semibold break-all ${expired ? "text-on-surface-variant line-through" : "text-primary"}`}
          data-testid="recipient-minimum"
        >
          {usdc(recipient.minimumStroops)}
        </p>
        {!expired && (
          <p className="text-body-sm text-on-surface-variant mt-1">
            If the swap returns less than the approved minimum, the payment fails and no XLM is
            swapped.
          </p>
        )}
      </div>
      {note && (
        <p
          className="border-tertiary/40 text-tertiary text-body-sm mb-3 rounded-lg border px-3 py-2"
          data-testid="quote-remainder"
        >
          {note}
        </p>
      )}
      <dl>
        <Row label="Quote expires">{expiry}</Row>
        <Row label="You pay">
          <span data-testid="quote-amount">{xlm(terms.amountStroops)}</span>
        </Row>
        <Row label="Estimated from the swap">
          <span data-testid="quote-estimate">{usdc(terms.estimatedOutStroops)}</span>
        </Row>
        {!sameMinimum && (
          <Row label="Approved minimum from the swap">
            <span data-testid="quote-min-out">{usdc(terms.minOutStroops)}</span>
          </Row>
        )}
        <Row label="Recipient">
          <span data-testid="quote-recipient">{recipient.address}</span>
          <span className="text-on-surface-variant text-body-sm font-body mt-1 block break-normal">
            {setting(recipient)}
          </span>
        </Row>
        {payer && <Row label="Paying wallet">{payer}</Row>}
        <Row label="Network">{network.toUpperCase()}</Row>
      </dl>
      <h3 className="border-outline-variant/30 text-label-sm text-on-surface-variant border-t pt-2.5 font-mono">
        Contracts
      </h3>
      <ul>
        {CONTRACTS.map(([key, label]) => (
          <li key={key}>
            <a
              href={stellarExpertContractUrl(terms.contracts[key], network)}
              target="_blank"
              rel="noreferrer noopener"
              className="hover:text-primary flex min-h-11 scroll-mb-24 flex-col justify-center py-1.5 transition-colors"
            >
              <span className="text-label-sm text-on-surface-variant">
                {label}
                <span className="sr-only"> contract, opens in a new tab:</span>
              </span>
              <span className="font-mono text-xs break-all" data-testid={`quote-contract-${key}`}>
                {terms.contracts[key]}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
