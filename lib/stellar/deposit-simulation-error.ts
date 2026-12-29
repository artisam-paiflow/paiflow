import "server-only";
import { Address, Asset, StrKey, type rpc, xdr } from "@stellar/stellar-sdk";
import { stellarPassphrase } from "@/lib/env";
import { renderDiagnostics } from "./diagnostic-frames";
import { SimulationError, simulationFailure } from "./sim-error";
import type { SorobanErrorHint } from "./soroban-errors";

/** The payer can't cover the amount, its reserve and the fee together. */
export const PAYER_RESERVE_MESSAGE =
  "The payer doesn't have enough XLM for this amount: the account must keep a small reserve of XLM and pay the network fee. Add XLM or choose a smaller amount, then prepare the payment again.";

const errorEvents = (sim: rpc.Api.SimulateTransactionErrorResponse, code: number) =>
  sim.events.filter((diagnostic) => {
    const event = diagnostic.event();
    if (diagnostic.inSuccessfulContractCall() || event.type().name !== "diagnostic") return false;
    const [topic, error] = event.body().v0().topics();
    return (
      topic?.switch().name === "scvSymbol" &&
      topic.sym().toString() === "error" &&
      error?.switch().name === "scvError" &&
      error.error().switch().name === "sceContract" &&
      error.error().contractCode() === code
    );
  });
const contractOf = (diagnostic: xdr.DiagnosticEvent) => {
  const id = diagnostic.event().contractId();
  return id && Address.fromScAddress(xdr.ScAddress.scAddressTypeContract(id)).toString();
};
const dataOf = (diagnostic: xdr.DiagnosticEvent) => {
  const data = diagnostic.event().body().v0().data();
  return data.switch().name === "scvVec" ? (data.vec() ?? []) : [];
};
const isText = (value: xdr.ScVal | undefined, text: string) =>
  value?.switch().name === "scvString" && value.str().toString() === text;

/**
 * XLM's own contract refused a transfer out of the payer's account, because the account would
 * drop below its minimum balance. It gives the same reason when it is the account being paid
 * that would stay below the minimum, so the refused transfer must name the payer as its source.
 * Host source: stellar_asset_contract/balance.rs, transfer_account_balance.
 */
function isPayerReserveError(events: xdr.DiagnosticEvent[], sender: string): boolean {
  const [origin, caller] = events;
  if (!origin || !caller) return false;
  if (contractOf(origin) !== Asset.native().contractId(stellarPassphrase())) return false;
  if (!isText(dataOf(origin)[0], "resulting balance is not within the allowed range")) return false;
  const [message, method, args] = dataOf(caller);
  if (!isText(message, "contract call failed")) return false;
  if (method?.switch().name !== "scvSymbol" || method.sym().toString() !== "transfer") return false;
  const from = args?.switch().name === "scvVec" ? args.vec()?.[0] : undefined;
  return from?.switch().name === "scvAddress" && Address.fromScVal(from).toString() === sender;
}

/** The SAC supplies the affected account in its own #13 diagnostic. Never
 * infer sender/recipient from the numeric code or an outer propagated frame.
 * Unknown diagnostic formats retain the neutral simulation explanation.
 * Host source: stellar/rs-soroban-env, stellar_asset_contract/balance.rs,
 * get_trustline_entry ("trustline entry is missing for account"). */
export function depositSimulationFailure(
  sim: rpc.Api.SimulateTransactionErrorResponse,
  hint: SorobanErrorHint | undefined,
  sender: string,
): SimulationError {
  const code = Number(/Error\(Contract,\s*#?(\d+)\)/.exec(sim.error)?.[1]);
  // Ignore an unrelated earlier diagnostic when this simulation failed for another reason. The
  // same code may be propagated through outer frames.
  const events = errorEvents(sim, code);
  // RPC may give only the bare code in `error`, and name the contracts only in the events.
  const frames = sim.error.includes("contract:")
    ? sim.error
    : `${sim.error}\n${renderDiagnostics(events)}`;
  const fallback = simulationFailure(sim.error, hint, frames);
  if (code === 10 && isPayerReserveError(events, sender))
    return new SimulationError(fallback.code, PAYER_RESERVE_MESSAGE, undefined, fallback.details);
  if (code !== 13) return fallback;
  for (const diagnostic of events) {
    const asset = contractOf(diagnostic);
    if (!asset || hint?.addressMap?.[asset] !== "stellar_asset") continue;
    const values = dataOf(diagnostic);
    if (values.length !== 2) continue;
    const [message, account] = values;
    if (
      !isText(message, "trustline entry is missing for account") ||
      account?.switch().name !== "scvAddress"
    )
      continue;
    const address = Address.fromScVal(account).toString();
    if (!StrKey.isValidEd25519PublicKey(address)) continue;
    const role = address === sender ? "sender" : "recipient";
    const label = hint.assetLabels?.[asset] ?? "this asset";
    return new SimulationError(
      "VALIDATION",
      `The ${role} (${address}) has no trustline for ${label}. The ${role} must add a trustline for ${label} before this transfer can proceed.`,
      undefined,
      fallback.details,
    );
  }
  return fallback;
}
