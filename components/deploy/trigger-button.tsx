"use client";

import { useRef, useState, useEffect, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { toastError } from "@/lib/friendly-toast";
import { usePollTxStatus } from "@/lib/hooks/use-poll-tx-status";
import { useSigningExpiry, type OutstandingSigning } from "@/lib/hooks/use-signing-expiry";
import { apiError } from "@/lib/friendly-error";
import { trackWalletConnection } from "@/lib/wallet-tracking";
import { track } from "@/lib/analytics/client";
import { classifyError } from "@/lib/analytics/classify-error";
import {
  allowancePendingKey,
  readAllowancePendingHash,
} from "@/lib/subscription/allowance-pending";
import {
  assertNoPendingDeploymentRequest,
  readPendingDeploymentRequest,
  deploymentRequestPendingKey,
} from "@/lib/deployment-request-pending";
import {
  CONTRACT_CALL_PENDING_EVENT,
  clearPendingContractCall,
  contractCallPendingKey,
  readPendingContractCall,
  savePendingContractCall,
  markPendingContractCallSubmitted,
  rejectPendingContractCallSigning,
  withContractCallLock,
  type PendingContractCall,
} from "@/lib/contract-call-pending";
import {
  signWithRecovery,
  readSigningRecovery,
  isSigningAttempt,
  type SigningRecovery,
  type SigningAttempt,
} from "@/lib/wallet-signing-recovery";
import { selectLanternWallet, trustedLanternOrigin, type LanternWallet } from "./lantern-wallet";
import { mobileWalletLink } from "./mobile-wallet-links";
import {
  FIRST_CONNECTION_STEP,
  OpenWalletButton,
  RetryWalletDialog,
  SENDING_REQUEST,
  showSigningPrompt,
  WALLET_NETWORK_UNREACHABLE,
} from "./mobile-wallet-picker";
import { mobilePickerWallets } from "./mobile-wallet-registry";
import { approvedMobileSession, type MobileWalletSession } from "./mobile-wallet-session";
import {
  forgetSavedWallet,
  isSameWallet,
  readSavedWallet,
  saveWallet,
  shortAddress,
  useSavedWallet,
  walletName,
  wasSavedByAnotherTab,
} from "./saved-wallet";
import SavedWalletNotice from "./saved-wallet-notice";
import {
  connectSelectedWallet,
  WALLET_CHANGED_IN_ANOTHER_TAB,
  WALLET_CONNECTION_ENDED,
  WALLET_IN_ANOTHER_TAB,
} from "./selected-wallet-connection";
import { walletConnectConnection, walletConnectIdentity } from "./wallet-connect-connection";
import {
  pairingFailure,
  PairingRetryError,
  withAnswerTimeout,
  type PairingRetryReason,
} from "./wallet-connect-pairing";
import { PENDING_WALLET_RETURN_KEY, pendingWalletReturn } from "./trigger-wallet-return";
import { WalletDialog } from "./wallet-dialog";
import { getCachedWalletKit, getWalletKit, type WalletConnectClient } from "./wallet-kit";
import {
  isPairingFresh,
  PAIRING_STALE_MARGIN_MS,
  pairingExpiresAt,
  stellarChainId,
  WALLET_CONNECT_UNCONFIGURED,
} from "./wallet-connect-config";

type TriggerButtonProps = {
  deploymentId: string;
  network: "testnet" | "mainnet";
  amount: string;
  isDeposit?: boolean;
  mode?: "trigger" | "allowance";
  templateKind?: "SUBSCRIPTION";
  disabled?: boolean;
};
type Attempt = {
  controller: AbortController;
  stage: "wallet" | "prepare" | "sign" | "submit" | "onchain" | "status_poll";
  startedAt: number;
  txHash?: string;
  dispatched: boolean;
  handoffStarted: boolean;
  /** Phones only: the dialog that leads to the wallet app. */
  prompt?: ReturnType<typeof showSigningPrompt>;
  /** Set only once the server has proven that the unsigned request can never land. */
  releaseExpired?: () => void;
};
type AllowancePending = SigningRecovery & { txHash: string; intent: string };
const REQUEST_EXPIRED = "That request expired and never went through. You can safely try again.";
type Pairing = {
  uri: string;
  approval: () => Promise<{ topic: string }>;
  expiresAt: number;
  network: "testnet" | "mainnet";
};
type Signer = {
  /** Lantern's in-frame wallet has none; it checks its identity when signing. */
  assertUsable?: () => void;
  /** Browser extensions only. */
  confirmAccount?: () => Promise<void>;
  signTransaction: (
    xdr: string,
    options: { address: string; networkPassphrase: string; signal?: AbortSignal },
  ) => Promise<{ signedTxXdr: string }>;
};
function isMobile() {
  return (
    typeof window !== "undefined" &&
    Boolean(
      window.matchMedia("(pointer:coarse)").matches ||
      /Android|webOS|iPhone|iPad|iPod|BlackBerry|Opera Mini/u.test(navigator.userAgent),
    )
  );
}

export function TriggerButton({
  deploymentId,
  network,
  amount,
  isDeposit,
  mode = "trigger",
  templateKind,
  disabled = false,
}: TriggerButtonProps) {
  const [busy, setBusy] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [pendingWallet, setPendingWallet] = useState<string | null>(null);
  const [showOpenWallet, setShowOpenWallet] = useState(false);
  const [sending, setSending] = useState(false);
  const [connectedWallet, setConnectedWallet] = useState<MobileWalletSession | null>(null);
  const [pairingState, setPairingState] = useState<"idle" | "preparing" | "ready" | "failed">(
    "idle",
  );
  const [retrying, setRetrying] = useState<{
    walletId: string;
    reason: PairingRetryReason;
    expired?: boolean;
  } | null>(null);
  const [pendingAllowance, setPendingAllowance] = useState<AllowancePending | null>(null);
  const pendingAllowanceHash = pendingAllowance?.txHash ?? null;
  const [allowanceMessage, setAllowanceMessage] = useState<string | null>(null);
  const [pendingCall, setPendingCall] = useState<PendingContractCall | null>(null);
  const pendingHash = pendingCall?.txHash ?? null;
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const [storageBlocked, setStorageBlocked] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const activeAttemptRef = useRef<Attempt | null>(null);
  // The wallet request this view is waiting on, and how to end it once it provably can't land.
  const signingRef = useRef<OutstandingSigning | null>(null);
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  const selectedWalletRef = useRef<string | null>(null);
  const readyRef = useRef<Pairing | null>(null);
  const pairingInFlightRef = useRef<Promise<void> | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prewarmEpochRef = useRef(0);
  const lanternRef = useRef<LanternWallet | null>(null);
  const lanternFrameRef = useRef(false);
  useLayoutEffect(() => {
    lanternFrameRef.current = Boolean(trustedLanternOrigin());
    const wallet = network === "testnet" ? selectLanternWallet(network) : null;
    lanternRef.current = wallet;
    return () => {
      wallet?.disconnect();
      if (lanternRef.current === wallet) lanternRef.current = null;
    };
  }, [network, mode, templateKind]);
  const pollTxStatus = usePollTxStatus();
  const isPublicAllowance = mode === "allowance";
  const allowanceStorageKey = allowancePendingKey(deploymentId, network);
  const pendingKey = contractCallPendingKey(deploymentId, network);
  const savedWallet = useSavedWallet(network);
  const boundAction = JSON.stringify([
    deploymentId,
    network,
    amount,
    mode,
    templateKind ?? null,
    !!isDeposit,
  ]);

  const isCurrent = (attempt: Attempt) =>
    activeAttemptRef.current === attempt && !attempt.controller.signal.aborted;
  const check = (attempt: Attempt) => {
    attempt.controller.signal.throwIfAborted();
    if (activeAttemptRef.current !== attempt) throw new Error("Wallet action ended.");
  };
  function createAttempt(startedAt = Date.now()): Attempt {
    const attempt: Attempt = {
      controller: new AbortController(),
      stage: "wallet",
      startedAt,
      dispatched: false,
      handoffStarted: false,
    };
    activeAttemptRef.current = attempt;
    return attempt;
  }
  function resetProgress() {
    setBusy(false);
    setShowPicker(false);
    setPendingWallet(null);
    setShowOpenWallet(false);
    setSending(false);
    setWaitingFor(null);
  }
  function finish(attempt: Attempt) {
    if (activeAttemptRef.current !== attempt) return;
    activeAttemptRef.current = null;
    if (!attempt.controller.signal.aborted) resetProgress();
  }
  function fail(error: unknown, attempt: Attempt, fallback: string) {
    if (!isCurrent(attempt)) return;
    const classified = classifyError(error);
    track("trigger_failed", {
      deployment_id: deploymentId,
      stage: attempt.stage,
      error_class: classified.errorClass,
      error_code: classified.errorCode,
      ...(attempt.txHash ? { tx_hash: attempt.txHash } : {}),
    });
    toastError(error, fallback);
  }
  // This signal owns UI/preparation only. Dispatched hashes reconcile without it.
  useLayoutEffect(() => {
    resetProgress();
    return () => {
      activeAttemptRef.current?.controller.abort();
      activeAttemptRef.current = null;
      signingRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundAction, disabled]);

  function readAllowance(): AllowancePending | null {
    const raw = localStorage.getItem(allowanceStorageKey);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    if (
      !value ||
      typeof value !== "object" ||
      !("txHash" in value) ||
      typeof value.txHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(value.txHash) ||
      !("intent" in value) ||
      typeof value.intent !== "string" ||
      !value.intent
    )
      throw new Error("Stored approval status is invalid. Resolve it before approving again.");
    return { txHash: value.txHash, intent: value.intent, ...readSigningRecovery(value) };
  }
  function saveAllowance(saved: AllowancePending) {
    if (readAllowance()) throw new Error("Resolve the pending approval before approving again.");
    localStorage.setItem(
      allowanceStorageKey,
      JSON.stringify({ txHash: saved.txHash, intent: saved.intent, ...readSigningRecovery(saved) }),
    );
    const actual = readAllowance();
    if (actual?.txHash !== saved.txHash || actual.intent !== saved.intent)
      throw new Error("Approval status could not be saved; no transaction was submitted.");
    window.dispatchEvent(new Event(CONTRACT_CALL_PENDING_EVENT));
  }
  function rejectAllowanceSigning(attempt: SigningAttempt) {
    if (isSigningAttempt(readAllowance(), attempt)) localStorage.removeItem(allowanceStorageKey);
    window.dispatchEvent(new Event(CONTRACT_CALL_PENDING_EVENT));
  }
  function markAllowanceSubmitted(attempt: SigningAttempt) {
    const actual = readAllowance();
    if (!isSigningAttempt(actual, attempt)) throw new Error("Signing attempt ended or changed.");
    localStorage.setItem(allowanceStorageKey, JSON.stringify({ ...actual, phase: "submitted" }));
    const saved = readAllowance();
    if (
      saved?.txHash !== attempt.txHash ||
      saved.phase !== "submitted" ||
      saved.attemptId !== attempt.attemptId
    )
      throw new Error("Approval status could not be saved. No transaction was submitted.");
    window.dispatchEvent(new Event(CONTRACT_CALL_PENDING_EVENT));
  }
  function clearAllowance(hash: string) {
    if (readAllowance()?.txHash === hash) localStorage.removeItem(allowanceStorageKey);
    window.dispatchEvent(new Event(CONTRACT_CALL_PENDING_EVENT));
  }
  function loadPending() {
    try {
      const generic = readPendingContractCall(pendingKey);
      const allowance = isPublicAllowance ? readAllowance() : null;
      setPendingCall(generic);
      setPendingAllowance(allowance);
      const otherAllowance = !isPublicAllowance && readAllowancePendingHash(deploymentId, network);
      const request = readPendingDeploymentRequest(
        deploymentRequestPendingKey(deploymentId, network),
      );
      setStorageBlocked(Boolean(otherAllowance) || Boolean(request));
      if (request)
        setStatusMessage(
          "A deployment request is unresolved. Check the original recipient-update status before another action.",
        );
      if (otherAllowance && !request)
        setStatusMessage(
          `Approval ${otherAllowance} is unresolved. Check its status on the allowance page before starting another action.`,
        );
      if (generic?.phase === "signing")
        setStatusMessage(
          `Signing outcome is unknown for ${generic.txHash}. No submission is recorded. Check its status before another action.`,
        );
      else if (!otherAllowance && !request) setStatusMessage(null);
      if (allowance?.phase === "signing")
        setAllowanceMessage(
          `Signing outcome is unknown for ${allowance.txHash}. No submission is recorded. Check approval status before another action.`,
        );
      else setAllowanceMessage(null);
      return { generic, allowance };
    } catch {
      setStorageBlocked(true);
      setStatusMessage(
        "Transaction status storage is unavailable or invalid. Resolve it before starting another action.",
      );
      throw new Error("Transaction status storage is unavailable or invalid.");
    } finally {
      setStorageReady(true);
    }
  }
  function trackSuccess(attempt: Attempt, address: string) {
    if (!isCurrent(attempt) || !attempt.txHash) return;
    track("trigger_succeeded", {
      deployment_id: deploymentId,
      tx_hash: attempt.txHash,
      signer_address: address,
      elapsed_ms: Date.now() - attempt.startedAt,
    });
  }
  async function reconcileHash(
    hash: string,
    current: () => boolean,
    onConfirmed?: () => void,
    onFailed?: (error: Error) => void,
    phase?: SigningRecovery["phase"],
  ) {
    try {
      const outcome = await pollTxStatus(deploymentId, hash);
      if (outcome.status === "EXPIRED") {
        clearPendingContractCall(pendingKey, hash);
        if (current()) setStatusMessage(REQUEST_EXPIRED);
        return;
      }
      if (outcome.status !== "SUCCESS" && outcome.status !== "FAILED")
        throw new Error("Transaction finality is unknown.");
      clearPendingContractCall(pendingKey, hash);
      if (current()) {
        setStatusMessage(null);
        if (outcome.status === "SUCCESS") {
          toast.success(
            mode === "allowance"
              ? "Allowance approved!"
              : isDeposit
                ? "Deposited!"
                : "Distribution triggered!",
          );
          onConfirmed?.();
        } else {
          const error = new Error(outcome.errorMessage ?? "Transaction failed on the network");
          if (onFailed) onFailed(error);
          else toastError(error, "Transaction failed");
        }
      }
    } catch {
      if (current())
        setStatusMessage(
          phase === "signing"
            ? `Signing outcome is still unknown for ${hash}. No submission is recorded. Check its status before another action.`
            : `Confirmation is still unknown for ${hash}. Check its status before starting another action.`,
        );
    }
  }
  function allowanceStatusPath(saved: AllowancePending) {
    return `/api/deployments/${deploymentId}/subscription-allowance/status?intent=${encodeURIComponent(saved.intent)}`;
  }
  async function reconcileAllowance(
    saved: AllowancePending,
    current: () => boolean,
    onConfirmed?: () => void,
  ) {
    if (current()) setAllowanceMessage(`Checking approval ${saved.txHash}`);
    try {
      const outcome = await pollTxStatus(
        deploymentId,
        saved.txHash,
        undefined,
        allowanceStatusPath(saved),
      );
      if (outcome.status !== "SUCCESS" && outcome.status !== "FAILED")
        throw new Error("Approval finality is unknown.");
      clearAllowance(saved.txHash);
      if (current()) {
        if (outcome.status === "SUCCESS") {
          setAllowanceMessage(`Allowance confirmed: ${saved.txHash}`);
          toast.success("Allowance approved!");
          onConfirmed?.();
        } else
          setAllowanceMessage(
            `${outcome.errorMessage ?? "Approval failed on the network"}: ${saved.txHash}. You can try again.`,
          );
      }
    } catch {
      if (current())
        setAllowanceMessage(
          saved.phase === "signing"
            ? `Signing outcome is still unknown for ${saved.txHash}. No submission is recorded. Check approval status before another action.`
            : `Confirmation is still unknown for ${saved.txHash}. Check its status before approving again.`,
        );
    }
  }
  async function checkPendingStatus() {
    if (activeAttemptRef.current && !activeAttemptRef.current.controller.signal.aborted) return;
    const attempt = createAttempt();
    setBusy(true);
    try {
      await withContractCallLock(pendingKey, async () => {
        const generic = readPendingContractCall(pendingKey);
        const allowance = isPublicAllowance ? readAllowance() : null;
        if (allowance) await reconcileAllowance(allowance, () => isCurrent(attempt));
        if (generic)
          await reconcileHash(
            generic.txHash,
            () => isCurrent(attempt),
            undefined,
            undefined,
            generic.phase,
          );
      });
    } catch {
      if (isCurrent(attempt))
        setStatusMessage(
          "Another tab may be checking this transaction. Its status remains unresolved.",
        );
    } finally {
      finish(attempt);
    }
  }
  useEffect(() => {
    setStorageReady(false);
    setStatusMessage(null);
    setAllowanceMessage(null);
    const refresh = () => {
      try {
        loadPending();
      } catch {
        /* Fail closed. */
      }
    };
    window.addEventListener("storage", refresh);
    window.addEventListener(CONTRACT_CALL_PENDING_EVENT, refresh);
    try {
      const saved = loadPending();
      if (saved.generic || saved.allowance) void checkPendingStatus();
    } catch {
      /* No signing without reliable recovery state. */
    }
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(CONTRACT_CALL_PENDING_EVENT, refresh);
    };
    // A remount only reconciles recorded hashes; never prepares or resubmits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingKey, isPublicAllowance]);

  const unsigned = [pendingAllowance, pendingCall].find((saved) => saved?.phase === "signing");
  useSigningExpiry({
    attemptId: unsigned?.attemptId,
    signingRef,
    isExpired: async (signal) => {
      if (!unsigned) return false;
      // An approval's intent carries its own bounds, so only its own route can prove expiry.
      const allowance = "intent" in unsigned;
      const response = await fetch(
        allowance
          ? allowanceStatusPath(unsigned as AllowancePending)
          : `/api/deployments/${deploymentId}/tx-status?txHash=${unsigned.txHash}`,
        { signal },
      );
      const data = response.ok ? (await response.json())?.data : null;
      return (
        data?.txHash === unsigned.txHash &&
        (allowance ? data.status === "FAILED" && data.expired === true : data.status === "EXPIRED")
      );
    },
    recheck: () => void checkPendingStatus(),
  });

  async function withAttempt(attempt: Attempt, action: () => Promise<void>) {
    await withContractCallLock(pendingKey, async () => {
      let onAbort!: () => void;
      const cancelled = new Promise<never>((_resolve, reject) => {
        onAbort = () => {
          if (!attempt.dispatched) reject(new Error("Action cancelled before submission."));
        };
        attempt.controller.signal.addEventListener("abort", onAbort, { once: true });
        if (attempt.controller.signal.aborted) onAbort();
      });
      const execute = async () => {
        check(attempt);
        assertNoPendingDeploymentRequest(deploymentId, network);
        if (readPendingContractCall(pendingKey) || readAllowancePendingHash(deploymentId, network))
          throw new Error("Resolve the pending transaction before starting another action.");
        await action();
      };
      try {
        await Promise.race([execute(), cancelled]);
      } catch (error) {
        if (!attempt.releaseExpired) throw error;
        // Still under the lock. Aborting has ended the wait, so a later signature is refused.
        attempt.releaseExpired();
        if (activeAttemptRef.current === attempt) {
          resetProgress();
          setStatusMessage(REQUEST_EXPIRED);
        }
      } finally {
        attempt.prompt?.close();
        attempt.controller.signal.removeEventListener("abort", onAbort);
      }
    });
  }
  async function submitTrigger(address: string, signer: Signer, attempt: Attempt) {
    check(attempt);
    const throughApp = isMobile() && !lanternRef.current;
    setSending(throughApp);
    if (throughApp) {
      attempt.prompt = showSigningPrompt(
        selectedWalletRef.current ?? "wallet_connect",
        address,
        attempt.controller.signal,
      );
    }
    attempt.stage = "prepare";
    toast.info("Preparing transaction...");
    const preparePath =
      mode === "allowance"
        ? `/api/deployments/${deploymentId}/subscription-allowance`
        : `/api/deployments/${deploymentId}/trigger`;
    const submitPath =
      mode === "allowance"
        ? `/api/deployments/${deploymentId}/subscription-allowance/submit`
        : `/api/deployments/${deploymentId}/submit-trigger`;
    const prepared = await fetch(preparePath, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amount, userAddress: address }),
      signal: attempt.controller.signal,
    });
    const body: unknown = await prepared.json();
    check(attempt);
    if (!prepared.ok) throw apiError(body, "Failed to prepare transaction");
    const data = body && typeof body === "object" && "data" in body ? body.data : null;
    if (!data || typeof data !== "object")
      throw new Error("Invalid prepared transaction response.");
    const xdr = "xdr" in data ? data.xdr : "unsignedXdr" in data ? data.unsignedXdr : null;
    const passphrase = "networkPassphrase" in data ? data.networkPassphrase : null;
    if (typeof xdr !== "string" || !xdr || typeof passphrase !== "string")
      throw new Error("Invalid prepared transaction response.");
    try {
      if (!lanternFrameRef.current) localStorage.removeItem("WALLETCONNECT_DEEPLINK_CHOICE");
    } catch {
      /* No redirect hints are needed. */
    }
    // Verify the server's opaque allowance protocol before recording its signing attempt.
    const intent = isPublicAllowance && "intent" in data ? data.intent : undefined;
    const quotedHash = isPublicAllowance && "txHash" in data ? data.txHash : undefined;
    if (
      isPublicAllowance &&
      (typeof intent !== "string" || !intent || typeof quotedHash !== "string")
    )
      throw new Error("Missing allowance approval intent.");
    attempt.stage = "sign";
    // For a wallet app this waits until the request is sent: it invites the user to switch away.
    if (!throughApp) toast.info("Awaiting signature...");
    const readSaved = () =>
      isPublicAllowance ? readAllowance() : readPendingContractCall(pendingKey);
    const clearUnsigned = (signing: SigningAttempt) =>
      isPublicAllowance
        ? rejectAllowanceSigning(signing)
        : rejectPendingContractCallSigning(pendingKey, signing);
    let outstanding: OutstandingSigning | null = null;
    const signed = await signWithRecovery({
      network,
      xdr,
      address,
      networkPassphrase: passphrase,
      check: () => check(attempt),
      confirmAccount: signer.confirmAccount,
      save: (signing) => {
        signer.assertUsable?.();
        assertNoPendingDeploymentRequest(deploymentId, network);
        if (
          isPublicAllowance
            ? readPendingContractCall(pendingKey)
            : readAllowancePendingHash(deploymentId, network)
        )
          throw new Error("Resolve the pending transaction before starting another action.");
        try {
          if (isPublicAllowance) {
            if (quotedHash !== signing.txHash)
              throw new Error("Mismatched allowance approval intent.");
            saveAllowance({ ...signing, intent: intent as string });
          } else savePendingContractCall(pendingKey, signing);
          outstanding = {
            attemptId: signing.attemptId,
            expire: () => {
              if (
                !isCurrent(attempt) ||
                attempt.dispatched ||
                !isSigningAttempt(readSaved(), signing)
              )
                return;
              attempt.releaseExpired = () => clearUnsigned(signing);
              attempt.controller.abort();
            },
          };
          signingRef.current = outstanding;
          setWaitingFor(walletName(selectedWalletRef.current ?? "wallet_connect"));
        } catch (error) {
          setStorageBlocked(true);
          setStatusMessage("Transaction status could not be saved. No signature was requested.");
          throw error;
        }
      },
      read: readSaved,
      clearRejected: clearUnsigned,
      sign: () =>
        signer.signTransaction(xdr, {
          address,
          networkPassphrase: passphrase,
          ...(lanternRef.current ? { signal: attempt.controller.signal } : {}),
        }),
    }).finally(() => {
      attempt.prompt?.close();
      // An aborted attempt can settle late; leave a newer attempt's entry alone.
      if (signingRef.current !== outstanding) return;
      signingRef.current = null;
      setWaitingFor(null);
      setSending(false);
      setShowOpenWallet(false);
    });
    check(attempt);
    const { txHash } = signed.attempt;
    attempt.txHash = txHash;
    attempt.stage = "submit";
    assertNoPendingDeploymentRequest(deploymentId, network);
    // The record written above is our own reservation; only the other protocol blocks it.
    if (
      isPublicAllowance
        ? readPendingContractCall(pendingKey)
        : readAllowancePendingHash(deploymentId, network)
    )
      throw new Error("Resolve the pending transaction before starting another action.");
    if (isPublicAllowance) {
      const saved = { ...signed.attempt, intent: intent as string, phase: "submitted" as const };
      markAllowanceSubmitted(signed.attempt);
      check(attempt);
      attempt.dispatched = true;
      toast.info("Submitting transaction...");
      // This established protocol retains its scoped intent separately. A 4xx
      // response is a definite pre-send refusal; transport/5xx remains unknown.
      const sending = (async (): Promise<Error | null> => {
        try {
          const response = await fetch(submitPath, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ signedXdr: signed.signedTxXdr, intent: saved.intent }),
          });
          const result = await response.json();
          if (!response.ok && response.status >= 400 && response.status < 500) {
            clearAllowance(txHash);
            if (isCurrent(attempt)) setAllowanceMessage(null);
            return apiError(result, "Approval refused");
          }
        } catch {
          /* Transport/5xx never proves the bytes were not sent. */
        }
        return null;
      })();
      // Preserve immediate definite refusals without letting a lost POST hold
      // reconciliation forever. This timer starts reads; it never clears state.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const first = await Promise.race([
        sending.then((refusal) => ({ settled: true, refusal })),
        new Promise<{ settled: boolean; refusal: Error | null }>((resolve) => {
          timer = setTimeout(() => resolve({ settled: false, refusal: null }), 2000);
        }),
      ]);
      if (timer) clearTimeout(timer);
      if (first.refusal) throw first.refusal;
      attempt.stage = "status_poll";
      const reconciling = reconcileAllowance(
        saved,
        () => isCurrent(attempt),
        () => trackSuccess(attempt, address),
      );
      if (!first.settled) {
        const lateRefusal = await Promise.race([sending, reconciling.then(() => null)]);
        if (lateRefusal) throw lateRefusal;
      }
      await reconciling;
      return;
    }
    markPendingContractCallSubmitted(pendingKey, signed.attempt);
    check(attempt);
    attempt.dispatched = true;
    toast.info("Submitting transaction...");
    // Only public hash state survives this boundary. Neither UI cancellation,
    // response loss nor a different response hash can discard/replace it.
    try {
      void fetch(submitPath, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ signedXdr: signed.signedTxXdr }),
      }).catch(() => {});
    } catch {
      // Even a synchronous transport error cannot prove non-dispatch.
    }
    attempt.stage = "status_poll";
    await reconcileHash(
      txHash,
      () => isCurrent(attempt),
      () => trackSuccess(attempt, address),
      (error) => {
        attempt.stage = "onchain";
        fail(error, attempt, "Transaction failed");
      },
    );
  }
  function rememberMobileSession(session: MobileWalletSession, attempt: Attempt) {
    check(attempt);
    setConnectedWallet(session);
    saveWallet(network, session);
  }
  /** Only once the request is sent: a phone may pause this page when its wallet app opens. */
  function offerOpenWallet(attempt: Attempt) {
    if (!isCurrent(attempt)) return;
    setSending(false);
    attempt.prompt?.ready();
    setShowOpenWallet(true);
    toast.info("Awaiting signature...");
  }
  function dropEndedWallet(client: WalletConnectClient) {
    const saved = readSavedWallet(network);
    if (!saved?.topic) return;
    if (
      wasSavedByAnotherTab(saved) &&
      !client.session.values.some((session) => session.topic === saved.topic)
    ) {
      toast.info(WALLET_IN_ANOTHER_TAB);
      return;
    }
    forgetSavedWallet(network, saved);
    toast.info(WALLET_CONNECTION_ENDED);
  }
  function removeWalletReturn(raw: string) {
    try {
      if (sessionStorage.getItem(PENDING_WALLET_RETURN_KEY) === raw)
        sessionStorage.removeItem(PENDING_WALLET_RETURN_KEY);
    } catch {
      /* Financial recovery never depends on this pairing hint. */
    }
  }
  async function runDesktopFlow(attempt: Attempt) {
    await withAttempt(attempt, async () => {
      const shared = await getWalletKit(network);
      check(attempt);
      const connection = await connectSelectedWallet(shared, network, attempt.controller.signal, {
        shown: savedWallet,
      });
      check(attempt);
      if (!connection) {
        toast.warning("Connection cancelled");
        return;
      }
      toast.success(
        `Connected: ${connection.address.slice(0, 6)}...${connection.address.slice(-4)}`,
      );
      void trackWalletConnection({
        address: connection.address,
        network,
        walletId: connection.walletId,
        surface: "trigger",
      });
      selectedWalletRef.current = connection.walletId;
      await submitTrigger(connection.address, connection, attempt);
    });
  }

  function schedulePairingRefresh(expiresAt: number, epoch: number) {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(
      () => {
        if (prewarmEpochRef.current === epoch) void beginPairing({ silent: true });
      },
      Math.max(expiresAt - PAIRING_STALE_MARGIN_MS - Date.now(), 1000),
    );
  }
  function beginPairing({ silent = false }: { silent?: boolean } = {}): Promise<void> {
    if (pairingInFlightRef.current) return pairingInFlightRef.current;
    const epoch = prewarmEpochRef.current;
    const current = () => prewarmEpochRef.current === epoch;
    let work!: Promise<void>;
    work = (async () => {
      if (!current()) return;
      readyRef.current = null;
      setPairingState("preparing");
      try {
        const { client, module, method } = await getWalletKit(network);
        if (!current()) return;
        if (!client || !module) throw new Error(WALLET_CONNECT_UNCONFIGURED);
        const { uri, approval } = await client.connect({
          requiredNamespaces: {
            stellar: { methods: [method], chains: [stellarChainId(network)], events: [] },
          },
        });
        if (!current()) return;
        if (!uri) throw new Error("WalletConnect returned no pairing URI");
        const expiresAt = pairingExpiresAt(uri);
        readyRef.current = { uri, approval, expiresAt, network };
        setPairingState("ready");
        schedulePairingRefresh(expiresAt, epoch);
      } catch (error) {
        if (current()) {
          setPairingState("failed");
          if (!silent) toastError(error, "Connection failed");
        }
      } finally {
        if (pairingInFlightRef.current === work) pairingInFlightRef.current = null;
      }
    })();
    pairingInFlightRef.current = work;
    return work;
  }
  useEffect(() => {
    const epoch = ++prewarmEpochRef.current;
    readyRef.current = null;
    pairingInFlightRef.current = null;
    setConnectedWallet(null);
    if (!lanternFrameRef.current && isMobile())
      void getWalletKit(network)
        .then(({ client }) => {
          if (prewarmEpochRef.current !== epoch) return;
          const remembered =
            client &&
            approvedMobileSession(readSavedWallet(network), client.session.values, network);
          if (remembered) setConnectedWallet(remembered);
          else void beginPairing({ silent: true });
        })
        .catch(() => {
          if (prewarmEpochRef.current === epoch) void beginPairing({ silent: true });
        });
    return () => {
      prewarmEpochRef.current++;
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
    // Pairings belong to the network, not changing amount/render callbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [network]);

  function openMobileWallet(walletId: string) {
    const attempt = activeAttemptRef.current;
    if (
      !attempt ||
      !isCurrent(attempt) ||
      busy ||
      attempt.handoffStarted ||
      !mobileWalletLink(walletId)
    )
      return;
    const pairing = readyRef.current;
    if (!pairing || pairing.network !== network || !isPairingFresh(pairing.expiresAt)) {
      void beginPairing();
      return;
    }
    try {
      assertNoPendingDeploymentRequest(deploymentId, network);
      if (readPendingContractCall(pendingKey) || readAllowancePendingHash(deploymentId, network))
        return;
    } catch {
      setStorageBlocked(true);
      return;
    }
    const pairingTopic = /^wc:([^@]+)@2\?/u.exec(pairing.uri)?.[1];
    if (!pairingTopic) {
      toast.error("Invalid wallet pairing URI");
      return;
    }
    const raw = JSON.stringify({
      boundAction,
      network,
      timestamp: attempt.startedAt,
      walletId,
      pairingTopic,
    });
    try {
      sessionStorage.setItem(PENDING_WALLET_RETURN_KEY, raw);
    } catch {
      /* Current-page pairing still works without reload recovery. */
    }
    // A native handoff consumes this approval. Even if it resolves after
    // cancellation, a later wallet choice must create its own fresh pairing.
    readyRef.current = null;
    setPairingState("idle");
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    attempt.handoffStarted = true;
    selectedWalletRef.current = walletId;
    setRetrying(null);
    setPendingWallet(walletId);
    setBusy(true);
    // Nothing awaited before native navigation: Android requires this tap.
    window.open(mobileWalletLink(walletId, pairing.uri)!, "_self", "noreferrer noopener");
    void completeMobileConnect(pairing, attempt, walletId, raw);
  }
  /** The tap on Try again: a new attempt, on the pairing prepared since the last one failed. */
  function retryWallet() {
    if (busy || !retrying) return;
    if (!isPairingFresh(readyRef.current?.expiresAt)) {
      setRetrying({ ...retrying, expired: true });
      void beginPairing({ silent: true });
      return;
    }
    createAttempt();
    openMobileWallet(retrying.walletId);
  }
  async function completeMobileConnect(
    pairing: Pairing,
    attempt: Attempt,
    walletId: string,
    raw: string,
  ) {
    let retry: PairingRetryReason | null = null;
    try {
      await withAttempt(attempt, async () => {
        const { client } = await getWalletKit(network);
        check(attempt);
        if (!client) throw new Error(WALLET_CONNECT_UNCONFIGURED);
        const session = await withAnswerTimeout(
          pairing.approval().catch((error: unknown) => {
            throw pairingFailure(error, network);
          }),
          attempt.controller.signal,
        );
        check(attempt);
        const approved = walletConnectIdentity(client, network, session.topic);
        const connection = walletConnectConnection(
          client,
          network,
          approved,
          attempt.controller.signal,
          () => offerOpenWallet(attempt),
        );
        readyRef.current = null;
        setPairingState("idle");
        if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
        removeWalletReturn(raw);
        rememberMobileSession({ ...approved, walletId }, attempt);
        setShowPicker(false);
        void trackWalletConnection({
          address: approved.address,
          network,
          walletId,
          surface: "trigger",
        });
        await submitTrigger(approved.address, connection, attempt);
      });
    } catch (error) {
      if (error instanceof PairingRetryError && isCurrent(attempt)) {
        retry = error.reason;
        const { errorClass, errorCode } = classifyError(error);
        track("trigger_failed", {
          deployment_id: deploymentId,
          stage: attempt.stage,
          error_class: errorClass,
          error_code: errorCode,
        });
      } else fail(error, attempt, "Connection failed");
      removeWalletReturn(raw);
    } finally {
      if (retry) {
        // Keep a dialog: a toast is easy to miss after switching apps (#1356).
        setRetrying({ walletId, reason: retry });
        setPendingWallet(null);
        setBusy(false);
        void beginPairing({ silent: true });
      } else finish(attempt);
    }
  }
  async function continueMobileSession() {
    const attempt = activeAttemptRef.current;
    if (!attempt || !isCurrent(attempt) || !connectedWallet || busy || attempt.handoffStarted)
      return;
    attempt.handoffStarted = true;
    setBusy(true);
    setShowPicker(false);
    selectedWalletRef.current = connectedWallet.walletId;
    let reconnect = false;
    try {
      assertNoPendingDeploymentRequest(deploymentId, network);
      if (readPendingContractCall(pendingKey) || readAllowancePendingHash(deploymentId, network))
        throw new Error("Resolve the pending transaction before starting another action.");
      await withAttempt(attempt, async () => {
        const { client } = await getWalletKit(network);
        check(attempt);
        // Another tab may have forgotten or replaced the wallet this dialog names.
        const session =
          client &&
          isSameWallet(readSavedWallet(network), connectedWallet) &&
          approvedMobileSession(connectedWallet, client.session.values, network);
        if (!client || !session) {
          setConnectedWallet(null);
          setShowPicker(true);
          void beginPairing();
          reconnect = true;
          if (client && isSameWallet(readSavedWallet(network), connectedWallet))
            dropEndedWallet(client);
          else toast.info(WALLET_CHANGED_IN_ANOTHER_TAB);
          return;
        }
        const connection = walletConnectConnection(
          client,
          network,
          session,
          attempt.controller.signal,
          () => offerOpenWallet(attempt),
        );
        await submitTrigger(session.address, connection, attempt);
      });
    } catch (error) {
      fail(error, attempt, "Payment failed");
    } finally {
      if (reconnect && isCurrent(attempt)) {
        attempt.handoffStarted = false;
        setBusy(false);
        setShowOpenWallet(false);
      } else finish(attempt);
    }
  }
  useEffect(() => {
    if (disabled || lanternFrameRef.current) return;
    let raw: string | null = null;
    try {
      raw = sessionStorage.getItem(PENDING_WALLET_RETURN_KEY);
    } catch {
      return;
    }
    if (!raw) return;
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      removeWalletReturn(raw);
      return;
    }
    const saved = pendingWalletReturn(data, boundAction, network);
    if (!saved) {
      removeWalletReturn(raw);
      toast.info("Reconnect your wallet to confirm this action.");
      return;
    }
    try {
      assertNoPendingDeploymentRequest(deploymentId, network);
      if (readPendingContractCall(pendingKey) || readAllowancePendingHash(deploymentId, network))
        return;
    } catch {
      return;
    }
    if (activeAttemptRef.current) return;
    const attempt = createAttempt(saved.timestamp);
    selectedWalletRef.current = saved.walletId;
    setBusy(true);
    const capturedRaw = raw;
    void (async () => {
      try {
        await withAttempt(attempt, async () => {
          const { client } = await getWalletKit(network);
          check(attempt);
          if (!client) throw new Error(WALLET_CONNECT_UNCONFIGURED);
          const sessions = client.session.values.filter(
            (session) => session.pairingTopic === saved.pairingTopic,
          );
          if (sessions.length !== 1)
            throw new Error(
              "No unique approved session found after returning from wallet. Reconnect to continue.",
            );
          const approved = walletConnectIdentity(client, network, sessions[0]!.topic);
          const connection = walletConnectConnection(
            client,
            network,
            approved,
            attempt.controller.signal,
            () => offerOpenWallet(attempt),
          );
          rememberMobileSession({ ...approved, walletId: saved.walletId }, attempt);
          removeWalletReturn(capturedRaw);
          await submitTrigger(approved.address, connection, attempt);
        });
      } catch (error) {
        removeWalletReturn(capturedRaw);
        fail(error, attempt, "Connection failed");
      } finally {
        finish(attempt);
      }
    })();
    // Resume only a fresh pairing bound to this exact visible action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundAction, disabled]);
  async function onTrigger() {
    if (
      disabled ||
      showPicker ||
      !storageReady ||
      storageBlocked ||
      pendingHash ||
      pendingAllowanceHash ||
      activeAttemptRef.current
    )
      return;
    if (!amount || !/^\d+$/.test(amount) || BigInt(amount) <= 0n) {
      toast.error("Enter a valid amount");
      return;
    }
    if (lanternFrameRef.current && network !== "testnet") {
      toast.error(
        "Lantern public payments currently support Testnet only. Open a Testnet deployment in Lantern.",
      );
      return;
    }
    if (lanternFrameRef.current && !lanternRef.current) {
      toast.error("Lantern is unavailable in this frame. Reload Paiflow in Lantern's Apps tab.");
      return;
    }
    const attempt = createAttempt();
    setStatusMessage(null);
    setShowOpenWallet(false);
    track("trigger_started", { deployment_id: deploymentId, mode, amount_stroops: amount });
    if (lanternRef.current) {
      const wallet = lanternRef.current;
      selectedWalletRef.current = "lantern";
      setBusy(true);
      try {
        await withAttempt(attempt, async () => {
          const { address } = await wallet.getAddress({ signal: attempt.controller.signal });
          check(attempt);
          void trackWalletConnection({ address, network, walletId: "lantern", surface: "trigger" });
          await submitTrigger(address, wallet, attempt);
        });
      } catch (error) {
        fail(error, attempt, isDeposit ? "Deposit failed" : "Trigger failed");
      } finally {
        finish(attempt);
      }
    } else if (isMobile()) {
      setRetrying(null);
      setShowPicker(true);
      const client = getCachedWalletKit(network)?.client;
      if (client) {
        // Read again for every action: another tab or screen may have changed or forgotten it.
        const session = approvedMobileSession(
          readSavedWallet(network),
          client.session.values,
          network,
        );
        setConnectedWallet(session);
        if (session) return;
        dropEndedWallet(client);
      }
      if (readyRef.current?.network === network && isPairingFresh(readyRef.current.expiresAt))
        setPairingState("ready");
      else void beginPairing();
    } else {
      setBusy(true);
      try {
        await runDesktopFlow(attempt);
      } catch (error) {
        fail(error, attempt, isDeposit ? "Deposit failed" : "Trigger failed");
      } finally {
        finish(attempt);
      }
    }
  }
  // While this page awaits the wallet's answer the outcome isn't unknown, only not given yet.
  const waiting = waitingFor !== null && !storageBlocked;
  const openWalletLink = selectedWalletRef.current && mobileWalletLink(selectedWalletRef.current);
  const dismissPicker = () => {
    if (busy) return;
    setShowPicker(false);
    // The pairing is deliberately kept: it was created on load, is
    // good for five minutes, and a cancel here is usually a change
    // of mind rather than a failure. An in-flight connect() cannot
    // be cancelled either way.
    activeAttemptRef.current?.controller.abort();
    activeAttemptRef.current = null;
  };
  return (
    <>
      {showPicker &&
        retrying &&
        createPortal(
          <RetryWalletDialog
            walletId={retrying.walletId}
            reason={retrying.reason}
            pairing={
              pairingState === "failed"
                ? { state: "failed", message: WALLET_NETWORK_UNREACHABLE }
                : pairingState === "ready"
                  ? { state: "ready" }
                  : { state: "preparing", expired: retrying.expired }
            }
            onTry={retryWallet}
            onPrepare={() => void beginPairing({ silent: true })}
            onCancel={dismissPicker}
            returnFocusRef={triggerRef}
          />,
          document.body,
        )}
      {showPicker &&
        !retrying &&
        createPortal(
          <WalletDialog
            title={
              connectedWallet
                ? mode === "allowance"
                  ? "Confirm Approval"
                  : "Confirm Payment"
                : "Select Wallet"
            }
            detail={
              connectedWallet
                ? `Review and sign in ${walletName(connectedWallet.walletId)}`
                : FIRST_CONNECTION_STEP
            }
            onDismiss={dismissPicker}
            dismissLabel="Cancel"
            dismissDisabled={busy}
            returnFocusRef={triggerRef}
            cover={
              busy && (
                <div
                  role="status"
                  className="bg-surface-container absolute inset-0 z-10 flex flex-col items-center justify-center"
                >
                  <span
                    className="material-symbols-outlined text-primary animate-spin text-2xl motion-reduce:animate-none"
                    aria-hidden="true"
                  >
                    progress_activity
                  </span>
                  <p className="text-label-sm text-on-background mt-2 font-medium">
                    {pendingWallet ? `Waiting for ${pendingWallet}…` : "Connecting…"}
                  </p>
                  <p className="text-body-sm text-on-background/60 mt-2 px-4 text-center">
                    {FIRST_CONNECTION_STEP}
                  </p>
                </div>
              )
            }
          >
            {connectedWallet ? (
              <>
                <button
                  type="button"
                  onClick={() => void continueMobileSession()}
                  disabled={busy}
                  title={connectedWallet.address}
                  className="bg-primary text-on-primary min-h-11 w-full rounded-xl p-3 font-medium disabled:opacity-50"
                >
                  {mode === "allowance" ? "Approve" : "Send"} with{" "}
                  {shortAddress(connectedWallet.address)}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    forgetSavedWallet(network);
                    setConnectedWallet(null);
                    void beginPairing();
                  }}
                  disabled={busy}
                  className="text-on-background min-h-11 w-full rounded-xl p-3 font-medium disabled:opacity-50"
                >
                  Use another wallet
                </button>
              </>
            ) : (
              mobilePickerWallets().map((wallet) => (
                <button
                  key={wallet.id}
                  type="button"
                  onClick={() => openMobileWallet(wallet.id)}
                  disabled={busy || pairingState !== "ready"}
                  className="bg-surface-container-high hover:bg-surface-container-highest disabled:hover:bg-surface-container-high flex w-full items-center gap-3 rounded-xl p-3 transition-colors disabled:opacity-50"
                >
                  <img src={wallet.icon} alt="" className="h-10 w-10 rounded-lg" />
                  <span className="text-label-sm text-on-background font-medium">
                    {wallet.name}
                  </span>
                </button>
              ))
            )}
            {!connectedWallet && pairingState !== "ready" && !busy && (
              <p role="status" className="text-body-sm text-on-background/60 text-center">
                {pairingState === "failed"
                  ? "Could not reach the wallet network. Close this and try again."
                  : "Preparing connection…"}
              </p>
            )}
          </WalletDialog>,
          document.body,
        )}
      <div className="mb-3 empty:hidden">
        {!lanternFrameRef.current && <SavedWalletNotice network={network} disabled={busy} />}
      </div>
      {/* Above the disabled button, so it is in view when the dialog has been hidden. */}
      {waiting && showOpenWallet && openWalletLink && (
        <div className="mb-3">
          <OpenWalletButton onClick={() => window.open(openWalletLink, "_self")}>
            OPEN {waitingFor?.toUpperCase()} TO SIGN
          </OpenWalletButton>
        </div>
      )}
      <button
        ref={triggerRef}
        onClick={onTrigger}
        disabled={
          disabled ||
          busy ||
          showPicker ||
          !storageReady ||
          storageBlocked ||
          Boolean(pendingHash) ||
          Boolean(pendingAllowanceHash)
        }
        className="bg-primary px-md text-label-md text-on-primary inline-flex w-full items-center justify-center gap-2 rounded-lg py-3 font-mono font-bold transition-all duration-200 hover:-translate-y-px hover:shadow-[0_0_24px_rgba(255,177,196,0.55)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:shadow-none"
      >
        {busy ? (
          <>
            <span className="material-symbols-outlined animate-spin text-[16px]">
              progress_activity
            </span>
            PROCESSING…
          </>
        ) : (
          <>
            <span className="material-symbols-outlined text-[16px]">send</span>
            {mode === "allowance"
              ? "CONNECT WALLET & APPROVE"
              : isDeposit
                ? "CONNECT WALLET & DEPOSIT"
                : "CONNECT WALLET & TRIGGER"}
          </>
        )}
      </button>

      {sending && (
        <p role="status" className="text-body-sm text-on-background/80 mt-3 text-center">
          {SENDING_REQUEST}
        </p>
      )}
      {waiting && !sending && (
        <p role="status" className="text-body-sm text-on-background/80 mt-3 text-center">
          Waiting for {waitingFor}. Approve the {mode === "allowance" ? "allowance" : "payment"}{" "}
          there to continue.
        </p>
      )}
      {statusMessage && !waiting && (
        <p role="status" className="text-label-sm text-on-background/80 mt-3 break-words">
          {statusMessage}
        </p>
      )}
      {pendingHash && !waiting && (
        <button
          disabled={busy}
          className="text-primary mt-3 w-full rounded border p-3 disabled:opacity-50"
          onClick={() => void checkPendingStatus()}
        >
          CHECK TRANSACTION STATUS
        </button>
      )}

      {isPublicAllowance && allowanceMessage && !waiting && (
        <p role="status" className="text-label-sm text-on-background/80 mt-3 break-all">
          {allowanceMessage}
        </p>
      )}
      {isPublicAllowance && pendingAllowanceHash && !waiting && (
        <button
          disabled={busy}
          className="text-primary mt-3 w-full rounded border p-3 disabled:opacity-50"
          onClick={() => void checkPendingStatus()}
        >
          CHECK APPROVAL STATUS
        </button>
      )}
    </>
  );
}
