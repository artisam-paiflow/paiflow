import type { WalletConnectModal } from "@walletconnect/modal";
import { WALLET_REJECTION } from "@/lib/friendly-error";
import { stellarChainId } from "./wallet-connect-config";
import { walletConnectIdentity, type ApprovedWalletConnection } from "./wallet-connect-connection";
import type { WalletConnectClient } from "./wallet-kit";

// WCmodal 2.x has one global controller, even across different modal instances.
// Never allow one surface's cleanup to close another surface's QR.
export type PairingSurface = Pick<
  WalletConnectModal,
  "openModal" | "closeModal" | "subscribeModal"
>;
let active: object | undefined;
const acceptedTopics = new WeakMap<WalletConnectClient, Set<string>>();

export type PairingRetryReason = "refused" | "unanswered";

/** This pairing is finished without a connection, but the same wallet can be asked again. */
export class PairingRetryError extends Error {
  constructor(
    readonly reason: PairingRetryReason,
    options?: ErrorOptions,
  ) {
    super(
      reason === "refused"
        ? "The wallet didn’t accept the connection. Nothing was signed. Connect again to retry."
        : "The connection request expired without an answer. Nothing was signed. Connect again to retry.",
      options,
    );
  }
}

const ANSWER_TIMEOUT_MS = 60_000;
/** Back from the wallet app, the relay has to reconnect before its answer can arrive. */
const RETURN_GRACE_MS = 20_000;

/**
 * Stop waiting for a wallet that doesn't answer. The user is in the wallet app while this page is
 * hidden, so this limit pauses then, and an answer already on its way wins on return. WalletConnect's
 * own request still expires after about five minutes.
 */
export function withAnswerTimeout<T>(answer: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + ANSWER_TIMEOUT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wait);
      signal.removeEventListener("abort", stop);
    };
    function wait() {
      clearTimeout(timer);
      if (document.visibilityState === "hidden") return;
      timer = setTimeout(
        () => {
          stop();
          reject(new PairingRetryError("unanswered"));
        },
        Math.max(deadline - Date.now(), RETURN_GRACE_MS),
      );
    }
    document.addEventListener("visibilitychange", wait);
    signal.addEventListener("abort", stop, { once: true });
    wait();
    answer.finally(stop).then(resolve, reject);
  });
}

// WalletConnect's standard codes: USER_REJECTED, …_METHODS and …_EVENTS.
const REFUSED = [5000, 5002, 5003];
// USER_REJECTED_CHAINS and UNSUPPORTED_CHAINS.
const REFUSED_NETWORK = [5001, 5100];

/**
 * Say what went wrong with a connection request, for phones. The general error text would call a
 * refusal a cancelled transaction, but nothing has been sent to sign yet. Only pass errors from
 * the pairing itself: a refused signature can look the same.
 */
export function pairingFailure(error: unknown, network: "testnet" | "mainnet"): unknown {
  if (!error || typeof error !== "object") return error;
  const code = "code" in error ? error.code : undefined;
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  if (REFUSED_NETWORK.some((known) => known === code))
    return new Error(
      `The wallet didn’t accept a connection on ${network}. Switch it to ${network}, then connect again.`,
      { cause: error },
    );
  if (REFUSED.some((known) => known === code) || WALLET_REJECTION.test(message))
    return new PairingRetryError("refused", { cause: error });
  if (/^proposal expired/i.test(message))
    return new PairingRetryError("unanswered", { cause: error });
  return error;
}

/** Own the QR lifecycle rather than SWK 1.x's uncancellable approval() handler. */
export function pairWalletConnect(
  client: WalletConnectClient,
  modal: PairingSurface,
  network: "testnet" | "mainnet",
  signal: AbortSignal,
): Promise<ApprovedWalletConnection | null> {
  signal.throwIfAborted();
  if (active) return Promise.reject(new Error("Another wallet connection is in progress."));
  const owner = {};
  const existingTopics = new Set(client.session.values.map((session) => session.topic));
  const accepted = acceptedTopics.get(client) ?? new Set<string>();
  acceptedTopics.set(client, accepted);
  active = owner;

  return new Promise((resolve, reject) => {
    let settled = false;
    let opened = false;
    let opening = false;
    let unsubscribe: (() => void) | undefined;
    const release = () => {
      if (!opening && active === owner) active = undefined;
    };
    const finish = (value: ApprovedWalletConnection | null, error?: unknown) => {
      if (settled) return;
      settled = true;
      try {
        unsubscribe?.();
      } catch {
        /* Cleanup must not strand the caller. */
      }
      signal.removeEventListener("abort", abort);
      // Unsubscribe and mark settled before the programmatic close notification.
      try {
        if (opened && active === owner) modal.closeModal();
      } catch {
        /* Connection settlement must survive a failed UI close. */
      }
      release();
      if (error !== undefined) reject(error);
      else resolve(value);
    };
    const abort = () => finish(null);
    const discardLateSession = (topic: string) => {
      // Only this attempt's newly approved session is eligible for cleanup.
      // Existing or subsequently accepted topics belong to other user actions.
      if (existingTopics.has(topic) || accepted.has(topic)) return;
      void Promise.resolve()
        .then(() =>
          client.disconnect({
            topic,
            reason: { code: 6000, message: "Connection attempt cancelled" },
          }),
        )
        .catch(() => {
          // A failed disconnect never makes this cancelled approval usable here.
        });
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) {
      finish(null);
      return;
    }
    void (async () => {
      try {
        const { uri, approval } = await client.connect({
          requiredNamespaces: {
            stellar: {
              methods: ["stellar_signXDR"],
              chains: [stellarChainId(network)],
              events: [],
            },
          },
        });
        // Always consume the approval, including when cancellation preceded connect().
        void approval().then(
          (session) => {
            if (settled || signal.aborted) {
              discardLateSession(session.topic);
              return;
            }
            try {
              const identity = walletConnectIdentity(client, network, session.topic);
              accepted.add(identity.topic);
              finish(identity);
            } catch (error) {
              discardLateSession(session.topic);
              finish(null, error);
            }
          },
          (error: unknown) => finish(null, error),
        );
        if (settled) return;
        if (!uri) throw new Error("WalletConnect returned no pairing URI.");
        unsubscribe = modal.subscribeModal((state) => {
          if (state.open) opened = true;
          else if (opened) finish(null);
        });
        if (settled) {
          // Also handle a controller that emits open/close synchronously while
          // subscribing, before it has returned the unsubscribe function.
          unsubscribe();
          return;
        }
        opening = true;
        try {
          await modal.openModal({ uri });
        } finally {
          opening = false;
          if (settled) {
            // openModal can wait for UI initialization. Retain ownership until it
            // settles, so an old late open cannot replace a newer attempt's QR.
            try {
              if (active === owner) modal.closeModal();
            } finally {
              release();
            }
          }
        }
      } catch (error) {
        finish(null, error);
      }
    })();
  });
}
