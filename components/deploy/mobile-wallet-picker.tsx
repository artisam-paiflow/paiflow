"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { mobileWalletLink } from "./mobile-wallet-links";
import { findMobileWallet, mobilePickerWallets } from "./mobile-wallet-registry";
import { isPairingFresh, pairingExpiresAt } from "./wallet-connect-config";
import type { PairingSurface } from "./wallet-connect-pairing";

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

function mount(node: ReactNode): () => void {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => root.render(node));
  let mounted = true;
  return () => {
    if (!mounted) return;
    mounted = false;
    host.remove();
    // A button inside this tree may be the caller; let its event finish first.
    queueMicrotask(() => root.unmount());
  };
}

function WalletDialog({
  title,
  detail,
  onDismiss,
  dismissLabel,
  children,
}: {
  title: string;
  detail: string;
  onDismiss: () => void;
  dismissLabel: string;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    ref.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onDismiss();
            return;
          }
          if (event.key !== "Tab") return;
          const buttons = [...(ref.current?.querySelectorAll("button") ?? [])];
          const first = buttons[0];
          const last = buttons.at(-1);
          const at = document.activeElement;
          if (event.shiftKey ? at === first || at === ref.current : at === last) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }}
        className="bg-surface-container w-full max-w-xs rounded-2xl p-6 shadow-2xl outline-none"
      >
        <h3 className="text-label-lg text-on-background mb-1 text-center font-bold">{title}</h3>
        <p className="text-body-sm text-on-background/60 mb-5 text-center">{detail}</p>
        <div className="space-y-3">{children}</div>
        <button
          type="button"
          onClick={onDismiss}
          className="hover:bg-surface-container-high text-label-sm text-on-background/80 mt-4 w-full rounded-xl py-3 font-medium transition-colors"
        >
          {dismissLabel}
        </button>
      </div>
    </div>
  );
}

function OpenWalletButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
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
    return (
      <WalletDialog
        title={`Waiting for ${name}…`}
        detail="Approve the connection in your wallet, then return here to continue."
        onDismiss={onCancel}
        dismissLabel="Cancel"
      >
        <OpenWalletButton onClick={() => open(selected)}>
          OPEN {name.toUpperCase()}
        </OpenWalletButton>
      </WalletDialog>
    );
  return (
    <WalletDialog
      title="Select Wallet"
      detail="Choose a wallet to connect"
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
      );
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

/** While a wallet app holds the request, offer the way back to it. Hiding it cancels nothing. */
export function showSigningPrompt(walletId: string, signal: AbortSignal): () => void {
  const name = findMobileWallet(walletId)?.name;
  const link = mobileWalletLink(walletId);
  if (!name || !link || signal.aborted) return () => {};
  clearDeeplinkChoice();
  const unmount = mount(
    <WalletDialog
      title={`Approve in ${name}`}
      detail="Check the request in your wallet and approve it, then switch back here to see the result."
      onDismiss={() => close()}
      dismissLabel="Hide"
    >
      <OpenWalletButton onClick={() => window.open(link, "_self", "noreferrer noopener")}>
        OPEN {name.toUpperCase()} TO SIGN
      </OpenWalletButton>
    </WalletDialog>,
  );
  function close() {
    signal.removeEventListener("abort", close);
    unmount();
  }
  signal.addEventListener("abort", close, { once: true });
  return close;
}
