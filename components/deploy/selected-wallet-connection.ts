import type { WalletKit } from "./wallet-kit";
import { selectWallet } from "./select-wallet";
import { walletConnectConnection } from "./wallet-connect-connection";
import { pairWalletConnect } from "./wallet-connect-pairing";
import { createMobileWalletPicker, showSigningPrompt } from "./mobile-wallet-picker";

export function assertWalletAttemptActive(signal: AbortSignal): void {
  signal.throwIfAborted();
}

/**
 * WalletConnect's own Android sheet opens a generic `wc:` link, which Freighter doesn't answer
 * (#1356). Offer the supported wallets by name and open each through its own link.
 */
async function connectMobileWallet(
  shared: WalletKit,
  network: "testnet" | "mainnet",
  signal: AbortSignal,
) {
  if (!shared.client || !shared.modal) throw new Error("WalletConnect is not configured.");
  const picker = createMobileWalletPicker(shared.modal);
  const approved = await pairWalletConnect(shared.client, picker, network, signal);
  assertWalletAttemptActive(signal);
  if (!approved) return null;
  const connection = walletConnectConnection(shared.client, network, approved, signal);
  const walletId = picker.selectedWalletId();
  if (!walletId) return connection;
  return {
    ...connection,
    walletId,
    signTransaction: async (...args: Parameters<typeof connection.signTransaction>) => {
      const close = showSigningPrompt(walletId, signal);
      try {
        return await connection.signTransaction(...args);
      } finally {
        close();
      }
    },
  };
}

/** Pin the selected connection instead of SWK 1.x's account-based topic search. */
export async function connectSelectedWallet(
  shared: WalletKit,
  network: "testnet" | "mainnet",
  signal: AbortSignal,
) {
  assertWalletAttemptActive(signal);
  if (shared.mobile) return connectMobileWallet(shared, network, signal);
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
    return walletConnectConnection(client, network, approved, signal);
  }
  const { address } = await shared.kit.getAddress();
  assertWalletAttemptActive(signal);
  const lantern = wallet.id === "lantern" ? shared.lantern : undefined;
  const generation = lantern?.connectionGeneration;
  const check = () => {
    assertWalletAttemptActive(signal);
    if (lantern && generation !== undefined) lantern.assertConnectionGeneration(generation);
  };
  check();
  return {
    address,
    walletId: wallet.id,
    signTransaction: async (
      xdr: string,
      options: { address: string; networkPassphrase: string },
    ) => {
      check();
      shared.kit.setWallet(wallet.id);
      const current = await shared.kit.getAddress({ skipRequestAccess: true });
      check();
      if (current.address !== address || options.address !== address)
        throw new Error("Wallet account changed. Connect again to continue.");
      // SDK methods capture their module synchronously. Re-select after the
      // account await so another surface cannot change the signer in that gap.
      shared.kit.setWallet(wallet.id);
      const result = await shared.kit.signTransaction(xdr, options);
      check();
      shared.kit.setWallet(wallet.id);
      const after = await shared.kit.getAddress({ skipRequestAccess: true });
      check();
      if (after.address !== address)
        throw new Error("Wallet account changed. Connect again to continue.");
      shared.kit.setWallet(wallet.id);
      const walletNetwork = await shared.kit.getNetwork();
      check();
      if (walletNetwork.networkPassphrase !== options.networkPassphrase)
        throw new Error("Wallet network changed. Connect again to continue.");
      return result;
    },
  };
}
