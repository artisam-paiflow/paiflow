"use client";

import Link from "next/link";
import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { classifyError } from "@/lib/analytics/classify-error";
import { track } from "@/lib/analytics/client";
import {
  clearPendingContractCall,
  contractCallPendingKey,
  markPendingContractCallSubmitted,
  readPendingContractCall,
  rejectPendingContractCallSigning,
  savePendingContractCall,
  withContractCallLock,
  type PendingContractCall,
} from "@/lib/contract-call-pending";
import { assertNoPendingDeploymentRequest } from "@/lib/deployment-request-pending";
import { apiError, friendlyError } from "@/lib/friendly-error";
import { stellarExpertTxUrl } from "@/lib/stellar/explorer";
import type { TrustlineCheck } from "@/lib/stellar/trustline-check";
import { readAllowancePendingHash } from "@/lib/subscription/allowance-pending";
import { quoteTimeLeftMs, startQuoteClock, type QuoteClock } from "@/lib/swap-payments/quote-clock";
import {
  SwapPrepareResponseSchema,
  type SwapPaymentTerms,
  type SwapPrepareResponse,
} from "@/lib/swap-payments/schema";
import { SWAP_SIGN_CUTOFF_SECONDS, SWAP_VALIDITY_SECONDS } from "@/lib/swap-payments/terms";
import { pollTxStatus, TX_POLL_BUDGET_MS } from "@/lib/tx-status-poll";
import {
  signWithRecovery,
  walletNeverAsked,
  type BeforeWalletRequest,
} from "@/lib/wallet-signing-recovery";
import { trackWalletConnection } from "@/lib/wallet-tracking";
import { selectLanternWallet, trustedLanternOrigin, type LanternWallet } from "./lantern-wallet";
import { readPaymentAmount } from "./payment-amount.utils";
import {
  shortAddress,
  useDropForgottenConnection,
  useSavedWallet,
  walletName,
  wasForgotten,
} from "./saved-wallet";
import SavedWalletNotice from "./saved-wallet-notice";
import { connectSelectedWallet } from "./selected-wallet-connection";
import { readSwapPaymentSummary, saveSwapPaymentSummary } from "./swap-payment-summary";
import SwapQuotePreview, { usdc, xlm } from "./swap-quote-preview";
import TrustlineWarnings from "./trustline-warnings";
import { getWalletKit } from "./wallet-kit";

type Network = "testnet" | "mainnet";

/** What a wallet must offer here. Lantern's own frame has only the first three. */
type Connection = {
  address: string;
  walletId: string;
  signTransaction: (
    xdr: string,
    options: { address: string; networkPassphrase: string; beforeRequest: BeforeWalletRequest },
  ) => Promise<{ signedTxXdr: string }>;
  assertUsable?: () => void;
  confirmAccount?: () => Promise<void>;
};

type Quote = {
  prepared: SwapPrepareResponse;
  hash: string;
  payer: string;
  clock: QuoteClock;
  /** When it expires by this device's clock, for display only. */
  shownExpiry: string;
};

/** The states of docs/design/2026-12-28-quote-approval.md, "States". */
type View =
  | { kind: "amount" | "connecting" | "quoting" }
  | { kind: "quoted" | "submitting"; quote: Quote }
  | { kind: "signing"; quote: Quote; wallet: string | null }
  | { kind: "resolving"; hash: string; why: "expired" | "unclear" }
  | { kind: "confirming"; hash: string; note?: string }
  | { kind: "refused"; hash: string; reason: string }
  | { kind: "expired" | "unknown" | "paid" | "failed"; hash: string };

const BUSY: ReadonlySet<View["kind"]> = new Set([
  "connecting",
  "quoting",
  "signing",
  "resolving",
  "submitting",
  "confirming",
  "refused",
]);

const DEADLINE_CHECK_MS = 500;
/** Longer than the server's own limit for one request. */
const SUBMIT_ANSWER_TIMEOUT_MS = 30_000;
/** A closed ledger past the time limit proves expiry. That takes seconds; this leaves room. */
const EXPIRY_PROOF_MS = 30_000;

const PRIMARY =
  "bg-primary px-md text-label-md text-on-primary inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg py-3 text-center font-mono font-bold transition-all duration-200 hover:-translate-y-px hover:shadow-[0_0_24px_rgba(255,177,196,0.55)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:shadow-none motion-reduce:transition-none";
const SECONDARY =
  "text-secondary text-label-sm min-h-11 w-full rounded-lg font-mono underline disabled:opacity-50";

