import {
  Address,
  Asset,
  Networks,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import type { Deployment } from "@prisma/client";
import type { Mock } from "vitest";
import { FlowGraphSchema } from "@/lib/flows/schema";
import { flowToPipeline } from "@/lib/flows/to-params";
import { preparePipelineDeployTx } from "@/lib/stellar/deploy";
import { PROTECTED_SWAP_WASM_HASHES } from "@/lib/stellar/protected-swap-artifacts";
import { paymentAccountResponse } from "@/tests/unit/stellar/payment-account-fixture";

/**
 * A Receive XLM -> Swap -> Pay deployment made by the app's own encoders: the graph is
 * compiled by `flowToPipeline`, the deploy transaction is built by `preparePipelineDeployTx`,
 * and the contracts' instance storage is taken from that transaction's constructor
 * arguments. Only the RPC client is mocked, by the test file (`swapRpc()` answers it).
 */
export const OWNER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
export const RECIPIENT = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
export const ROUTER = "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD";
export const XLM_SAC = Asset.native().contractId(Networks.TESTNET);
export const USDC_SAC = new Asset("USDC", OWNER).contractId(Networks.TESTNET);
/** The builds the app deployed before Sprint 2 D1. The payer build did not change. */
export const OLD_HASHES = {
  trigger: "2bd7fd8d6251092f49833513f50e3c04b9188f8da47a7cb73e5c84b521dc16ec",
  swapper: "5e".repeat(32),
  payer: PROTECTED_SWAP_WASM_HASHES.payer,
};

export const native = { kind: "native" };
export const usdc = { kind: "known", symbol: "USDC" };
export const receive = (id = "in", asset: object = native) => ({
  id,
  type: "on_receive",
  config: { asset },
});
export const swap = (id = "swap", config: object = {}) => ({
  id,
  type: "swap",
  config: { assetIn: native, assetOut: usdc, slippageBps: 100, deadlineSecs: 300, ...config },
});
export const pay = (id = "pay", config: object = { fullAmount: true }) => ({
  id,
  type: "pay",
  config: { recipient: RECIPIENT, asset: usdc, ...config },
});
export const edge = (source: string, target: string, sourceHandle?: string) => ({
  id: `${source}-${target}`,
  source,
  target,
  ...(sourceHandle ? { sourceHandle } : {}),
});
export const swapGraph = (payConfig?: object, swapConfig?: object) => ({
  nodes: [receive(), swap("swap", swapConfig), pay("pay", payConfig)],
  edges: [edge("in", "swap"), edge("swap", "pay")],
});

export type SwapInstance = { hash: string; storage: Record<string, xdr.ScVal> };
type Role = "trigger" | "swapper" | "payer";
export type SwapFixture = {
  deployment: Pick<
    Deployment,
    "id" | "graphSnapshot" | "paramsSnapshot" | "pipelineSnapshot" | "unsignedXdr"
  >;
  contracts: Record<Role, string>;
  /** The three live contracts; a test edits these to break one thing. */
  instances: Record<Role, SwapInstance>;
  /** `prepared.pipeline` before storage, with its salts as Buffers. */
  pipeline: Awaited<ReturnType<typeof preparePipelineDeployTx>>["pipeline"];
};

const ROLES = { DEPOSIT_TRIGGER: "trigger", SWAPPER: "swapper", PAYER: "payer" } as const;
/** Constructor parameter order in each contract's `__constructor` (contracts/). */
const CONSTRUCTOR_KEYS: Record<Role, string[]> = {
  trigger: ["Admin", "Asset", "NextSteps"],
  swapper: [
    "Admin",
    "AssetIn",
    "AssetOut",
    "SlippageBps",
    "Router",
    "DeadlineSecs",
    "ParentNode",
    "NextSteps",
  ],
  payer: ["Admin", "Asset", "Recipient", "Amount", "PercentageBps", "NextSteps", "ParentNode"],
};

export function deployBlueprints(unsignedXdr: string): xdr.ScVal[] {
  const tx = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET) as Transaction;
  const operation = tx.operations[0]!;
  if (operation.type !== "invokeHostFunction") throw new Error("Not a deploy transaction");
  return operation.func.invokeContract().args()[1]!.vec()!;
}

