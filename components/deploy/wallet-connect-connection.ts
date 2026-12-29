import { isAccountId } from "@/lib/stellar/strkey";
import { hasApprovedWalletConnectSession } from "./mobile-wallet-session";
import { stellarChainId } from "./wallet-connect-config";
import type { BeforeWalletRequest } from "@/lib/wallet-signing-recovery";
import type { WalletConnectClient } from "./wallet-kit";

/** Said by every connection. A screen with no button to connect says it its own way. */
export const CONNECTION_CHANGED = "Wallet connection ended or changed. Connect again to continue.";

export type ApprovedWalletConnection = { topic: string; address: string };

/** Read an account from one exact approved topic; never search by account or peer name. */
export function walletConnectIdentity(
  client: WalletConnectClient,
  network: "testnet" | "mainnet",
  topic: string,
): ApprovedWalletConnection {
  const session = client.session.values.find((candidate) => candidate.topic === topic);
  const chain = stellarChainId(network);
  const namespace = session?.namespaces.stellar ?? session?.namespaces[chain];
  const prefix = `${chain}:`;
  const address = namespace?.accounts
    .find((account) => account.startsWith(prefix))
    ?.slice(prefix.length);
  if (
    !isAccountId(address) ||
    !hasApprovedWalletConnectSession({ topic, address }, client.session.values, network)
  )
    throw new Error("Wallet connection does not authorize this account and network.");
  return { topic, address };
}

// WalletConnect's standard USER_REJECTED. Freighter mobile answers with it on Cancel.
const WALLET_CONNECT_USER_REJECTED = 5000;

/** Mark the wallet's own refusal, so a sign-only request it declined isn't held as unknown. */
function signingRefusal(error: unknown): unknown {
  if (
    !error ||
    typeof error !== "object" ||
    !("code" in error) ||
    error.code !== WALLET_CONNECT_USER_REJECTED
  )
    return error;
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  return Object.assign(new Error(message || "Signing was cancelled in your wallet."), {
    code: "user_rejected",
  });
}

/**
 * The check a screen runs before it records a signing attempt. Signing repeats it, but a dead
 * connection found only then would leave a record of a request no wallet ever received.
 * Don't run it after a refusal: Lantern's own refusal ends its grant, and would hide itself.
 */
export function usableCheck(check: () => void): () => void {
  return () => {
    try {
      check();
    } catch {
      throw new Error(CONNECTION_CHANGED);
    }
  };
}

/** Sign only through the exact user-approved topic/account, revalidated after every await. */
export function walletConnectConnection(
  client: WalletConnectClient,
  network: "testnet" | "mainnet",
  approved: ApprovedWalletConnection,
  signal: AbortSignal,
  /** The request has left this page, so switching to the wallet app can't strand it here. */
  onRequestSent?: () => void,
) {
  const check = () => {
    signal.throwIfAborted();
    if (!hasApprovedWalletConnectSession(approved, client.session.values, network))
      throw new Error(CONNECTION_CHANGED);
  };
  check();
  return {
    address: approved.address,
    walletId: "wallet_connect",
    assertUsable: usableCheck(check),
    signTransaction: async (
      xdr: string,
      options: { address: string; networkPassphrase: string; beforeRequest?: BeforeWalletRequest },
    ) => {
      check();
      if (options.address !== approved.address) throw new Error("Wallet account changed.");
      const { assertWalletNetwork, assertSignedWalletTransaction } =
        await import("@/lib/stellar/wallet-signature");
      check();
      assertWalletNetwork(network, options.networkPassphrase);
      options.beforeRequest?.();
      const reportsSending = typeof client.on === "function";
      const sent = (event: { topic: string; request: { params: { xdr?: unknown } } }) => {
        if (event.topic === approved.topic && event.request.params.xdr === xdr) onRequestSent?.();
      };
      if (reportsSending) client.on("session_request_sent", sent);
      let result: unknown;
      try {
        const answer = client.request({
          topic: approved.topic,
          chainId: stellarChainId(network),
          request: { method: "stellar_signXDR", params: { xdr } },
        });
        if (!reportsSending) onRequestSent?.();
        result = await answer;
      } catch (error) {
        throw signingRefusal(error);
      } finally {
        if (reportsSending) client.off("session_request_sent", sent);
      }
      check();
      if (
        !result ||
        typeof result !== "object" ||
        !("signedXDR" in result) ||
        typeof result.signedXDR !== "string" ||
        !result.signedXDR
      )
        throw new Error("Wallet returned no signed transaction.");
      assertSignedWalletTransaction(
        xdr,
        result.signedXDR,
        approved.address,
        options.networkPassphrase,
      );
      return { signedTxXdr: result.signedXDR };
    },
  };
}