const SubmitAnswerSchema = z.object({
  data: z.object({
    txHash: z.string(),
    status: z.enum(["SUCCESS", "FAILED", "PENDING", "UNKNOWN", "REJECTED"]),
    error: z.object({ code: z.string() }).optional(),
  }),
});

const timeLeftMs = (quote: Quote) => quoteTimeLeftMs(quote.clock, quote.prepared);
const canStillSign = (quote: Quote) => timeLeftMs(quote) > SWAP_SIGN_CUTOFF_SECONDS * 1000;

/** Stops waiting when the signal aborts: an extension may never answer. */
function untilAborted<T>(signal: AbortSignal, action: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    else
      action()
        .then(resolve, reject)
        .finally(() => signal.removeEventListener("abort", abort));
  });
}

/** Calls `onExpired` at the quote's time limit, or at the first chance after it: a phone pauses
 * this page's timers while its wallet is open. */
function watchTimeLimit(quote: Quote, onExpired: () => void): () => void {
  const check = () => {
    if (timeLeftMs(quote) > 0) return;
    stop();
    onExpired();
  };
  const timer = setInterval(check, DEADLINE_CHECK_MS);
  document.addEventListener("visibilitychange", check);
  function stop() {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", check);
  }
  return stop;
}

/** The next state after a submission answer. Only the network, never this answer, makes a refusal
 * final. docs/design/2026-12-28-quote-approval.md, "Submission answers". */
async function submitPayment(
  deploymentId: string,
  hash: string,
  signedXdr: string,
): Promise<"SUCCESS" | "FAILED" | "EXPIRED" | View> {
  const unclear = (note: string): View => ({ kind: "confirming", hash, note });
  const lost = unclear("We couldn’t confirm that the payment was sent. Checking the network.");
  try {
    const response = await fetch(
      `/api/deployments/${deploymentId}/protected-swap/submit?wait=false`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ signedXdr }),
        signal: AbortSignal.timeout(SUBMIT_ANSWER_TIMEOUT_MS),
      },
    );
    const body: unknown = await response.json();
    if (response.status === 422 || response.status === 409)
      return {
        kind: "refused",
        hash,
        reason: apiError(body, "This payment was refused.").message,
      };
    if (!response.ok) return lost;
    const { data } = SubmitAnswerSchema.parse(body);
    if (data.txHash !== hash) return lost;
    switch (data.status) {
      case "SUCCESS":
      case "FAILED":
        return data.status;
      case "PENDING":
        return { kind: "confirming", hash };
      case "UNKNOWN":
        return unclear(
          "We couldn’t tell whether the network received this payment. Don’t pay again until this is known.",
        );
      case "REJECTED":
        return data.error?.code === "EXPIRED"
          ? "EXPIRED"
          : { kind: "refused", hash, reason: "The network didn’t accept this payment." };
      default: {
        const unknown: never = data.status;
        throw new Error(`Unknown status: ${String(unknown)}`);
      }
    }
  } catch {
    return lost;
  }
}

function PageShell({
  flowName,
  network,
  children,
}: {
  flowName: string;
  network: Network;
  children: ReactNode;
}) {
  return (
    <main className="bg-surface text-on-surface p-md flex min-h-screen flex-col items-center justify-center">
      <div className="space-y-md w-full max-w-md">
        <div className="space-y-1 text-center">
          <p data-testid="network-chip" className="text-label-sm text-primary font-mono">
            / PAY · {network.toUpperCase()}
          </p>
          <h1 className="font-display text-[32px] leading-[1.1] font-semibold tracking-[-0.02em] break-words">
            {flowName}
          </h1>
        </div>
        <div className="glass-panel p-md space-y-md rounded-xl">{children}</div>
        <p className="text-label-sm text-on-surface-variant text-center font-mono">
          <Link
            href="/dashboard"
            className="hover:text-primary inline-flex min-h-11 items-center transition-colors"
          >
            Back to Paiflow
          </Link>
        </p>
      </div>
    </main>
  );
}

/** For a deployment whose record doesn't match a protected swap. It never offers the old payment. */
export function SwapPaymentUnavailable({
  flowName,
  network,
}: {
  flowName: string;
  network: Network;
}) {
  return (
    <PageShell flowName={flowName} network={network}>
      <h2 className="font-display text-xl font-semibold">This payment page can’t take payments</h2>
      <p className="text-body-sm text-on-surface-variant">
        Its deployment record doesn’t match its flow, so Paiflow can’t show what you would be paying
        for. Contact whoever sent you this page.
      </p>
    </PageShell>
  );
}

