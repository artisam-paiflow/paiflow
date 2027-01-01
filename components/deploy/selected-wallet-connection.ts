import { toast } from "sonner";
import { WALLET_REJECTION } from "@/lib/friendly-error";
import {
  ACCOUNT_UNCONFIRMED,
  LanternWalletError,
  lanternFailureBeforeRequest,
} from "@/lib/stellar/lantern-wallet-error";
import {
  isExplicitSigningRejection,
  walletNeverAsked,
  type BeforeWalletRequest,
} from "@/lib/wallet-signing-recovery";
import type { WalletKit } from "./wallet-kit";
import { selectWallet } from "./select-wallet";
import { hasApprovedWalletConnectSession } from "./mobile-wallet-session";
import {
  forgetSavedWallet,
  holdConnection,
  isSameWallet,
  readSavedWallet,
  rememberConnection,
  shortAddress,
  UNNAMED_WALLET_CONNECT,
  walletName,
  wasSavedByAnotherTab,
  type SavedWallet,
} from "./saved-wallet";
import {
  usableCheck,
  walletConnectConnection,
  type ApprovedWalletConnection,
} from "./wallet-connect-connection";
import {
  pairWalletConnect,
  pairingFailure,
  PairingRetryError,
  type PairingSurface,
} from "./wallet-connect-pairing";
import {
  confirmChangedAccount,
  createMobileWalletPicker,
  retryWalletPairing,
  showSigningPrompt,
} from "./mobile-wallet-picker";

type Network = "testnet" | "mainnet";
type SelectedConnection = Omit<ReturnType<typeof walletConnectConnection>, "signTransaction"> & {
  signTransaction: (
    xdr: string,
    options: {
      address: string;
      networkPassphrase: string;
      beforeRequest?: BeforeWalletRequest;
    },
  ) => Promise<{ signedTxXdr: string }>;
  /** Extensions only: their account can change without ending the connection. */
  confirmAccount?: () => Promise<void>;
  /** What the dialog adds while a wallet app has the request, for the page behind it. */
  signingNote?: string;
};
/** A screen's own advice for one wallet app, shown while that app has a signing request. */
type SigningNote = (walletId: string) => string | undefined;

export const WALLET_CONNECTION_ENDED = "Your wallet connection ended. Connect again to continue.";
export const WALLET_CHANGED_IN_ANOTHER_TAB =
  "Your wallet was changed in another tab. Choose the one to use here.";
export const WALLET_IN_ANOTHER_TAB =
  "Your wallet was connected in another tab. Reload this page to use it here, or connect again.";

export function assertWalletAttemptActive(signal: AbortSignal): void {
  signal.throwIfAborted();
}

/** Sign through one approved session, showing which app and account hold the request. */
function promptedWalletConnect(
  shared: WalletKit,
  network: Network,
  approved: ApprovedWalletConnection,
  walletId: string,
  signal: AbortSignal,
  signingNote?: SigningNote,
): SelectedConnection {
  if (!shared.client) throw new Error("WalletConnect is not configured.");
  let prompt: ReturnType<typeof showSigningPrompt> | undefined;
  const connection = walletConnectConnection(shared.client, network, approved, signal, () =>
    prompt?.ready(),
  );
  const note = signingNote?.(walletId);
  return {
    ...connection,
    walletId,
    signingNote: note,
    signTransaction: async (...args) => {
      const own = showSigningPrompt(walletId, approved.address, signal, note);
      prompt = own;
      try {
        return await connection.signTransaction(...args);
      } finally {
        own.close();
      }
    },
  };
}

/**
 * WalletConnect's own Android sheet opens a generic `wc:` link, which Freighter doesn't answer
 * (#1356). Offer the supported wallets by name and open each through its own link.
 */
