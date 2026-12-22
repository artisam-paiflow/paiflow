import "server-only";
import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { sorobanRpc } from "./client";
import { withInteractiveRpcBudget } from "./interactive-rpc-budget";
import { observeRpcPhase } from "./rpc-phase";

export type ProtectedSwapContracts = { trigger: string; swapper: string; payer: string };
export type OnChainNextStep = { address: string; data: string };

/** What the three contract instances hold. A setting is `null` when its key is absent or
 * holds another type, as in a build Paiflow does not know: it then equals no expected
 * value, so the caller refuses the deployment instead of reporting an RPC failure. */
export type ProtectedSwapState = {
  /** The ledger RPC answered from; one read, so it holds for all three contracts. */
  stateLedger: number;
  codeHashes: { trigger: string; swapper: string; payer: string };
  trigger: { asset: string | null; nextSteps: OnChainNextStep[] | null };
  swapper: {
    assetIn: string | null;
    assetOut: string | null;
    slippageBps: number | null;
    router: string | null;
    parentNode: string | null;
    nextSteps: OnChainNextStep[] | null;
  };
  payer: {
    asset: string | null;
    recipient: string | null;
    amountStroops: string | null;
    percentageBps: number | null;
    parentNode: string | null;
    nextSteps: OnChainNextStep[] | null;
  };
};

const LedgerSchema = z.number().int().positive().max(0xffff_ffff);

function instanceKey(contract: string) {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent(),
    }),
  );
}

/** Same evidence rules as `readInstances` (./execution-state.ts), but it returns the
 * executable hash instead of comparing it with one stored in the snapshot: a
 * Swap -> Pay snapshot stores none. */
async function readInstances(contracts: string[]) {
  const keys = contracts.map(instanceKey);
  const response = await sorobanRpc()._getLedgerEntries(...keys);
  const ledger = LedgerSchema.parse(response.latestLedger);
  const entries = response.entries;
  if (!Array.isArray(entries) || entries.length !== keys.length)
    throw new Error("Missing contract instance");
  const instances = keys.map((key) => {
    const matches = entries.filter((entry) => entry.key === key.toXDR("base64"));
    if (matches.length !== 1) throw new Error("Ambiguous contract instance");
    const match = matches[0]!;
    const modified = LedgerSchema.parse(match.lastModifiedLedgerSeq);
    const liveUntil = LedgerSchema.parse(match.liveUntilLedgerSeq);
    if (modified > ledger || liveUntil < ledger) throw new Error("Inconsistent ledgers");
    const data = xdr.LedgerEntryData.fromXDR(match.xdr, "base64").contractData();
    if (
      !data.contract().toXDR().equals(key.contractData().contract().toXDR()) ||
      !data.key().toXDR().equals(key.contractData().key().toXDR()) ||
      data.durability().name !== "persistent"
    )
      throw new Error("Another contract's entry");
    const instance = data.val().instance();
    return {
      codeHash: instance.executable().wasmHash().toString("hex"),
      read: storageReader(instance.storage() ?? []),
    };
  });
  return { ledger, instances };
}

/** Instance keys are fieldless `#[contracttype]` enum variants: `Vec([Symbol(name)])`. */
function storageReader(storage: xdr.ScMapEntry[]) {
  return <T>(name: string, type: string, decode: (value: xdr.ScVal) => T): T | null => {
    const fields = storage.filter((entry) => {
      const variant = entry.key().switch().name === "scvVec" ? entry.key().vec() : null;
      return (
        variant?.length === 1 &&
        variant[0]!.switch().name === "scvSymbol" &&
        variant[0]!.sym().toString() === name
      );
    });
    if (fields.length !== 1 || fields[0]!.val().switch().name !== type) return null;
    return decode(fields[0]!.val());
  };
}

const address = (value: xdr.ScVal) => Address.fromScVal(value).toString();
const u32 = (value: xdr.ScVal) => value.u32();
const i128 = (value: xdr.ScVal) => (scValToNative(value) as bigint).toString();

/** `Vec<WorkflowTarget>`; anything else in the list makes the whole list unknown. */
function nextSteps(value: xdr.ScVal): OnChainNextStep[] | null {
  const steps = (value.vec() ?? []).map((step) => {
    const fields = step.switch().name === "scvMap" ? (step.map() ?? []) : [];
    const field = (name: string, type: string) =>
      fields.find(
        (entry) =>
          entry.key().switch().name === "scvSymbol" &&
          entry.key().sym().toString() === name &&
          entry.val().switch().name === type,
      );
    const target = field("address", "scvAddress");
    const data = field("data", "scvString");
    if (fields.length !== 2 || !target || !data) return null;
    return { address: address(target.val()), data: data.val().str().toString() };
  });
  return steps.every((step) => step !== null) ? steps : null;
}

/**
 * Read a protected-swap candidate's three contracts in one `getLedgerEntries` call: the
 * executables, and the settings a payment depends on. The instances are read directly
 * because `ParentNode` has no getter. A read only: it writes and simulates nothing.
 *
 * Any failure, timeout or inconsistent answer throws `UPSTREAM_RPC`; it is never evidence
 * that a deployment is legacy.
 */
export async function readProtectedSwapState(
  deploymentId: string,
  contracts: ProtectedSwapContracts,
): Promise<ProtectedSwapState> {
  try {
    const { ledger, instances } = await withInteractiveRpcBudget(() =>
      observeRpcPhase("swap.instances", deploymentId, () =>
        readInstances([contracts.trigger, contracts.swapper, contracts.payer]),
      ),
    );
    const [trigger, swapper, payer] = [instances[0]!, instances[1]!, instances[2]!];
    return {
      stateLedger: ledger,
      codeHashes: {
        trigger: trigger.codeHash,
        swapper: swapper.codeHash,
        payer: payer.codeHash,
      },
      trigger: {
        asset: trigger.read("Asset", "scvAddress", address),
        nextSteps: trigger.read("NextSteps", "scvVec", nextSteps),
      },
      swapper: {
        assetIn: swapper.read("AssetIn", "scvAddress", address),
        assetOut: swapper.read("AssetOut", "scvAddress", address),
        slippageBps: swapper.read("SlippageBps", "scvU32", u32),
        router: swapper.read("Router", "scvAddress", address),
        parentNode: swapper.read("ParentNode", "scvAddress", address),
        nextSteps: swapper.read("NextSteps", "scvVec", nextSteps),
      },
      payer: {
        asset: payer.read("Asset", "scvAddress", address),
        recipient: payer.read("Recipient", "scvAddress", address),
        amountStroops: payer.read("Amount", "scvI128", i128),
        percentageBps: payer.read("PercentageBps", "scvU32", u32),
        parentNode: payer.read("ParentNode", "scvAddress", address),
        nextSteps: payer.read("NextSteps", "scvVec", nextSteps),
      },
    };
  } catch {
    // observeRpcPhase has logged the category; upstream detail never reaches the caller.
    throw new AppError(
      "UPSTREAM_RPC",
      "The wiring and recipient checks for this swap payment could not run: Stellar RPC did not return this deployment's contracts. Please try again.",
    );
  }
}
