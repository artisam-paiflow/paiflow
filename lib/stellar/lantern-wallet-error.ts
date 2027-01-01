/** Controlled adapter errors. Provider payloads and arbitrary strings never escape. */
export const LANTERN_WALLET_MESSAGES = {
  LANTERN_UNAVAILABLE: "Lantern is unavailable. Use another wallet.",
  LANTERN_TESTNET_ONLY:
    "Lantern is available for testnet testing only. Use another wallet on mainnet.",
  LANTERN_REJECTED: "Transaction cancelled in your wallet.",
  LANTERN_NOT_ALLOWED:
    "Connect Lantern on TESTNET, or enable websites in Lantern Settings, then reconnect.",
  LANTERN_BUSY: "Lantern is handling another request. Finish it before continuing.",
  LANTERN_TIMEOUT:
    "The Lantern request timed out. Its outcome is unknown; check the transaction status before signing again.",
  LANTERN_CONNECTION_LOST:
    "The Lantern connection was lost. Its outcome is unknown; check the transaction status before signing again.",
  LANTERN_INVALID_REQUEST:
    "Lantern refused this transaction. Check its account and transaction details.",
  LANTERN_WRONG_NETWORK:
    "Lantern is on the wrong network. Switch to TESTNET and reconnect before signing.",
  LANTERN_WRONG_ACCOUNT:
    "The Lantern account changed. Reconnect the intended account before signing.",
  LANTERN_INVALID_RESPONSE:
    "Lantern returned an invalid response. No transaction was submitted by Paiflow.",
  LANTERN_UNSUPPORTED: "This Lantern request is not supported by Paiflow.",
  LANTERN_REQUEST_FAILED:
    "The Lantern request failed. Check any pending transaction before signing again.",
} as const;
export type LanternWalletErrorCode = keyof typeof LANTERN_WALLET_MESSAGES;

export class LanternWalletError extends Error {
  constructor(
    readonly code: LanternWalletErrorCode,
    /** What to show instead of the code's usual text. */
    readonly userMessage: string = LANTERN_WALLET_MESSAGES[code],
  ) {
    // Use the familiar refusal wording so existing cancellation analytics keep
    // classifying it without trusting provider messages or widening regexes.
    super(
      code === "LANTERN_REJECTED" && userMessage === LANTERN_WALLET_MESSAGES[code]
        ? "User rejected Lantern request"
        : userMessage,
    );
    this.name = "LanternWalletError";
  }
}

/** Preserve semantic kit ext codes; never infer refusal from provider text. */
export function lanternProviderFailure(error: unknown): LanternWalletError {
  try {
    if (error instanceof LanternWalletError) return error;
    const record = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
    const code = typeof record.ext === "string" ? record.ext : record.code;
    switch (code) {
      case "user_rejected":
        return new LanternWalletError("LANTERN_REJECTED");
      case "not_allowed":
        return new LanternWalletError("LANTERN_NOT_ALLOWED");
      case "account_mismatch":
        return new LanternWalletError("LANTERN_WRONG_ACCOUNT");
      case "network_mismatch":
        return new LanternWalletError("LANTERN_WRONG_NETWORK");
      case "invalid_request":
        return new LanternWalletError("LANTERN_INVALID_REQUEST");
      case "unsupported":
        return new LanternWalletError("LANTERN_UNSUPPORTED");
      case "busy":
        return new LanternWalletError("LANTERN_BUSY");
      case "timeout":
        return new LanternWalletError("LANTERN_TIMEOUT");
      case "connection_lost":
        return new LanternWalletError("LANTERN_CONNECTION_LOST");
      default:
        return new LanternWalletError("LANTERN_REQUEST_FAILED");
    }
  } catch {
    return new LanternWalletError("LANTERN_REQUEST_FAILED");
  }
}

/** In every wallet's message for this, so that a screen with no button to connect can tell. */
export const ACCOUNT_UNCONFIRMED = "didn’t confirm its account.";

/** Codes whose usual text already fits a wallet that was not asked to sign anything. */
const CLEAR_BEFORE_REQUEST: readonly LanternWalletErrorCode[] = [
  "LANTERN_WRONG_ACCOUNT",
  "LANTERN_WRONG_NETWORK",
  "LANTERN_NOT_ALLOWED",
  "LANTERN_UNAVAILABLE",
  "LANTERN_TESTNET_ONLY",
  "LANTERN_UNSUPPORTED",
];

/**
 * A new error for a failure before Lantern was asked to sign. The code stays, but the text never
 * calls the outcome unknown. A failed read ends Lantern's grant, so the way on is to reconnect.
 */
export function lanternFailureBeforeRequest(error: unknown): LanternWalletError {
  const { code } = lanternProviderFailure(error);
  const reason = CLEAR_BEFORE_REQUEST.includes(code)
    ? LANTERN_WALLET_MESSAGES[code]
    : `Lantern ${ACCOUNT_UNCONFIRMED} Unlock it and connect again.`;
  return new LanternWalletError(code, `${reason} No signature was requested.`);
}
