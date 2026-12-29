"use client";

import { useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { mobileWalletLink } from "./mobile-wallet-links";
import { findMobileWallet, mobilePickerWallets } from "./mobile-wallet-registry";
import { isPairingFresh, pairingExpiresAt } from "./wallet-connect-config";
import { friendlyError, WALLET_RELAY_FAILURE } from "@/lib/friendly-error";
import type { ApprovedWalletConnection } from "./wallet-connect-connection";
import {
  PairingRetryError,
  type PairingRetryReason,
  type PairingSurface,
} from "./wallet-connect-pairing";
import { shortAddress, walletName } from "./saved-wallet";
import { WalletDialog } from "./wallet-dialog";

export const FIRST_CONNECTION_STEP =
  "Step 1 of 2: approve the connection, then come back here to sign.";
export const SENDING_REQUEST =
  "Sending the request to your wallet. Stay on this page for a moment.";
/** Sending normally takes a second or two. After this, let the user look at the page behind. */
const SLOW_SEND_MS = 15_000;

// WalletConnect replays this saved link on every signing request. A generic one left by its own
// sheet makes Chrome offer an unrelated wallet, such as MetaMask.
const DEEPLINK_CHOICE_KEY = "WALLETCONNECT_DEEPLINK_CHOICE";

function clearDeeplinkChoice() {
  try {
    localStorage.removeItem(DEEPLINK_CHOICE_KEY);
  } catch {
    /* Only a redirect hint; pairing and signing don't depend on it. */
  }
}

function mount(node: ReactNode): { render: (node: ReactNode) => void; unmount: () => void } {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => root.render(node));
  let mounted = true;
  return {
    render: (next) => {
      if (mounted) root.render(next);
    },
    unmount: () => {
      if (!mounted) return;
      mounted = false;
      host.remove();
      // A button inside this tree may be the caller; let its event finish first.
      queueMicrotask(() => root.unmount());
    },
  };
}

export function OpenWalletButton({
  onClick,
  children,
}: {
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="border-secondary/40 bg-secondary/10 text-secondary hover:bg-secondary/20 inline-flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-3 font-mono text-xs font-bold transition-colors"
    >
      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
        open_in_new
      </span>
      {children}
    </button>
  );
}

function WaitingDialog({
  name,
  onOpen,
  onCancel,
}: {
  name: string;
  onOpen: () => void;
  onCancel: () => void;
}) {
  return (
    <WalletDialog
      title={`Waiting for ${name}…`}
      detail={FIRST_CONNECTION_STEP}
      onDismiss={onCancel}
      dismissLabel="Cancel"
    >
      <OpenWalletButton onClick={onOpen}>OPEN {name.toUpperCase()}</OpenWalletButton>
    </WalletDialog>
  );
}

export const WALLET_NETWORK_UNREACHABLE =
  "Could not reach the wallet network. Check your internet connection.";

/** A new pairing for the wallet that didn't accept the last one. */
export type RetryPairing =
  | { state: "preparing"; expired?: boolean }
  | { state: "ready" }
  | { state: "failed"; message: string };

/**
 * The wallet refused to connect, or never answered. Freighter refuses by itself while it is still
 * starting (#1356), so the wording has to fit that and a user who meant it.
 */