export async function swapDeployment(
  graphSnapshot: object = swapGraph(),
  hashes: Record<Role, string> = PROTECTED_SWAP_WASM_HASHES,
): Promise<SwapFixture> {
  const graph = FlowGraphSchema.parse(graphSnapshot);
  const params = flowToPipeline(graph, undefined, { ownerAddress: OWNER });
  const role = (templateKind: string) => ROLES[templateKind as keyof typeof ROLES];
  const prepared = await preparePipelineDeployTx({
    sourceAccount: OWNER,
    graph,
    nodes: params.map((node) => ({ ...node, wasmHash: hashes[role(node.templateKind)] })),
  });
  const contracts = {} as Record<Role, string>;
  const instances = {} as Record<Role, SwapInstance>;
  deployBlueprints(prepared.xdr).forEach((blueprint, index) => {
    const node = prepared.pipeline[index]!;
    const args = blueprint.map()![0]!.val().vec()!;
    const keys = CONSTRUCTOR_KEYS[role(node.templateKind)];
    if (keys.length !== args.length) throw new Error("Constructor arguments changed");
    contracts[role(node.templateKind)] = node.contractAddress;
    instances[role(node.templateKind)] = {
      hash: hashes[role(node.templateKind)],
      storage: Object.fromEntries(keys.map((key, i) => [key, args[i]!])),
    };
  });
  return {
    contracts,
    instances,
    pipeline: prepared.pipeline,
    deployment: {
      id: "11111111-1111-4111-8111-111111111111",
      graphSnapshot: structuredClone(graphSnapshot) as Deployment["graphSnapshot"],
      paramsSnapshot: JSON.parse(JSON.stringify(params)),
      // Prisma stores a Buffer inside a Json column as base64
      // (tests/unit/swap-payments/recognition-stored-row.test.ts).
      pipelineSnapshot: JSON.parse(
        JSON.stringify(
          prepared.pipeline.map((node) => ({ ...node, salt: node.salt.toString("base64") })),
        ),
      ),
      unsignedXdr: prepared.xdr,
    },
  };
}

export const address = (value: string) => new Address(value).toScVal();
export const i128 = (value: bigint) => nativeToScVal(value, { type: "i128" });
export const u32 = (value: number) => nativeToScVal(value, { type: "u32" });
export const steps = (...targets: Array<string | [address: string, data: string]>) =>
  xdr.ScVal.scvVec(
    targets.map((target) => {
      const [to, data] = typeof target === "string" ? [target, ""] : target;
      return xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("address"), val: address(to) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("data"), val: xdr.ScVal.scvString(data) }),
      ]);
    }),
  );
export const otherContract = (byte = 9) => StrKey.encodeContract(Buffer.alloc(32, byte));

export const LEDGER = 5_000;

/** One raw `getLedgerEntries` entry for a contract instance. */
export function instanceEntry(contract: string, instance: SwapInstance) {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent(),
    }),
  );
  return {
    key: key.toXDR("base64"),
    lastModifiedLedgerSeq: LEDGER - 10,
    liveUntilLedgerSeq: LEDGER + 1_000,
    xdr: xdr.LedgerEntryData.contractData(
      new xdr.ContractDataEntry({
        ext: new xdr.ExtensionPoint(0),
        contract: key.contractData().contract(),
        key: key.contractData().key(),
        durability: xdr.ContractDataDurability.persistent(),
        val: xdr.ScVal.scvContractInstance(
          new xdr.ScContractInstance({
            executable: xdr.ContractExecutable.contractExecutableWasm(
              Buffer.from(instance.hash, "hex"),
            ),
            storage: Object.entries(instance.storage).map(
              ([name, val]) =>
                new xdr.ScMapEntry({
                  key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name)]),
                  val,
                }),
            ),
          }),
        ),
      }),
    ).toXDR("base64"),
  };
}

export type RawEntries = { latestLedger: number; entries: ReturnType<typeof instanceEntry>[] };

/** The ledger's answer about a fixture's contracts, in the requested order. */
export function ledgerAnswer(fixture: SwapFixture, keys: xdr.LedgerKey[]): RawEntries {
  const entries = (Object.keys(fixture.contracts) as Role[]).map((role) =>
    instanceEntry(fixture.contracts[role], fixture.instances[role]),
  );
  return {
    latestLedger: LEDGER,
    entries: keys.flatMap((key) => entries.filter((entry) => entry.key === key.toXDR("base64"))),
  };
}

