"use client";

import { useEffect, useMemo, useSyncExternalStore, type RefObject } from "react";
import { MOBILE_WALLETS } from "./mobile-wallet-registry";

/**
 * The last wallet used in this browser, one per network and shared by every signing screen (#1370).
 *
 * It is only a hint: anyone with this browser can edit storage. Nothing here proves a connection,
 * so callers must match it to a live WalletConnect session or to what the extension reports now.
 */
export type SavedWallet = {
  walletId: string;
  address: string;
  /** WalletConnect's session topic. Browser extensions have none. */
  topic?: string;
};
type Network = "testnet" | "mainnet";

/** A WalletConnect wallet we have no name for, such as one that scanned the QR code. */
export const UNNAMED_WALLET_CONNECT = "wallet_connect";
const EXTENSIONS: Record<string, string> = { freighter: "Freighter", lantern: "Lantern" };
const NETWORKS: readonly Network[] = ["testnet", "mainnet"];
const CHANGED_EVENT = "paiflow-saved-wallet-changed";
// The payment page's original key, so wallets it saved earlier keep working.
const storageKey = (network: Network) => `paiflow_mobile_wallet:${network}`;

function announceChange(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGED_EVENT));
}

export function parseSavedWallet(raw: string | null): SavedWallet | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const { walletId, address, topic } = value as Record<string, unknown>;
  if (typeof walletId !== "string" || typeof address !== "string") return null;
  // Shape only, to keep the Stellar SDK out of the sign-out pages. The address is used only once it
  // equals an account the live wallet reports.
  if (!/^G[A-Z2-7]{55}$/.test(address)) return null;
  if (topic === undefined)
    return Object.hasOwn(EXTENSIONS, walletId) ? { walletId, address } : null;
  if (typeof topic !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(topic)) return null;
  if (
    walletId !== UNNAMED_WALLET_CONNECT &&
    !MOBILE_WALLETS.some((wallet) => wallet.id === walletId)
  )
    return null;
  return { walletId, address, topic };
}

function readRaw(network: Network): string | null {
  try {
    return localStorage.getItem(storageKey(network));
  } catch {
    return null;
  }
}

export function readSavedWallet(network: Network): SavedWallet | null {
  return parseSavedWallet(readRaw(network));
}

export function isSameWallet(a: SavedWallet | null, b: SavedWallet | null): boolean {
  return a?.walletId === b?.walletId && a?.address === b?.address && a?.topic === b?.topic;
}

/**
 * Whether it was saved. Reuse is optional, so blocked storage only means choosing again. An older
 * wallet must not stay behind, though: the notice would name one the screen isn't using.
 */
export function saveWallet(network: Network, wallet: SavedWallet): boolean {
  const { walletId, address, topic } = wallet;
  const raw = JSON.stringify({ topic, walletId, address });
  try {
    if (!parseSavedWallet(raw)) throw new Error("Not a wallet that can be reused.");
    localStorage.setItem(storageKey(network), raw);
  } catch {
    forgetSavedWallet(network);
    return false;
  }
  announceChange();
  return true;
}

/**
 * Forget the saved wallet. The connection inside the wallet app is left alone. Pass the wallet a
 * check failed for, so that a newer one saved by another tab survives.
 */
export function forgetSavedWallet(network: Network, only?: SavedWallet): void {
  if (only && !isSameWallet(readSavedWallet(network), only)) return;
  try {
    localStorage.removeItem(storageKey(network));
  } catch {
    /* Storage that can't be written can't be read as a wallet either. */
  }
  announceChange();
}

/** For every way of signing out. */
export function forgetSavedWallets(): void {
  for (const network of NETWORKS) forgetSavedWallet(network);
}

// WalletConnect loads its sessions once per page, so one approved in another tab is unknown here
// until a reload. Remember which those are: they haven't ended and must not be forgotten.
const topicsFromOtherTabs = new Set<string>();
if (typeof window !== "undefined")
  window.addEventListener("storage", (event) => {
    if (!NETWORKS.some((network) => event.key === storageKey(network))) return;
    const topic = parseSavedWallet(event.newValue)?.topic;
    if (topic) topicsFromOtherTabs.add(topic);
  });
export function wasSavedByAnotherTab(wallet: SavedWallet): boolean {
  return wallet.topic !== undefined && topicsFromOtherTabs.has(wallet.topic);
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGED_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGED_EVENT, onChange);
  };
}

/** The saved wallet to show before signing, and to pass on as the one the user saw. */
export function useSavedWallet(network: Network): SavedWallet | null {
  const raw = useSyncExternalStore(
    subscribe,
    () => readRaw(network),
    () => null,
  );
  return useMemo(() => parseSavedWallet(raw), [raw]);
}

const heldConnections = new WeakMap<object, { network: Network; wallet: SavedWallet }>();

/** Note which saved wallet a connection reuses, for `wasForgotten`. */
export function holdConnection<T extends object>(
  connection: T,
  network: Network,
  wallet: SavedWallet,
): T {
  heldConnections.set(connection, { network, wallet });
  return connection;
}

/** Save the wallet behind a new connection. If it can't be saved, it can't be forgotten either. */
export function rememberConnection<T extends object>(
  connection: T,
  network: Network,
  wallet: SavedWallet,
): T {
  return saveWallet(network, wallet) ? holdConnection(connection, network, wallet) : connection;
}

/** Whether the wallet behind a connection was since forgotten or replaced, in any tab. */
export function wasForgotten(connection: object): boolean {
  const held = heldConnections.get(connection);
  return Boolean(held && !isSameWallet(readSavedWallet(held.network), held.wallet));
}

/**
 * Screens that connect in one step and sign in a later one hold the connection in between. Drop it
 * when its wallet is forgotten, but never while an action is using it.
 */
export function useDropForgottenConnection(
  connection: RefObject<object | null>,
  saved: SavedWallet | null,
  busy: boolean,
  onDropped: () => void,
): void {
  useEffect(() => {
    if (busy || !connection.current || !wasForgotten(connection.current)) return;
    connection.current = null;
    onDropped();
    // Only a changed wallet or a finished action can make a held connection stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, busy]);
}

export function walletName(walletId: string): string {
  return (
    MOBILE_WALLETS.find((wallet) => wallet.id === walletId)?.name ??
    EXTENSIONS[walletId] ??
    "WalletConnect wallet"
  );
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
