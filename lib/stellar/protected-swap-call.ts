import { createHash } from "node:crypto";
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import type { SwapIntent } from "@/lib/swap-payments/schema";

/** The deposit trigger's payer-signed entry point (contracts/triggers/deposit_trigger). */
export const PROTECTED_SWAP_METHOD = "execute_swap_v1";

const address = (value: string) => new Address(value).toScVal();
const i128 = (value: string) => nativeToScVal(BigInt(value), { type: "i128" });

/** The seven arguments, in the contract's order. */
export function protectedSwapArgs(intent: SwapIntent) {
  return {
    payer: address(intent.payer),
    asset: address(intent.asset),
    amount: i128(intent.amountStroops),
    nonce: xdr.ScVal.scvBytes(Buffer.from(intent.nonce, "hex")),
    expiresAtLedger: nativeToScVal(intent.expiresAtLedger, { type: "u32" }),
    assetOut: address(intent.assetOut),
    minOut: i128(intent.minOutStroops),
  };
}

/** The only call the payer authorizes under the root: the trigger pulling the amount. */
export function payerTransfer(intent: SwapIntent): xdr.InvokeContractArgs {
  return new xdr.InvokeContractArgs({
    contractAddress: new Address(intent.asset).toScAddress(),
    functionName: "transfer",
    args: [address(intent.payer), address(intent.trigger.contract), i128(intent.amountStroops)],
  });
}

/** Stored in the intent, so it can never be read against another network. */
export const networkPassphraseHash = (passphrase: string) =>
  createHash("sha256").update(passphrase).digest("hex");