async function connectMobileWallet(
  shared: WalletKit,
  network: Network,
  signal: AbortSignal,
  signingNote?: SigningNote,
) {
  const { client, modal } = shared;
  if (!client || !modal) throw new Error("WalletConnect is not configured.");
  const picker = createMobileWalletPicker(modal);
  const pair = (surface: PairingSurface, attempt: AbortSignal) =>
    pairWalletConnect(client, surface, network, attempt).catch((error: unknown) => {
      throw pairingFailure(error, network);
    });
  const approved = await pair(picker, signal).catch((error: unknown) => {
    const chosen = picker.selectedWalletId();
    if (!(error instanceof PairingRetryError) || !chosen) throw error;
    return retryWalletPairing(chosen, error.reason, pair, signal);
  });
  assertWalletAttemptActive(signal);
  if (!approved) return null;
  const walletId = picker.selectedWalletId();
  const connection = walletId
    ? promptedWalletConnect(shared, network, approved, walletId, signal, signingNote)
    : walletConnectConnection(client, network, approved, signal);
  return rememberConnection(connection, network, {
    ...approved,
    walletId: walletId ?? UNNAMED_WALLET_CONNECT,
  });
}

/** Said by every extension signature. A screen with no button to connect says it its own way. */
export const ACCOUNT_CHANGED = "Wallet account changed. Connect again to continue.";
export const NETWORK_CHANGED = "Wallet network changed. Connect again to continue.";
// Freighter gives up after two 2-second waits of its own. Lantern has no limit.
export const ACCOUNT_READ_TIMEOUT_MS = 5_000;