export function RetryWalletDialog({
  walletId,
  reason,
  pairing,
  onTry,
  onPrepare,
  onCancel,
  returnFocusRef,
}: {
  walletId: string;
  reason: PairingRetryReason;
  pairing: RetryPairing;
  /** Opens the wallet, so it must do that before anything is awaited. */
  onTry: () => void;
  onPrepare: () => void;
  onCancel: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const name = findMobileWallet(walletId)?.name ?? "Your wallet";
  const { state } = pairing;
  return (
    <WalletDialog
      title={
        reason === "refused" ? `${name} didn’t accept the connection` : `No answer from ${name} yet`
      }
      detail={
        reason === "refused"
          ? `This can happen when ${name} was closed and still starting. It should be open now, so try again. Nothing was signed.`
          : `The connection wasn’t approved in time. Try again to send ${name} a new request. Nothing was signed.`
      }
      onDismiss={onCancel}
      dismissLabel="Cancel"
      returnFocusRef={returnFocusRef}
    >
      <p role="status" className="text-body-sm text-on-background/80 text-center">
        {state === "ready" && `Ready to open ${name}.`}
        {state === "failed" && pairing.message}
        {state === "preparing" &&
          (pairing.expired
            ? "The connection request expired. Preparing a new one…"
            : "Preparing a new connection…")}
      </p>
      <button
        type="button"
        onClick={state === "failed" ? onPrepare : onTry}
        disabled={state === "preparing"}
        className="bg-primary text-on-primary min-h-11 w-full rounded-xl p-3 font-medium disabled:opacity-50"
      >
        {state === "failed" ? "Prepare again" : "Try again"}
      </button>
    </WalletDialog>
  );
}

function Picker({
  uri,
  onSelect,
  onOther,
  onCancel,
}: {
  uri: string;
  onSelect: (walletId: string) => void;
  onOther: () => void;
  onCancel: () => void;
}) {
  const [expiresAt] = useState(() => pairingExpiresAt(uri));
  const [selected, setSelected] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  // Nothing may be awaited before this navigation: Android opens an app only from the tap itself.
  function open(walletId: string) {
    const link = mobileWalletLink(walletId, uri);
    if (!link) return;
    if (!isPairingFresh(expiresAt)) {
      setExpired(true);
      return;
    }
    onSelect(walletId);
    setSelected(walletId);
    window.open(link, "_self", "noreferrer noopener");
  }
  const name = selected && findMobileWallet(selected)?.name;
  if (expired)
    return (
      <WalletDialog
        title="Connection request expired"
        detail="Close this and start again to get a new one."
        onDismiss={onCancel}
        dismissLabel="Close"
      />
    );
  if (selected && name)
    return <WaitingDialog name={name} onOpen={() => open(selected)} onCancel={onCancel} />;
  return (
    <WalletDialog
      title="Select Wallet"
      detail={FIRST_CONNECTION_STEP}
      onDismiss={onCancel}
      dismissLabel="Cancel"
    >
      {mobilePickerWallets().map((wallet) => (
        <button
          key={wallet.id}
          type="button"
          onClick={() => open(wallet.id)}
          className="bg-surface-container-high hover:bg-surface-container-highest flex w-full items-center gap-3 rounded-xl p-3 transition-colors"
        >
          <img src={wallet.icon} alt="" className="h-10 w-10 rounded-lg" />
          <span className="text-label-sm text-on-background font-medium">{wallet.name}</span>
        </button>
      ))}
      <button
        type="button"
        onClick={onOther}
        className="text-secondary text-label-sm w-full rounded-xl p-3 font-medium underline"
      >
        Another wallet or QR code
      </button>
    </WalletDialog>
  );
}

/**
 * A pairing surface for phones, with the same lifecycle as WalletConnect's modal so
 * `pairWalletConnect` keeps owning cancellation and late approvals. `other` is that modal,
 * still used for wallets we don't list and for scanning from a second device.
 */
export function createMobileWalletPicker(
  other: PairingSurface,
): PairingSurface & { selectedWalletId: () => string | null } {
  const listeners = new Set<(state: { open: boolean }) => void>();
  const emit = (open: boolean) => {
    for (const listener of [...listeners]) listener({ open });
  };
  let selected: string | null = null;
  let unmount: (() => void) | undefined;
  let stopOther: (() => void) | undefined;
  const closeOwn = () => {
    unmount?.();
    unmount = undefined;
  };
  const cancel = () => {
    closeOwn();
    emit(false);
  };
  const openOther = (uri: string) => {
    closeOwn();
    selected = null;
    let opened = false;
    stopOther = other.subscribeModal((state) => {
      if (state.open) opened = true;
      else if (opened) emit(false);
    });
    void other.openModal({ uri }).catch(() => emit(false));
  };
  return {
    selectedWalletId: () => selected,
    subscribeModal: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    openModal: async (options) => {
      const uri = options?.uri;
      if (!uri) throw new Error("WalletConnect returned no pairing URI.");
      closeOwn();
      unmount = mount(
        <Picker
          uri={uri}
          onSelect={(walletId) => {
            selected = walletId;
            clearDeeplinkChoice();
          }}
          onOther={() => openOther(uri)}
          onCancel={cancel}
        />,
      ).unmount;
      emit(true);
    },
    closeModal: () => {
      closeOwn();
      if (stopOther) {
        stopOther();
        stopOther = undefined;
        other.closeModal();
      }
    },
  };
}

/**
 * Keep a failed connection on screen and offer the same wallet again. A finished pairing can't be
 * reused, and Android opens an app only from the tap itself, so the next one is prepared before
 * the button works. Resolves to null when the user cancels.
 */
export function retryWalletPairing(
  walletId: string,
  reason: PairingRetryReason,
  pair: (surface: PairingSurface, attempt: AbortSignal) => Promise<ApprovedWalletConnection | null>,
  signal: AbortSignal,
): Promise<ApprovedWalletConnection | null> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve(null);
    let attempt = new AbortController();
    const asking = (pairing: RetryPairing, onTry = () => {}) => (
      <RetryWalletDialog
        walletId={walletId}
        reason={reason}
        pairing={pairing}
        onTry={onTry}
        onPrepare={() => prepare()}
        onCancel={cancel}
      />
    );
    const dialog = mount(asking({ state: "preparing" }));
    const close = () => {
      // Aborting gives up this pairing, so a late approval of it is discarded.
      attempt.abort();
      signal.removeEventListener("abort", cancel);
      dialog.unmount();
    };
    function cancel() {
      close();
      resolve(null);
    }
    function prepare(expired = false) {
      attempt.abort();
      const own = new AbortController();
      attempt = own;
      let opened = false;
      dialog.render(asking({ state: "preparing", expired }));
      const surface: PairingSurface = {
        subscribeModal: () => () => {},
        closeModal: () => {},
        openModal: async (options) => {
          const uri = options?.uri;
          const link = uri && mobileWalletLink(walletId, uri);
          if (!link) throw new Error("WalletConnect returned no pairing URI.");
          const expiresAt = pairingExpiresAt(uri);
          // Nothing may be awaited before this navigation: Android requires the tap.
          const open = () => {
            if (own.signal.aborted) return;
            if (!isPairingFresh(expiresAt)) return prepare(true);
            opened = true;
            clearDeeplinkChoice();
            window.open(link, "_self", "noreferrer noopener");
            const name = findMobileWallet(walletId)?.name ?? "your wallet";
            dialog.render(<WaitingDialog name={name} onOpen={open} onCancel={cancel} />);
          };
          dialog.render(asking({ state: "ready" }, open));
        },
      };
      pair(surface, own.signal).then(
        (approved) => {
          if (own.signal.aborted) return;
          close();
          resolve(approved);
        },
        (error: unknown) => {
          if (own.signal.aborted) return;
          if (error instanceof PairingRetryError) {
            // It can also expire here before the wallet ever got it.
            if (opened) reason = error.reason;
            return prepare(!opened);
          }
          if (!opened) {
            const { message } = friendlyError(error, "Couldn’t prepare a new connection.");
            const unreachable = error instanceof Error && WALLET_RELAY_FAILURE.test(error.message);
            return dialog.render(
              asking({
                state: "failed",
                message: unreachable ? WALLET_NETWORK_UNREACHABLE : message,
              }),
            );
          }
          close();
          reject(error);
        },
      );
    }
    signal.addEventListener("abort", cancel, { once: true });
    prepare();
  });
}