/** What `preparePipelineDeployTx` needs from RPC. */
export const deployRpc = {
  account: () => paymentAccountResponse(OWNER),
  simulation: () => ({
    _parsed: true,
    id: "1",
    latestLedger: LEDGER,
    events: [],
    minResourceFee: "1000",
    transactionData: new SorobanDataBuilder(),
    result: { auth: [], retval: xdr.ScVal.scvVoid() },
  }),
};

export const QUOTE_LEDGER = LEDGER + 1;
export const invokedCall = (tx: Transaction) => {
  const operation = tx.operations[0]!;
  if (operation.type !== "invokeHostFunction") throw new Error("Not a contract call");
  return operation.func.invokeContract();
};
const footprintKey = (contract: string) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent(),
    }),
  );
/** What the swap call needs: entries it reads, entries it writes, and resources. The figures
 * are what testnet answered for a preparation with 1,000,000 instructions of headroom. */
export const swapResources = () =>
  new SorobanDataBuilder()
    .setFootprint([footprintKey(ROUTER)], [footprintKey(XLM_SAC), footprintKey(USDC_SAC)])
    .setResources(8_284_158, 260, 2_292)
    .setResourceFee("416996");

/** RPC's answer to a contract call a payer signs, with the authorization the deposit
 * trigger asks for: the call itself, then the transfer from the payer to the trigger. */
export function swapSimulation(tx: Transaction) {
  const call = invokedCall(tx);
  const [payer, asset, amount] = call.args();
  const authorized = xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn;
  return {
    _parsed: true,
    id: "1",
    latestLedger: QUOTE_LEDGER,
    events: [],
    minResourceFee: "416996",
    transactionData: swapResources(),
    result: {
      retval: xdr.ScVal.scvVoid(),
      auth: [
        new xdr.SorobanAuthorizationEntry({
          credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
          rootInvocation: new xdr.SorobanAuthorizedInvocation({
            function: authorized(call),
            subInvocations: [
              new xdr.SorobanAuthorizedInvocation({
                function: authorized(
                  new xdr.InvokeContractArgs({
                    contractAddress: asset!.address(),
                    functionName: "transfer",
                    args: [payer!, xdr.ScVal.scvAddress(call.contractAddress()), amount!],
                  }),
                ),
                subInvocations: [],
              }),
            ],
          }),
        }),
      ],
    },
  };
}

/** The router's answer to `router_get_amounts_out`, for the amount it was asked about. */
export const quoteSimulation = (tx: Transaction, amountOut: bigint) => ({
  _parsed: true,
  id: "1",
  latestLedger: QUOTE_LEDGER,
  events: [],
  minResourceFee: "1000",
  transactionData: new SorobanDataBuilder(),
  result: {
    auth: [],
    retval: xdr.ScVal.scvVec([invokedCall(tx).args()[0]!, i128(amountOut)]),
  },
});

/**
 * RPC's answer to a call that reverts, in the shape testnet gives it: `error` holds the code
 * alone, and the contracts that raised and passed it on are only in `events`, the origin first.
 */
export const revertedSimulation = (
  code: number,
  frames: Array<{
    contract: string;
    data?: xdr.ScVal;
    type?: xdr.ContractEventType;
    /** Its own error, if it is not the one the call failed with. */
    code?: number;
  }>,
) => ({
  _parsed: true as const,
  id: "1",
  latestLedger: QUOTE_LEDGER,
  error: `HostError: Error(Contract, #${code})`,
  events: frames.map(
    ({ contract, data, type, code: own = code }) =>
      new xdr.DiagnosticEvent({
        inSuccessfulContractCall: false,
        event: new xdr.ContractEvent({
          ext: new xdr.ExtensionPoint(0),
          contractId: StrKey.decodeContract(contract) as unknown as xdr.Hash,
          type: type ?? xdr.ContractEventType.diagnostic(),
          body: new xdr.ContractEventBody(
            0,
            new xdr.ContractEventV0({
              topics: [
                xdr.ScVal.scvSymbol("error"),
                xdr.ScVal.scvError(xdr.ScError.sceContract(own)),
              ],
              data: data ?? xdr.ScVal.scvVoid(),
            }),
          ),
        }),
      }),
  ),
});
type SwapParties = Record<"trigger" | "swapper" | "pay" | "payer", string>;
/** Reverted swap simulations, and what preparation and submission must both say about each. */
export const swapReverts: Array<
  [string, (parties: SwapParties) => ReturnType<typeof revertedSimulation>, RegExp]