/**
 * Pays a protected Receive → Swap → Pay deployment: connect, get a quote, approve it, sign that
 * exact transaction, submit it. The design, and the reason for each safety rule here, is in
 * docs/design/2026-12-28-quote-approval.md.
 */
export default function SwapPaymentForm({
  deploymentId,
  flowName,
  network,
  trustlineCheck,
}: {
  deploymentId: string;
  flowName: string;
  network: Network;
  trustlineCheck?: Promise<TrustlineCheck[]>;
}) {
  const [view, setView] = useState<View>({ kind: "amount" });
  const [ready, setReady] = useState(false);
  const [amount, setAmount] = useState("");
  const [amountError, setAmountError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The terms of the payment on screen, kept once its quote is gone. */
  const [shown, setShown] = useState<{ hash: string; terms: SwapPaymentTerms } | null>(null);
  const [inLantern, setInLantern] = useState(false);
  const savedWallet = useSavedWallet(network);
  const recordKey = contractCallPendingKey(deploymentId, network);

  const life = useRef(new AbortController());
  const acting = useRef(false);
  /** The payment signed on this page, for analytics only. */
  const signed = useRef<{ hash: string; payer: string; startedAt: number } | null>(null);
  const lantern = useRef<LanternWallet | null>(null);
  const link = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // One connection serves one signing attempt. `run` ends the connection it was made with.
  const connection = useRef<Connection | null>(null);
  const run = useRef<AbortController | null>(null);

  const busy = BUSY.has(view.kind);
  const hash = "hash" in view ? view.hash : "quote" in view ? view.quote.hash : null;
  const terms = hash !== null && shown?.hash === hash ? shown.terms : null;

  function dropConnection() {
    run.current?.abort(new Error("Wallet action ended."));
    run.current = null;
    connection.current = null;
  }
  useDropForgottenConnection(connection, savedWallet, busy, () => {
    dropConnection();
    if (view.kind !== "quoted") return;
    // It was never given to a wallet, so another quote can replace it at once.
    setView({ kind: "amount" });
    setProblem("That quote was for the wallet you removed. Get a new quote to pay with another.");
  });

  useLayoutEffect(() => {
    setInLantern(Boolean(trustedLanternOrigin()));
    const wallet = network === "testnet" ? selectLanternWallet(network) : null;
    lantern.current = wallet;
    return () => {
      wallet?.disconnect();
      lantern.current = null;
    };
  }, [network]);

  useEffect(() => {
    life.current = new AbortController();
    const { signal } = life.current;
    track("trigger_page_viewed", { deployment_id: deploymentId });
    // Deferred, so that an effect React runs and undoes at once never takes the lock.
    const timer = setTimeout(() => void recover());
    return () => {
      clearTimeout(timer);
      life.current.abort(new Error("Page closed."));
      dropConnection();
      acting.current = false;
    };

    async function recover() {
      link.current = new URLSearchParams(window.location.search).get("amount");
      const summary = readSwapPaymentSummary(deploymentId, network);
      if (summary?.quote) setShown(summary.quote);
      setAmount(
        summary && (summary.link === link.current || summary.result)
          ? summary.amount
          : (link.current ?? ""),
      );
      const record = readRecord();
      setReady(true);
      if (record) await followRecord(record);
      else if (record === null && summary?.quote && summary.result && !signal.aborted)
        setView({ kind: summary.result, hash: summary.quote.hash });
    }
    // Once per page: a remount only follows what is recorded, and never prepares or sends.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deploymentId, network]);

  // Whatever was focused is often gone, so take the reader to what replaced it.
  const previousKind = useRef(view.kind);
  useEffect(() => {
    if (previousKind.current === view.kind) return;
    previousKind.current = view.kind;
    if (view.kind === "amount") field.current?.focus();
    else heading.current?.focus();
  }, [view.kind]);

  const closed = () => life.current.signal.aborted;

  /** The pending record of this deployment, or `undefined` if storage can't be trusted. */
  function readRecord(): PendingContractCall | null | undefined {
    try {
      return readPendingContractCall(recordKey);
    } catch {
      setProblem(
        "This browser’s record of the last payment can’t be read, so Paiflow can’t tell whether it is finished. Check your wallet’s history before paying again.",
      );
      return undefined;
    }
  }
  function assertNoOtherAction() {
    assertNoPendingDeploymentRequest(deploymentId, network);
    const approval = readAllowancePendingHash(deploymentId, network);
    if (approval)
      throw new Error(
        `Approval ${approval} is unresolved. Check its status on the allowance page before paying.`,
      );
  }
  function remember(quote?: { hash: string; terms: SwapPaymentTerms }, result?: "paid" | "failed") {
    saveSwapPaymentSummary(deploymentId, network, { amount, link: link.current, quote, result });
  }
  function reportFailure(error: unknown, stage: "wallet" | "prepare" | "sign", txHash?: string) {
    const { errorClass, errorCode } = classifyError(error);
    track("trigger_failed", {
      deployment_id: deploymentId,
      stage,
      error_class: errorClass,
      error_code: errorCode,
      ...(txHash ? { tx_hash: txHash } : {}),
    });
  }

  /** Null when the payer cancels. `required` is the payer of a quote that is still valid. */
  async function connect(signal: AbortSignal, required?: string): Promise<Connection | null> {
    if (trustedLanternOrigin()) {
      const wallet = lantern.current;
      if (!wallet)
        throw new Error(
          network === "testnet"
            ? "Lantern is unavailable in this frame. Reload Paiflow in Lantern’s Apps tab."
            : "Lantern public payments currently support Testnet only.",
        );
      const { address } = await wallet.getAddress({ signal });
      if (required && address !== required)
        throw new Error(
          `This quote is for ${shortAddress(required)}, and Lantern is using ${shortAddress(address)}. Switch back, or get a new quote.`,
        );
      return {
        address,
        walletId: "lantern",
        signTransaction: (xdr, options) => wallet.signTransaction(xdr, { ...options, signal }),
      };
    }
    const kit = await getWalletKit(network);
    return connectSelectedWallet(kit, network, signal, { shown: savedWallet, required });
  }
  async function openConnection(controller: AbortController, required?: string) {
    const selected = await connect(controller.signal, required);
    controller.signal.throwIfAborted();
    if (!selected) return null;
    void trackWalletConnection({
      address: selected.address,
      network,
      walletId: selected.walletId,
      surface: "trigger",
    });
    connection.current = selected;
    return selected;
  }

  async function prepare(amountStroops: string, payer: string, signal: AbortSignal) {
    // Before the request leaves, or the countdown could run late.
    const clock = startQuoteClock();
    const response = await fetch(`/api/deployments/${deploymentId}/protected-swap/prepare`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amount: amountStroops, userAddress: payer }),
      signal,
    });
    const body: unknown = await response.json();
    if (!response.ok) {
      const refusal = apiError(body, "Couldn’t get a quote. Try again.");
      const wait = response.status === 429 ? response.headers.get("retry-after") : null;
      if (wait && /^[1-9]\d{0,4}$/.test(wait))
        refusal.message = `${refusal.message.replace(/\.$/, "")}. Try again in ${wait} ${wait === "1" ? "second" : "seconds"}.`;
      throw refusal;
    }
    const parsed = SwapPrepareResponseSchema.safeParse((body as { data?: unknown } | null)?.data);
    if (
      !parsed.success ||
      parsed.data.network !== network ||
      parsed.data.terms.amountStroops !== amountStroops
    )
      throw new Error("Paiflow returned a quote this page can’t read. Reload and try again.");
    const { preparedWalletTransactionHash } = await import("@/lib/stellar/wallet-signature");
    const quote: Quote = {
      prepared: parsed.data,
      hash: preparedWalletTransactionHash(
        network,
        parsed.data.xdr,
        payer,
        parsed.data.networkPassphrase,
      ),
      payer,
      clock,
      shownExpiry: "",
    };
    quote.shownExpiry = new Date(Date.now() + timeLeftMs(quote)).toLocaleTimeString();
    return quote;
  }

  async function getQuote() {
    if (acting.current || !ready) return;
    const reading = readPaymentAmount(amount);
    if (!reading.payable || !reading.stroops) {
      setView({ kind: "amount" });
      setAmountError(reading.error ?? "Enter an amount above zero.");
      return;
    }
    acting.current = true;
    setProblem(null);
    setAmountError(null);
    // One signing attempt per connection: never start from the last one.
    dropConnection();
    const controller = new AbortController();
    run.current = controller;
    let stage: "wallet" | "prepare" = "wallet";
    try {
      const record = readRecord();
      if (record === undefined) return;
      if (record) {
        await followRecord(record);
        return;
      }
      assertNoOtherAction();
      track("trigger_started", {
        deployment_id: deploymentId,
        mode: "trigger",
        amount_stroops: reading.stroops,
      });
      remember();
      setView({ kind: "connecting" });
      const selected = await untilAborted(controller.signal, () => openConnection(controller));
      if (!selected) {
        setView({ kind: "amount" });
        return;
      }
      stage = "prepare";
      setView({ kind: "quoting" });
      const quote = await untilAborted(controller.signal, () =>
        prepare(reading.stroops!, selected.address, controller.signal),
      );
      const kept = { hash: quote.hash, terms: quote.prepared.terms };
      setShown(kept);
      remember(kept);
      reopen(quote);
    } catch (error) {
      if (closed()) return;
      setView({ kind: "amount" });
      // The payer pressed Cancel.
      if (controller.signal.aborted) return;
      dropConnection();
      reportFailure(error, stage);
      setProblem(friendlyError(error, "Couldn’t get a quote. Try again.").message);
    } finally {
      acting.current = false;
    }
  }

  async function approve(quote: Quote) {
    if (acting.current) return;
    setProblem(null);
    if (!canStillSign(quote)) {
      setView({ kind: "expired", hash: quote.hash });
      return;
    }
    acting.current = true;
    signed.current = { hash: quote.hash, payer: quote.payer, startedAt: Date.now() };
    try {
      let next = null as View | null;
      await withContractCallLock(recordKey, async () => {
        next = await signAndSubmit(quote);
      });
      // The lock was released with the attempt. Following its record takes it again.
      if (next && !closed()) await follow(next, timeLeftMs(quote) + EXPIRY_PROOF_MS);
    } catch (error) {
      if (closed()) return;
      // Without a record nothing was given to the wallet, such as when another tab has the lock.
      // With one it may be the other tab's payment, so point at that and not at this quote.
      const record = readRecord();
      if (record === null) reopen(quote);
      else setView({ kind: "unknown", hash: record?.txHash ?? quote.hash });
      setProblem(friendlyError(error).message);
    } finally {
      acting.current = false;
    }
  }

  /** Back to a quote that was not signed. */
  function reopen(quote: Quote) {
    setView(
      canStillSign(quote) ? { kind: "quoted", quote } : { kind: "expired", hash: quote.hash },
    );
  }

  /** Under the lock. Returns the state to go on from when the payment's fate is still open. */
  async function signAndSubmit(quote: Quote): Promise<View | null> {
    const { xdr, networkPassphrase } = quote.prepared;
    const controller = run.current ?? new AbortController();
    run.current = controller;
    const { signal } = controller;
    let timedOut = false;
    const expire = () => {
      timedOut = true;
      controller.abort(new Error("This quote expired."));
    };
    const stopWatching = watchTimeLimit(quote, expire);
    let signedXdr: string;
    try {
      setView({ kind: "signing", quote, wallet: null });
      const answer = await untilAborted(signal, async () => {
        const held = connection.current;
        const wallet =
          held && !wasForgotten(held) ? held : await openConnection(controller, quote.payer);
        if (!wallet) throw new Error("Connect your wallet to sign. Nothing was signed.");
        setView({ kind: "signing", quote, wallet: walletName(wallet.walletId) });
        return signWithRecovery({
          network,
          xdr,
          address: quote.payer,
          networkPassphrase,
          check: () => signal.throwIfAborted(),
          confirmAccount: wallet.confirmAccount,
          save: (attempt) => {
            // The last check before the wallet is asked: connecting and confirming the account
            // took time after the press. Throwing here leaves no record.
            if (!canStillSign(quote))
              throw new Error("This quote expired before your wallet was asked to sign.");
            if (attempt.txHash !== quote.hash)
              throw new Error("The payment changed after you approved it. Nothing was signed.");
            wallet.assertUsable?.();
            assertNoOtherAction();
            savePendingContractCall(recordKey, attempt);
          },
          read: () => readPendingContractCall(recordKey),
          clearRejected: (attempt) => rejectPendingContractCallSigning(recordKey, attempt),
          sign: () =>
            wallet.signTransaction(xdr, {
              address: quote.payer,
              networkPassphrase,
              // The account was read again after `save`, and the page may have been paused.
              beforeRequest: () => {
                if (timeLeftMs(quote) <= 0)
                  throw walletNeverAsked(
                    new Error("This quote expired before your wallet was asked to sign."),
                  );
              },
            }),
        });
      });
      signal.throwIfAborted();
      if (timeLeftMs(quote) <= 0) {
        expire();
        signal.throwIfAborted();
      }
      assertNoOtherAction();
      markPendingContractCallSubmitted(recordKey, answer.attempt);
      signedXdr = answer.signedTxXdr;
    } catch (error) {
      if (closed()) return null;
      reportFailure(error, "sign", quote.hash);
      const record = readRecord();
      if (record === null) {
        // The wallet refused, or was never asked: this quote can be signed again or replaced.
        reopen(quote);
        if (canStillSign(quote)) setProblem(friendlyError(error).message);
        return null;
      }
      if (record === undefined) {
        // Storage can't say whether the wallet was asked.
        setView({ kind: "unknown", hash: quote.hash });
        return null;
      }
      if (record.txHash !== quote.hash) return pendingView(record);
      if (!timedOut) setProblem(friendlyError(error).message);
      return { kind: "resolving", hash: quote.hash, why: timedOut ? "expired" : "unclear" };
    } finally {
      stopWatching();
      dropConnection();
    }
    // From here the network may have it. Neither leaving the page nor a lost answer changes that.
    setView({ kind: "submitting", quote });
    const answer = await submitPayment(deploymentId, quote.hash, signedXdr);
    if (typeof answer === "string") {
      settle(quote.hash, answer);
      return null;
    }
    await confirm(answer, timeLeftMs(quote) + EXPIRY_PROOF_MS);
    return null;
  }

  function pendingView(record: PendingContractCall): View {
    return record.phase === "signing"
      ? { kind: "resolving", hash: record.txHash, why: "unclear" }
      : { kind: "confirming", hash: record.txHash };
  }
  /** After a reload the time left is unknown, so allow for a whole quote. */
  const followRecord = (record: PendingContractCall) =>
    follow(pendingView(record), SWAP_VALIDITY_SECONDS * 1000 + EXPIRY_PROOF_MS);

  async function follow(next: View, budgetMs: number) {
    if (!("hash" in next)) return;
    setView(next);
    try {
      await withContractCallLock(recordKey, () => confirm(next, budgetMs));
    } catch (error) {
      if (closed()) return;
      setView({ kind: "unknown", hash: next.hash });
      setProblem(friendlyError(error).message);
    }
  }
  /** Under the lock: ask for the final answer. A refusal from our server is not one. */
  async function confirm(next: View, budgetMs: number) {
    if (!("hash" in next)) return;
    if (!closed()) setView(next);
    if (next.kind === "refused") setProblem(next.reason);
    let status: string;
    try {
      ({ status } = await pollTxStatus(
        deploymentId,
        next.hash,
        life.current.signal,
        undefined,
        Math.max(TX_POLL_BUDGET_MS, budgetMs),
      ));
    } catch {
      if (!closed()) setView({ kind: "unknown", hash: next.hash });
      return;
    }
    if (status === "SUCCESS" || status === "FAILED" || status === "EXPIRED")
      settle(next.hash, status, next.kind === "resolving");
    else if (!closed()) setView({ kind: "unknown", hash: next.hash });
  }

  /** The one place a record is released once the wallet may have signed: a final answer about its
   * own hash. */
  function settle(
    settled: string,
    status: "SUCCESS" | "FAILED" | "EXPIRED",
    clearProblem = status !== "EXPIRED",
  ) {
    const result = { SUCCESS: "paid", FAILED: "failed", EXPIRED: "expired" }[status] as
      | "paid"
      | "failed"
      | "expired";
    // Kept before the record goes, and even if the payer has left: on return the page must not
    // look as if nothing had been paid.
    const summary = readSwapPaymentSummary(deploymentId, network);
    if (result !== "expired" && summary?.quote?.hash === settled)
      saveSwapPaymentSummary(deploymentId, network, { ...summary, result });
    clearPendingContractCall(recordKey, settled);
    if (closed()) return;
    if (clearProblem || status === "SUCCESS") setProblem(null);
    const own = signed.current?.hash === settled ? signed.current : null;
    if (own && result === "paid")
      track("trigger_succeeded", {
        deployment_id: deploymentId,
        tx_hash: settled,
        signer_address: own.payer,
        elapsed_ms: Date.now() - own.startedAt,
      });
    setView({ kind: result, hash: settled });
  }
  function startOver(text = "") {
    dropConnection();
    saveSwapPaymentSummary(deploymentId, network, null);
    setShown(null);
    setAmount(text);
    setAmountError(null);
    setProblem(null);
    setView({ kind: "amount" });
  }
  function checkStatus() {
    if (view.kind !== "unknown" || acting.current) return;
    acting.current = true;
    setProblem(null);
    void follow({ kind: "confirming", hash: view.hash }, TX_POLL_BUDGET_MS).finally(() => {
      acting.current = false;
    });
  }
  // A phone pauses this page while its wallet is open, and the wait can run out meanwhile.
  const recheck = useRef(checkStatus);
  useEffect(() => {
    recheck.current = checkStatus;
  });
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") recheck.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  const quote = "quote" in view ? view.quote : null;
  const progress = progressText(view);
  const reading = readPaymentAmount(amount);
  const fieldError = reading.error ?? amountError;
  const connectFirst = !savedWallet || inLantern;
  const quoteLabel = connectFirst ? "CONNECT WALLET & GET QUOTE" : "GET QUOTE";
  const showAmount =
    view.kind === "amount" || view.kind === "connecting" || view.kind === "quoting";
  const title = {
    amount: "Pay with XLM",
    connecting: "Pay with XLM",
    quoting: "Pay with XLM",
    quoted: "Approve this payment",
    signing: "Approve this payment",
    submitting: "Payment in progress",
    confirming: "Payment in progress",
    resolving: "Checking this payment",
    refused: "Payment not accepted",
    expired: "This quote expired",
    unknown: "Payment status unknown",
    paid: "Payment confirmed",
    failed: "Payment failed",
  }[view.kind];

  return (
    <PageShell flowName={flowName} network={network}>
      <h2
        ref={heading}
        tabIndex={-1}
        className="font-display text-xl font-semibold outline-none"
        data-testid="swap-payment-state"
        data-state={view.kind}
      >
        {title}
      </h2>

      {showAmount && (
        <form
          noValidate
          className="space-y-md"
          onSubmit={(event) => {
            event.preventDefault();
            void getQuote();
          }}
        >
          <p className="text-body-sm text-on-surface-variant">
            Your XLM is swapped to USDC and paid to the recipient in one transaction. You’ll see the
            quote before you sign.
          </p>
          <div>
            <label
              htmlFor="swap-amount"
              className="text-label-sm text-on-surface-variant font-mono uppercase"
            >
              Amount (XLM)
            </label>
            <input
              ref={field}
              id="swap-amount"
              // No inputMode: "decimal" gives comma regions an iPhone keypad with no dot.
              type="text"
              autoComplete="off"
              placeholder="e.g. 5"
              value={amount}
              disabled={busy || !ready}
              onChange={(event) => {
                setAmount(event.target.value);
                setAmountError(null);
              }}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? "swap-amount-error" : undefined}
              className="border-outline-variant bg-surface-container-lowest text-on-surface placeholder:text-on-surface-muted focus-visible:border-secondary focus-visible:ring-secondary mt-1 min-h-11 w-full rounded-lg border px-3 font-mono text-base outline-none focus-visible:ring-1 disabled:opacity-60"
              data-testid="trigger-amount"
            />
            <p
              id="swap-amount-error"
              aria-live="polite"
              className={fieldError ? "text-label-sm text-error mt-1 font-mono" : "sr-only"}
              data-testid="amount-error"
            >
              {fieldError ?? ""}
            </p>
          </div>
          {!inLantern && <SavedWalletNotice network={network} disabled={busy} />}
          <button type="submit" disabled={busy || !ready} className={PRIMARY}>
            {quoteLabel}
          </button>
          {(view.kind === "connecting" || view.kind === "quoting") && (
            <button
              type="button"
              className={SECONDARY}
              onClick={() => run.current?.abort(new Error("Cancelled."))}
            >
              Cancel
            </button>
          )}
        </form>
      )}

      {/* Kept through every change of state, so that screen readers hear each step. */}
      <p
        role="status"
        className={progress ? "text-body-sm text-on-surface flex items-start gap-2" : "sr-only"}
      >
        {progress && (
          <>
            <span
              className="material-symbols-outlined text-primary animate-spin text-[18px] motion-reduce:animate-none"
              aria-hidden="true"
            >
              progress_activity
            </span>
            <span className="min-w-0 break-words">{progress}</span>
          </>
        )}
      </p>
      {problem && (
        <p
          role="alert"
          className="border-error/40 text-error text-body-sm rounded-lg border px-3 py-2 break-words"
        >
          {problem}
        </p>
      )}

      {view.kind === "unknown" && (
        <p className="text-body-sm">
          We couldn’t learn whether this payment went through. Don’t pay again until this is known.
        </p>
      )}
      {view.kind === "failed" && (
        <p className="text-body-sm">
          The payment failed. No XLM was swapped and no USDC was paid. You can try again.
        </p>
      )}
      {view.kind === "expired" && (
        <p className="text-body-sm">
          Nothing was paid, and this quote can’t be paid any more. Get a new quote to continue.
        </p>
      )}

      {/* Above the terms, so that nobody approves without passing it. */}
      {(showAmount || view.kind === "quoted") && trustlineCheck && (
        <Suspense fallback={null}>
          <TrustlineWarnings check={trustlineCheck} network={network} context="trigger" />
        </Suspense>
      )}

      {terms && (view.kind === "quoted" || view.kind === "signing" || view.kind === "expired") && (
        <SwapQuotePreview
          terms={terms}
          payer={quote?.payer}
          network={network}
          expiry={quote ? `At ${quote.shownExpiry}` : "Expired"}
          expired={view.kind === "expired"}
        />
      )}
      {hash && !quote && view.kind !== "expired" && (
        <PaymentSummary hash={hash} terms={terms} network={network} paid={view.kind === "paid"} />
      )}

      {view.kind === "quoted" && (
        <>
          {!inLantern && <SavedWalletNotice network={network} />}
          {/* In reach on a phone from the start: reading and signing share the quote's 50 seconds. */}
          <div className="bg-surface sticky bottom-0 z-10 py-3">
            <button type="button" className={PRIMARY} onClick={() => void approve(view.quote)}>
              APPROVE AND SIGN
            </button>
          </div>
          <button type="button" className={SECONDARY} onClick={() => startOver(amount)}>
            Change amount
          </button>
        </>
      )}
      {(view.kind === "expired" || view.kind === "failed") && (
        <div className="space-y-md">
          {!inLantern && <SavedWalletNotice network={network} />}
          <button type="button" className={PRIMARY} onClick={() => void getQuote()}>
            GET A NEW QUOTE
          </button>
          <button type="button" className={SECONDARY} onClick={() => startOver(amount)}>
            Change amount
          </button>
        </div>
      )}
      {view.kind === "unknown" && (
        <button type="button" className={PRIMARY} onClick={checkStatus}>
          CHECK STATUS
        </button>
      )}
      {view.kind === "paid" && (
        <button type="button" className={SECONDARY} onClick={() => startOver()}>
          Make another payment
        </button>
      )}
    </PageShell>
  );
}