/**
 * While a wallet app holds the request, name the account and offer the way back to the app. The
 * way there appears only after `ready()`: a phone may pause this page as soon as the app opens.
 * Hiding the prompt cancels nothing. If it was hidden because sending was slow, it returns once
 * the request is sent, or the way to the app would be lost. `note` is shown while the app has it.
 */
export function showSigningPrompt(
  walletId: string,
  address: string,
  signal: AbortSignal,
  note?: string,
): { ready: () => void; close: () => void } {
  if (signal.aborted) return { ready: () => {}, close: () => {} };
  const app = findMobileWallet(walletId)?.name;
  const link = mobileWalletLink(walletId);
  clearDeeplinkChoice();
  const prompt = (sent: boolean, slow = false) => (
    <WalletDialog
      title={`Approve in ${app ?? "your wallet app"}`}
      detail={
        !sent
          ? slow
            ? "Sending is taking longer than usual. Check your internet connection and keep this page open."
            : SENDING_REQUEST
          : link
            ? "Check the request in your wallet and approve it, then switch back here to see the result."
            : "Open the wallet app you connected, check the request and approve it. The result appears here."
      }
      onDismiss={hide}
      dismissLabel="Hide"
      dismissDisabled={!sent && !slow}
    >
      <p className="text-body-sm text-on-background/80 text-center" title={address}>
        {walletName(walletId)}{" "}
        <span className="font-mono whitespace-nowrap">{shortAddress(address)}</span>
      </p>
      {sent && app && link && (
        <OpenWalletButton onClick={() => window.open(link, "_self", "noreferrer noopener")}>
          OPEN {app.toUpperCase()} TO SIGN
        </OpenWalletButton>
      )}
      {sent && note && <p className="text-body-sm text-on-background/80 text-center">{note}</p>}
    </WalletDialog>
  );
  let sent = false;
  let hidden = false;
  let closed = false;
  let dialog = mount(prompt(false));
  const slow = setTimeout(() => dialog.render(prompt(false, true)), SLOW_SEND_MS);
  function hide() {
    hidden = true;
    dialog.unmount();
  }
  function close() {
    closed = true;
    clearTimeout(slow);
    signal.removeEventListener("abort", close);
    dialog.unmount();
  }
  function ready() {
    if (closed || sent) return;
    sent = true;
    clearTimeout(slow);
    if (hidden) dialog = mount(prompt(true));
    else dialog.render(prompt(true));
  }
  signal.addEventListener("abort", close, { once: true });
  return { ready, close };
}