/** Before a signing request only: ask, without a prompt, whether the extension still uses it. */
async function assertCurrentAccount(shared: WalletKit, walletId: string, address: string) {
  shared.kit.setWallet(walletId);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current: { address: string };
  try {
    current = await Promise.race([
      shared.kit.getAddress({ skipRequestAccess: true }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("No answer")), ACCOUNT_READ_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    if (walletId === "lantern") throw lanternFailureBeforeRequest(error);
    throw new Error(
      `${walletName(walletId)} ${ACCOUNT_UNCONFIRMED} Unlock it and try again, or connect ` +
        "again. No signature was requested.",
      { cause: error },
    );
  } finally {
    clearTimeout(timer);
  }
  if (current.address !== address) throw new Error(ACCOUNT_CHANGED);
}

/** Pin an extension's current account; every signature checks that it is still the one in use. */
function extensionConnection(
  shared: WalletKit,
  walletId: string,
  address: string,
  check: () => void,
): SelectedConnection {
  const assertUsable = usableCheck(check);
  return {
    address,
    walletId,
    assertUsable,
    confirmAccount: async () => {
      assertUsable();
      await assertCurrentAccount(shared, walletId, address);
      assertUsable();
    },
    signTransaction: async (xdr, options) => {
      try {
        check();
        await assertCurrentAccount(shared, walletId, address);
        check();
        if (options.address !== address) throw new Error(ACCOUNT_CHANGED);
        // SDK methods capture their module synchronously. Re-select after the
        // account await so another surface cannot change the signer in that gap.
        shared.kit.setWallet(walletId);
        options.beforeRequest?.();
      } catch (error) {
        const message = error instanceof Error ? error.message : ACCOUNT_CHANGED;
        throw walletNeverAsked(new Error(message, { cause: error }));
      }
      // The kit hands `options` to its module: Lantern's reads the account once more, and then
      // calls `beforeRequest` again itself.
      const result = await shared.kit.signTransaction(xdr, options);
      try {
        check();
        shared.kit.setWallet(walletId);
        const after = await shared.kit.getAddress({ skipRequestAccess: true });
        check();
        if (after.address !== address) throw new Error(ACCOUNT_CHANGED);
        shared.kit.setWallet(walletId);
        const walletNetwork = await shared.kit.getNetwork();
        check();
        if (walletNetwork.networkPassphrase !== options.networkPassphrase)
          throw new Error(NETWORK_CHANGED);
      } catch (error) {
        // Refusing these reads is not refusing to sign: the wallet has already answered that.
        if (isExplicitSigningRejection(error))
          throw new Error(
            "The wallet stopped answering after it was asked to sign. Check the transaction status.",
            { cause: error },
          );
        throw error;
      }
      return result;
    },
  };
}

/** Lantern's grant can be revoked and given again; hold on to the one just read. */
function grantCheck(shared: WalletKit, walletId: string, signal: AbortSignal): () => void {
  const lantern = walletId === "lantern" ? shared.lantern : undefined;
  const generation = lantern?.connectionGeneration;
  return () => {
    assertWalletAttemptActive(signal);
    if (lantern && generation !== undefined) lantern.assertConnectionGeneration(generation);
  };
}

/** Ask an extension for its own current account and network. */
async function readExtension(shared: WalletKit, walletId: string, signal: AbortSignal) {
  shared.kit.setWallet(walletId);
  const { address } = await shared.kit.getAddress();
  assertWalletAttemptActive(signal);
  const check = grantCheck(shared, walletId, signal);
  check();
  shared.kit.setWallet(walletId);
  const { networkPassphrase } = await shared.kit.getNetwork();
  check();
  return { address, check, networkPassphrase };
}

async function assertExtensionNetwork(network: Network, passphrase: string, walletId: string) {
  const { assertWalletNetwork } = await import("@/lib/stellar/wallet-signature");
  try {
    assertWalletNetwork(network, passphrase);
  } catch {
    throw new Error(
      `${walletName(walletId)} is on another network. Switch it to ${network}, then try again.`,
    );
  }
}

/**
 * Say what went wrong with a first connection. The general error text would call a refusal a
 * cancelled transaction, and Freighter's own module answers one with a note for developers (its
 * code -3). Nothing has been sent to sign yet.
 */
function extensionFailure(error: unknown, walletId: string): unknown {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  const refused =
    isExplicitSigningRejection(error) ||
    (!(error instanceof LanternWalletError) &&
      (code === -3 || (typeof message === "string" && WALLET_REJECTION.test(message))));
  if (!refused) return error;
  const name = walletName(walletId);
  const text = `${name} didn’t accept the connection. Nothing was signed. Try again and approve it in ${name}.`;
  return error instanceof LanternWalletError
    ? new LanternWalletError(error.code, text)
    : new Error(text, { cause: error });
}

function assertRequiredAccount(required: string | undefined, walletId: string, address: string) {
  if (required && address !== required)
    throw new Error(
      `Only the account that started this can finish it: ${shortAddress(required)}. ` +
        `${walletName(walletId)} is using ${shortAddress(address)}. ` +
        "Switch to the original account, or choose Use another wallet.",
    );
}

/** "choose" means there is nothing to reuse; null means the user cancelled. */
async function reuseExtension(
  shared: WalletKit,
  network: Network,
  signal: AbortSignal,
  saved: SavedWallet,
  required: string | undefined,
): Promise<SelectedConnection | "choose" | null> {
  const { walletId } = saved;
  const name = walletName(walletId);
  let address: string;
  let check: () => void;
  let networkPassphrase: string;
  try {
    // The saved account is never sent to it.
    ({ address, check, networkPassphrase } = await readExtension(shared, walletId, signal));
  } catch (error) {
    assertWalletAttemptActive(signal);
    forgetSavedWallet(network, saved);
    if (error instanceof LanternWalletError && error.code === "LANTERN_WRONG_NETWORK") throw error;
    toast.info(`${name} didn’t connect. Choose a wallet to continue.`);
    return "choose";
  }
  try {
    await assertExtensionNetwork(network, networkPassphrase, walletId);
  } catch (error) {
    check();
    forgetSavedWallet(network, saved);
    throw error;
  }
  check();
  assertRequiredAccount(required, walletId, address);
  if (address !== saved.address) {
    const choice = await confirmChangedAccount(
      { walletId, saved: saved.address, current: address },
      signal,
    );
    assertWalletAttemptActive(signal);
    if (choice === "cancel") return null;
    if (choice === "another") {
      forgetSavedWallet(network, saved);
      return "choose";
    }
    check();
    return rememberConnection(extensionConnection(shared, walletId, address, check), network, {
      walletId,
      address,
    });
  }
  return holdConnection(extensionConnection(shared, walletId, address, check), network, saved);
}

/** Use the wallet the user was shown, once it matches a live connection. Never search for one. */
async function reuseSavedWallet(
  shared: WalletKit,
  network: Network,
  signal: AbortSignal,
  shown: SavedWallet,
  required: string | undefined,
  signingNote: SigningNote | undefined,
): Promise<SelectedConnection | "choose" | null> {
  const saved = readSavedWallet(network);
  if (!saved) return "choose";
  if (!isSameWallet(saved, shown)) {
    toast.info(WALLET_CHANGED_IN_ANOTHER_TAB);
    return "choose";
  }
  const { topic, address, walletId } = saved;
  if (topic === undefined)
    // Phones have no extensions.
    return shared.mobile ? "choose" : reuseExtension(shared, network, signal, saved, required);
  const approved = { topic, address };
  const sessions = shared.client?.session.values ?? [];
  if (hasApprovedWalletConnectSession(approved, sessions, network)) {
    assertRequiredAccount(required, walletId, address);
    return holdConnection(
      promptedWalletConnect(shared, network, approved, walletId, signal, signingNote),
      network,
      saved,
    );
  }
  if (wasSavedByAnotherTab(saved) && !sessions.some((session) => session.topic === topic))
    toast.info(WALLET_IN_ANOTHER_TAB);
  else {
    forgetSavedWallet(network, saved);
    toast.info(WALLET_CONNECTION_ENDED);
  }
  return "choose";
}

async function connectNewWallet(
  shared: WalletKit,
  network: Network,
  signal: AbortSignal,
  signingNote?: SigningNote,
) {
  if (shared.mobile) return connectMobileWallet(shared, network, signal, signingNote);
  const wallet = await selectWallet(shared.kit, signal);
  assertWalletAttemptActive(signal);
  if (!wallet) return null;
  shared.kit.setWallet(wallet.id);
  if (wallet.id === "wallet_connect") {
    if (!shared.module || !shared.client || !shared.modal)
      throw new Error("WalletConnect is not configured.");
    const { client, modal } = shared;
    const approved = await pairWalletConnect(client, modal, network, signal);
    assertWalletAttemptActive(signal);
    if (!approved) return null;
    return rememberConnection(walletConnectConnection(client, network, approved, signal), network, {
      ...approved,
      walletId: UNNAMED_WALLET_CONNECT,
    });
  }
  const { address, check, networkPassphrase } = await readExtension(
    shared,
    wallet.id,
    signal,
  ).catch((error: unknown) => {
    assertWalletAttemptActive(signal);
    throw extensionFailure(error, wallet.id);
  });
  // Before it is saved: a wallet on the wrong network can't sign anything here.
  await assertExtensionNetwork(network, networkPassphrase, wallet.id);
  check();
  return rememberConnection(extensionConnection(shared, wallet.id, address, check), network, {
    walletId: wallet.id,
    address,
  });
}

/**
 * Pin the selected connection instead of SWK 1.x's account-based topic search.
 *
 * `shown` is the saved wallet this screen displayed when the user acted. Without it, or if it no
 * longer matches what is saved, the user chooses a wallet. `required` is the account that must
 * sign when finishing something started earlier. `signingNote` adds the screen's own advice to the
 * dialog that covers it while a wallet app has the request.
 */
export async function connectSelectedWallet(
  shared: WalletKit,
  network: Network,
  signal: AbortSignal,
  {
    shown = null,
    required,
    signingNote,
  }: { shown?: SavedWallet | null; required?: string; signingNote?: SigningNote } = {},
): Promise<SelectedConnection | null> {
  assertWalletAttemptActive(signal);
  if (shown) {
    const reused = await reuseSavedWallet(shared, network, signal, shown, required, signingNote);
    assertWalletAttemptActive(signal);
    if (reused !== "choose") return reused;
  }
  const connection = await connectNewWallet(shared, network, signal, signingNote);
  if (connection) assertRequiredAccount(required, connection.walletId, connection.address);
  return connection;
}
