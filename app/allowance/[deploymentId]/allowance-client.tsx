"use client";

import { useState } from "react";
import Link from "next/link";
import { readPaymentAmount } from "@/components/deploy/payment-amount.utils";
import { TriggerButton } from "@/components/deploy/trigger-button";

export default function AllowanceClient({
  deploymentId,
  contractAddress,
  flowName,
  network,
  assetLabel,
  templateKind,
  subscriber,
  isCancelled,
}: {
  deploymentId: string;
  contractAddress: string;
  flowName: string;
  network: "testnet" | "mainnet";
  assetLabel: string;
  templateKind: "SUBSCRIPTION";
  subscriber?: string | null;
  isCancelled?: boolean;
}) {
  const [amount, setAmount] = useState("");
  const [amountSet, setAmountSet] = useState(false);
  const reading = readPaymentAmount(amount);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
  }

  return (
    <div className="bg-surface text-on-surface p-md flex min-h-screen flex-col items-center justify-center">
      <div className="space-y-md w-full max-w-sm">
        <div className="space-y-1 text-center">
          <p data-testid="network-chip" className="text-label-sm text-primary font-mono">
            / ALLOWANCE · {network.toUpperCase()}
          </p>
          <h1 className="font-display text-[32px] leading-[1.1] font-semibold tracking-[-0.02em]">
            {flowName}
          </h1>
        </div>

        <div className="glass-panel p-md space-y-md rounded-xl">
          <div>
            <div className="text-label-sm text-on-surface-variant font-mono uppercase">
              Subscription contract
            </div>
            <button
              onClick={() => copy(contractAddress)}
              className="text-on-surface hover:text-primary mt-1 text-left font-mono text-[12px] break-all transition-colors"
            >
              {contractAddress}
            </button>
          </div>

          <div>
            <div
              id="amount-label"
              className="text-label-sm text-on-surface-variant font-mono uppercase"
            >
              Amount to approve ({assetLabel})
            </div>
            <input
              className="input mt-1 w-full"
              // No inputMode: "decimal" gives comma regions an iPhone keypad with no dot.
              type="text"
              aria-labelledby="amount-label"
              placeholder="e.g. 5"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setAmountSet(false);
              }}
              disabled={amountSet}
              aria-invalid={reading.error ? true : undefined}
              aria-describedby={reading.error ? "amount-error" : undefined}
              data-testid="allowance-amount"
            />
            <p
              id="amount-error"
              aria-live="polite"
              className={reading.error ? "text-label-sm text-error mt-1 font-mono" : "sr-only"}
              data-testid="amount-error"
            >
              {reading.error ?? ""}
            </p>
            {amountSet && (
              <button
                onClick={() => {
                  setAmount("");
                  setAmountSet(false);
                }}
                className="text-label-sm text-secondary mt-1 font-mono hover:underline"
              >
                Change amount
              </button>
            )}
          </div>

          {!amountSet && reading.payable && (
            <button
              onClick={() => setAmountSet(true)}
              className="border-secondary/40 bg-secondary/10 text-secondary hover:bg-secondary/20 w-full rounded border px-3 py-1.5 font-mono text-xs transition-colors"
            >
              CONFIRM AMOUNT
            </button>
          )}

          {templateKind === "SUBSCRIPTION" && (
            <p className="text-label-sm text-on-surface-variant break-all">
              {subscriber === null
                ? "The team must configure the subscriber before allowance approval."
                : isCancelled
                  ? "Subscription is cancelled. Ask the team to reactivate it."
                  : `Approve with the configured subscriber wallet: ${subscriber}`}
            </p>
          )}
          <TriggerButton
            deploymentId={deploymentId}
            network={network}
            amount={amountSet ? (reading.stroops ?? "") : ""}
            mode="allowance"
            templateKind={templateKind}
            disabled={templateKind === "SUBSCRIPTION" && (!subscriber || Boolean(isCancelled))}
          />

          <p className="text-label-sm text-on-surface-variant text-center font-mono">
            Each approval adds to your existing allowance.
          </p>
        </div>

        <p className="text-label-sm text-on-surface-variant text-center font-mono">
          <Link href="/dashboard" className="hover:text-primary transition-colors">
            Back to Paiflow
          </Link>
        </p>
      </div>
    </div>
  );
}