/** An extension's account changed since it was saved. Going on with the new one is the user's call. */
export function confirmChangedAccount(
  { walletId, saved, current }: { walletId: string; saved: string; current: string },
  signal: AbortSignal,
): Promise<"continue" | "another" | "cancel"> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve("cancel");
    const finish = (choice: "continue" | "another" | "cancel") => {
      signal.removeEventListener("abort", abort);
      dialog.unmount();
      resolve(choice);
    };
    const abort = () => finish("cancel");
    const name = walletName(walletId);
    const dialog = mount(
      <WalletDialog
        title={`${name} account changed`}
        detail={`${name} is now on a different account from the one you used here last.`}
        onDismiss={abort}
        dismissLabel="Cancel"
      >
        <dl className="text-body-sm space-y-2">
          <dt className="text-on-background/60">Last used</dt>
          <dd className="text-on-background font-mono text-xs break-all">{saved}</dd>
          <dt className="text-on-background/60">Now</dt>
          <dd className="text-on-background font-mono text-xs break-all">{current}</dd>
        </dl>
        <button
          type="button"
          onClick={() => finish("continue")}
          className="bg-primary text-on-primary min-h-11 w-full rounded-xl p-3 font-medium"
        >
          Continue with {shortAddress(current)}
        </button>
        <button
          type="button"
          onClick={() => finish("another")}
          className="text-secondary text-label-sm min-h-11 w-full rounded-xl p-3 font-medium underline"
        >
          Use another wallet
        </button>
      </WalletDialog>,
    );
    signal.addEventListener("abort", abort, { once: true });
  });
}
