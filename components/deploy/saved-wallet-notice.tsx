"use client";

import { useEffect, useRef, useState } from "react";
import { forgetSavedWallet, shortAddress, useSavedWallet, walletName } from "./saved-wallet";

/**
 * Names the wallet and account the next signature will use, and the way to change it. Show it on
 * every screen that signs. The wallet isn't contacted to draw this, so it must not say "connected".
 */
export default function SavedWalletNotice({
  network,
  disabled = false,
}: {
  network: "testnet" | "mainnet";
  disabled?: boolean;
}) {
  const saved = useSavedWallet(network);
  const [forgotten, setForgotten] = useState(false);
  // The button that was pressed is gone, so keyboard focus would fall back to the page.
  const message = useRef<HTMLParagraphElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (saved || !moveFocus.current) return;
    moveFocus.current = false;
    message.current?.focus();
  }, [saved]);
  if (!saved)
    return forgotten ? (
      <p
        ref={message}
        tabIndex={-1}
        role="status"
        className="text-label-sm text-on-surface-variant"
      >
        Wallet forgotten. You’ll choose one the next time you sign.
      </p>
    ) : null;
  return (
    <div className="border-outline-variant/30 flex flex-wrap items-center justify-between gap-x-3 rounded-lg border px-3 py-1">
      <p className="text-label-sm text-on-surface-variant py-1">
        Sign with <span className="text-on-surface">{walletName(saved.walletId)}</span>{" "}
        <span className="text-on-surface font-mono whitespace-nowrap" title={saved.address}>
          {shortAddress(saved.address)}
        </span>
      </p>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setForgotten(true);
          moveFocus.current = true;
          forgetSavedWallet(network);
        }}
        className="text-secondary text-label-sm min-h-11 underline disabled:opacity-50"
      >
        Use another wallet
      </button>
    </div>
  );
}