function progressText(view: View): string | null {
  switch (view.kind) {
    case "connecting":
      return "Connecting to your wallet…";
    case "quoting":
      return "Getting a live quote…";
    case "signing":
      return view.wallet
        ? `Waiting for ${view.wallet}. Approve the payment there to continue.`
        : "Connecting to your wallet…";
    case "submitting":
      return "Sending payment…";
    case "resolving":
      return view.why === "expired"
        ? "This quote expired. Paiflow sent nothing. Making sure it can’t be paid…"
        : "We couldn’t tell whether your wallet signed. Paiflow sent nothing. Checking…";
    case "confirming":
      return view.note ?? "Waiting for the network…";
    case "refused":
      return "Making sure it can’t be paid…";
    case "amount":
    case "quoted":
    case "expired":
    case "unknown":
    case "paid":
    case "failed":
      return null;
    default: {
      const unknown: never = view;
      throw new Error(`Unknown state: ${JSON.stringify(unknown)}`);
    }
  }
}

/** One payment after it was signed. Without this tab's own copy of the terms, only its hash. */
function PaymentSummary({
  hash,
  terms,
  network,
  paid,
}: {
  hash: string;
  terms: SwapPaymentTerms | null;
  network: Network;
  paid: boolean;
}) {
  return (
    <dl className="space-y-3 font-mono text-sm" data-testid="payment-summary">
      {terms && (
        <>
          <div>
            <dt className="text-label-sm text-on-surface-variant">
              {paid ? "You paid" : "Amount"}
            </dt>
            <dd className="break-all">{xlm(terms.amountStroops)}</dd>
          </div>
          <div>
            <dt className="text-label-sm text-on-surface-variant">Recipient</dt>
            <dd className="break-all">{terms.recipient.address}</dd>
          </div>
          {paid && (
            <div>
              <dt className="text-label-sm text-on-surface-variant">Recipient got at least</dt>
              <dd className="break-all">{usdc(terms.recipient.minimumStroops)}</dd>
            </div>
          )}
        </>
      )}
      <div>
        <dt className="text-label-sm text-on-surface-variant">Transaction</dt>
        <dd>
          <span className="block text-xs break-all" data-testid="payment-hash">
            {hash}
          </span>
          <a
            href={stellarExpertTxUrl(hash, network)}
            target="_blank"
            rel="noreferrer noopener"
            className="text-secondary inline-flex min-h-11 items-center underline"
          >
            View on stellar.expert<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </dd>
      </div>
    </dl>
  );
}