> = (() => {
  const outOfRange = xdr.ScVal.scvVec([
    xdr.ScVal.scvString("resulting balance is not within the allowed range"),
    i128(20_000_000n),
    i128(10n),
    i128((1n << 63n) - 1n),
  ]);
  const transfer = (from: string, to: string) =>
    xdr.ScVal.scvVec([
      xdr.ScVal.scvString("contract call failed"),
      xdr.ScVal.scvSymbol("transfer"),
      xdr.ScVal.scvVec([address(from), address(to), i128(BigInt(SWAP_AMOUNT))]),
    ]);
  return [
    [
      "an amount above the payer's balance",
      ({ trigger }) => revertedSimulation(103, [{ contract: trigger }]),
      /balance is too low for this amount/,
    ],
    [
      "an amount that takes the payer below its reserve",
      ({ trigger, payer }) =>
        revertedSimulation(10, [
          { contract: XLM_SAC, data: outOfRange },
          { contract: trigger, data: transfer(payer, trigger) },
        ]),
      /must keep a small reserve of XLM/,
    ],
    [
      "an XLM balance error that is not the payer's",
      ({ trigger, swapper }) =>
        revertedSimulation(10, [
          { contract: XLM_SAC, data: outOfRange },
          { contract: swapper, data: transfer(swapper, ROUTER) },
          { contract: trigger },
        ]),
      /There isn't enough XLM to cover this transfer/,
    ],
    [
      "the same code from another token",
      ({ trigger, swapper, payer }) =>
        revertedSimulation(10, [
          { contract: USDC_SAC, data: outOfRange },
          { contract: swapper, data: transfer(payer, trigger) },
          { contract: trigger },
        ]),
      /There isn't enough USDC to cover this transfer/,
    ],
    [
      "a pool that pays too little",
      ({ trigger, swapper }) =>
        revertedSimulation(507, [
          { contract: ROUTER },
          { contract: swapper },
          { contract: trigger },
        ]),
      /Soroswap would return less/,
    ],
    [
      "the trigger's number raised by the Pay contract",
      ({ trigger, swapper, pay }) =>
        revertedSimulation(103, [{ contract: pay }, { contract: swapper }, { contract: trigger }]),
      /error #103/,
    ],
    [
      "an earlier error that was not what failed the call",
      ({ trigger }) =>
        revertedSimulation(103, [{ contract: ROUTER, code: 507 }, { contract: trigger }]),
      /balance is too low for this amount/,
    ],
    [
      "a contract that only publishes something like an error",
      ({ trigger, pay }) =>
        revertedSimulation(103, [
          { contract: trigger, type: xdr.ContractEventType.contract() },
          { contract: pay },
        ]),
      /error #103/,
    ],
  ];
})();

/** A copy of a transaction with one thing in its envelope changed. */
export function altered(tx: Transaction, change: (raw: xdr.Transaction) => void): Transaction {
  const envelope = xdr.TransactionEnvelope.fromXDR(tx.toEnvelope().toXDR());
  change(envelope.v1().tx());
  return TransactionBuilder.fromXDR(envelope.toXDR("base64"), Networks.TESTNET) as Transaction;
}

type RpcMock = Record<
  "_getLedgerEntries" | "simulateTransaction" | "sendTransaction" | "getTransaction",
  Mock
>;
/** The router's output for `SWAP_AMOUNT`, as testnet quoted it. */
export const ROUTER_OUTPUT = 57_886_492n;
export const SWAP_AMOUNT = "100000000";

/** Healthy answers for a live deployment: accounts, the three contracts, the quote, the swap
 * simulation, a queued send and a transaction no ledger holds yet. */
export function answerSwapRpc(rpc: RpcMock, fixture: SwapFixture) {
  rpc._getLedgerEntries.mockImplementation(async (...keys: xdr.LedgerKey[]) =>
    keys[0]!.switch().name === "account"
      ? paymentAccountResponse(
          StrKey.encodeEd25519PublicKey(keys[0]!.account().accountId().ed25519()),
        )
      : ledgerAnswer(fixture, keys),
  );
  rpc.simulateTransaction.mockImplementation(async (tx: Transaction) =>
    invokedCall(tx).functionName().toString() === "router_get_amounts_out"
      ? quoteSimulation(tx, ROUTER_OUTPUT)
      : swapSimulation(tx),
  );
  rpc.sendTransaction.mockResolvedValue({ status: "PENDING" });
  rpc.getTransaction.mockResolvedValue({ status: "NOT_FOUND" });
}
