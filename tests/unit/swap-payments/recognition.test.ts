import {
  Account,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEDGER,
  OLD_HASHES,
  OWNER,
  RECIPIENT,
  ROUTER,
  USDC_SAC,
  XLM_SAC,
  address,
  deployBlueprints,
  deployRpc,
  edge,
  i128,
  instanceEntry,
  ledgerAnswer,
  native,
  otherContract,
  pay,
  receive,
  steps,
  swap,
  swapDeployment,
  swapGraph,
  u32,
  usdc,
  type RawEntries,
  type SwapFixture,
} from "@/tests/fixtures/protected-swap";

const mock = vi.hoisted(() => ({
  sorobanRpc: vi.fn(),
  horizon: vi.fn(),
  router: vi.fn(),
  rpc: { _getLedgerEntries: vi.fn(), simulateTransaction: vi.fn() },
}));
vi.mock("@/lib/stellar/client", () => ({ sorobanRpc: mock.sorobanRpc, horizon: mock.horizon }));
vi.mock("@/lib/stellar/config", () => ({
  getFactoryAddress: async () => "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
}));
vi.mock("@/lib/deployments/service-work", () => ({ prepareServiceDeployment: vi.fn() }));
vi.mock("@/lib/analytics/outcomes", () => ({
  beginTransactionSubmission: vi.fn(),
  recordTransactionOutcome: vi.fn(),
  transactionObservation: vi.fn(),
}));
vi.mock("@/lib/stellar/relayer-channels", () => ({
  withRelayerChannel: vi.fn(),
  buildRelayerTx: vi.fn(),
}));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  soroswapRouterAddress: mock.router,
}));

import { nodeBlueprint } from "@/lib/stellar/scval";
import { withInteractiveRpcBudget } from "@/lib/stellar/interactive-rpc-budget";
import {
  EXECUTION_V1_WASM_HASHES,
  MUTATION_V1_WASM_HASHES,
  isMutationArtifact,
} from "@/lib/stellar/execution-artifacts";
import { PROTECTED_SWAP_WASM_HASHES } from "@/lib/stellar/protected-swap-artifacts";
import { recogniseSwapPayment } from "@/lib/swap-payments/recognition";
import { SwapIntentSchema } from "@/lib/swap-payments/schema";

let fixture: SwapFixture;

/** Deploy, then forget the RPC calls the deploy made. */
async function deploy(...args: Parameters<typeof swapDeployment>) {
  mock.rpc._getLedgerEntries.mockResolvedValue(deployRpc.account());
  mock.rpc.simulateTransaction.mockResolvedValue(deployRpc.simulation());
  fixture = await swapDeployment(...args);
  mock.sorobanRpc.mockClear();
  mock.rpc.simulateTransaction.mockReset();
  mock.rpc._getLedgerEntries.mockReset();
  mock.rpc._getLedgerEntries.mockImplementation(async (...keys: xdr.LedgerKey[]) =>
    ledgerAnswer(fixture, keys),
  );
}
const recognise = (changes: Partial<SwapFixture["deployment"]> = {}) =>
  recogniseSwapPayment({ ...fixture.deployment, ...changes });
const refusedBy = (check: string, detail: RegExp) => ({
  kind: "refused",
  check,
  message: expect.stringMatching(
    new RegExp(`^Swap payment refused: ${check} check failed \\(.*${detail.source}.*\\)$`),
  ),
});
function expectNoRpc() {
  expect(mock.sorobanRpc).not.toHaveBeenCalled();
  expect(mock.horizon).not.toHaveBeenCalled();
  expect(mock.rpc._getLedgerEntries).not.toHaveBeenCalled();
  expect(mock.rpc.simulateTransaction).not.toHaveBeenCalled();
}
type SnapshotNode = Record<string, unknown>;
const pipeline = () =>
  structuredClone(fixture.deployment.pipelineSnapshot) as unknown as SnapshotNode[];
const params = () =>
  structuredClone(fixture.deployment.paramsSnapshot) as unknown as Array<{
    params: Record<string, unknown>;
  }>;

beforeEach(async () => {
  vi.clearAllMocks();
  mock.sorobanRpc.mockReturnValue(mock.rpc);
  mock.router.mockReturnValue(ROUTER);
  await deploy();
});

describe("the protected set", () => {
  it("holds the three reviewed D1 builds and leaves the policy lists' meaning alone", () => {
    expect(PROTECTED_SWAP_WASM_HASHES).toEqual({
      trigger: "9404daa608b8002cbe5c32413f92ec2efa71c44bf3d631190c672b5eaeec98cf",
      swapper: "0d39bd89386a82702baf59eb44dd0c2cf72e518a5c16e94ef3e15ff1ff4be78e",
      payer: "dcfc03ef0b4f608148313059c531e034ae43d3c2b6ae6149f9766e341c887318",
    });
    expect(EXECUTION_V1_WASM_HASHES).toEqual({
      DEPOSIT_TRIGGER: "501864f26d6acfe1e2c6992caa585a5e7b1b40380b622ba3ba03df16b7a209a3",
      PAYER: "be042aff166c3295cba284600e8455409323491a4e0256524a575d342c5e103b",
      SPLITTER: "5b4303816afddb482e3a850ea9d461d6c5bce0e5ef9a92a5b4e5e9d5dc852f57",
    });
    expect(MUTATION_V1_WASM_HASHES).toEqual({
      DEPOSIT_TRIGGER: "2bd7fd8d6251092f49833513f50e3c04b9188f8da47a7cb73e5c84b521dc16ec",
      PAYER: "dcfc03ef0b4f608148313059c531e034ae43d3c2b6ae6149f9766e341c887318",
      SPLITTER: "589df78f21dfacceaefb59a2b66b019afb487090c3cd31beaf04d5f540768da9",
    });
    expect(isMutationArtifact("SWAPPER", PROTECTED_SWAP_WASM_HASHES.swapper)).toBe(false);
  });
});

describe("row 9: protected", () => {
  it.each([
    ["full amount", { fullAmount: true }, { amountStroops: "0", percentageBps: 10_000 }],
    [
      "percentage",
      { mode: "percentage", percentage: 12.5 },
      { amountStroops: "0", percentageBps: 1_250 },
    ],
    [
      "fixed",
      { mode: "fixed", amountStroops: "2500000" },
      { amountStroops: "2500000", percentageBps: 0 },
    ],
    // The builder keeps a field that the chosen mode does not use.
    [
      "full amount, with a fixed amount left over",
      { fullAmount: true, mode: "fixed", amountStroops: "5" },
      { amountStroops: "0", percentageBps: 10_000 },
    ],
    [
      "full amount, with a percentage left over",
      { fullAmount: true, mode: "percentage", percentage: 7 },
      { amountStroops: "0", percentageBps: 10_000 },
    ],
    [
      "percentage, with a fixed amount left over",
      { mode: "percentage", percentage: 7, amountStroops: "5" },
      { amountStroops: "0", percentageBps: 700 },
    ],
    [
      "fixed, with a percentage left over",
      { mode: "fixed", amountStroops: "5", percentage: 7 },
      { amountStroops: "5", percentageBps: 0 },
    ],
  ])("accepts a %s Pay, from one read of the three instances", async (_name, config, settings) => {
    await deploy(swapGraph(config, { slippageBps: 800 }));
    expect(await recognise()).toEqual({
      kind: "protected",
      deployment: {
        trigger: { nodeId: "in", contract: fixture.contracts.trigger },
        swapper: { nodeId: "swap", contract: fixture.contracts.swapper },
        pay: {
          nodeId: "pay",
          contract: fixture.contracts.payer,
          recipient: RECIPIENT,
          ...settings,
        },
        asset: XLM_SAC,
        assetOut: USDC_SAC,
        router: ROUTER,
        slippageBps: 800,
        stateLedger: LEDGER,
        codeHashes: PROTECTED_SWAP_WASM_HASHES,
      },
    });
    expect(mock.rpc._getLedgerEntries).toHaveBeenCalledTimes(1);
    expect(mock.rpc._getLedgerEntries.mock.calls[0]).toHaveLength(3);
    expect(mock.rpc.simulateTransaction).not.toHaveBeenCalled();
  });

  it("returns values a swap intent accepts unchanged", async () => {
    const result = await recognise();
    if (result.kind !== "protected") throw new Error("Expected a protected deployment");
    const { router, slippageBps, ...deployment } = result.deployment;
    expect(() =>
      SwapIntentSchema.parse({
        ...deployment,
        version: 1,
        flowType: "receive_swap_pay",
        networkPassphraseHash: "ab".repeat(32),
        deploymentId: fixture.deployment.id,
        payer: OWNER,
        amountStroops: "10000000",
        quote: {
          amountOutStroops: "1000000",
          quoteLedger: LEDGER,
          requestedAt: "1766400000",
          router,
        },
        floor: { slippageBps, amountStroops: "990000" },
        minOutStroops: "990000",
        expiresAtLedger: LEDGER + 12,
        maxTime: "1766400050",
        nonce: "cd".repeat(32),
      }),
    ).not.toThrow();
  });

  it("accepts USDC written as a custom asset with the same code and issuer", async () => {
    const custom = { kind: "custom", code: "USDC", issuer: OWNER };
    await deploy(swapGraph({ fullAmount: true, asset: custom }, { assetOut: custom }));
    expect(await recognise()).toMatchObject({ kind: "protected" });
  });

  it("judges a stored graph after its migration: a legacy email step is not a step", async () => {
    const graph = swapGraph();
    await deploy({
      nodes: [
        ...graph.nodes,
        { id: "mail", type: "email_notify", config: { recipients: [], subject: "", body: "" } },
      ],
      edges: [...graph.edges, edge("pay", "mail")],
    });
    expect(await recognise()).toMatchObject({ kind: "protected" });
  });

  it("does not depend on the order RPC returns the entries in", async () => {
    mock.rpc._getLedgerEntries.mockImplementation(async (...keys: xdr.LedgerKey[]) => {
      const answer = ledgerAnswer(fixture, keys);
      return { ...answer, entries: answer.entries.reverse() };
    });
    expect(await recognise()).toMatchObject({ kind: "protected" });
  });
});

describe("rows 1 and 2: existing paths, never protected", () => {
  it.each([{ generation: "conditional-v2" }, { version: 2 }, { version: 2, nodes: "malformed" }])(
    "leaves a conditional deployment to its own path: %j",
    async (paramsSnapshot) => {
      expect(await recognise({ paramsSnapshot })).toEqual({ kind: "conditional" });
      expectNoRpc();
    },
  );
  it.each([
    [{ version: 1, nodes: [{ kind: "pay", nodeId: "pay", recipient: "execution" }] }],
    ["malformed"],
    [null],
  ])("leaves a policy-configured deployment to its own path: %j", async (fieldPolicies) => {
    const graphSnapshot = { ...swapGraph(), fieldPolicies };
    expect(await recognise({ graphSnapshot })).toEqual({ kind: "policy" });
    expectNoRpc();
  });
});

describe("row 3: any other shape is legacy, with no RPC call", () => {
  const split = (id: string) => ({
    id,
    type: "split",
    config: { asset: usdc, recipients: [{ mode: "percentage", address: RECIPIENT, bps: 10_000 }] },
  });
  const custom = { kind: "custom", code: "USDC", issuer: RECIPIENT };
  const chain = (...nodes: Array<{ id: string }>) => ({
    nodes,
    edges: nodes.slice(1).map((node, index) => edge(nodes[index]!.id, node.id)),
  });
  const base = swapGraph();
  it.each<[string, unknown]>([
    ["Receive -> Pay", chain(receive(), pay())],
    ["Receive -> Split", chain(receive(), split("split"))],
    ["three steps without a swap", chain(receive(), pay(), pay("pay2"))],
    [
      "Receive -> Pay beside Swap -> Pay",
      { ...base, edges: [edge("in", "pay"), edge("swap", "pay")] },
    ],
    [
      "Receive -> Swap beside Receive -> Pay",
      { ...base, edges: [edge("in", "swap"), edge("in", "pay")] },
    ],
    ["Swap -> Split", chain(receive(), swap(), split("split"))],
    ["Swap -> Swap", chain(receive(), swap(), swap("swap2"))],
    ["Swap -> Swap -> Pay", chain(receive(), swap(), swap("swap2"), pay())],
    ["Swap -> Pay -> Pay", chain(receive(), swap(), pay(), pay("pay2"))],
    ["Swap -> Pay -> Split", chain(receive(), swap(), pay(), split("split"))],
    ["Receive -> Pay -> Swap", chain(receive(), pay(), swap())],
    ["a payment in USDC", chain(receive("in", usdc), swap(), pay())],
    ["USDC -> XLM", swapGraph(undefined, { assetIn: usdc, assetOut: native })],
    ["a swap that takes USDC", swapGraph(undefined, { assetIn: usdc })],
    ["XLM -> XLM", swapGraph(undefined, { assetOut: native })],
    ["another issuer's USDC", swapGraph(undefined, { assetOut: custom })],
    [
      "a placeholder issuer",
      swapGraph(undefined, { assetOut: { kind: "custom", code: "USDC", issuer: "PENDING:x" } }),
    ],
    [
      "another trigger",
      chain({ ...receive(), type: "web2_webhook" } as { id: string }, swap(), pay()),
    ],
    ["a disconnected extra step", { ...base, nodes: [...base.nodes, pay("pay2")] }],
    ["a third edge", { ...base, edges: [...base.edges, edge("pay", "in")] }],
    ["a missing edge", { ...base, edges: [base.edges[0]] }],
    ["a doubled edge", { ...base, edges: [base.edges[0], { ...base.edges[0], id: "again" }] }],
    ["reversed edges", { ...base, edges: [edge("swap", "in"), edge("pay", "swap")] }],
    ["a branch handle", { ...base, edges: [base.edges[0], edge("swap", "pay", "true")] }],
    ["an unreadable graph", { nodes: "none" }],
    ["no graph", null],
  ])("%s", async (_name, graphSnapshot) => {
    // Everything else about the deployment still says "protected".
    expect(
      await recognise({
        graphSnapshot: graphSnapshot as SwapFixture["deployment"]["graphSnapshot"],
      }),
    ).toEqual({ kind: "legacy" });
    expectNoRpc();
  });
});

describe("row 4: the trigger build comes from the stored deploy transaction", () => {
  const legacy = async (changes: Partial<SwapFixture["deployment"]>) => {
    expect(await recognise(changes)).toEqual({ kind: "legacy" });
    expectNoRpc();
  };
  const withSalt = (salt: unknown) => {
    const nodes = pipeline();
    nodes[0]!.salt = salt;
    return { pipelineSnapshot: nodes } as unknown as Partial<SwapFixture["deployment"]>;
  };
  const source = () => new Account(OWNER, "1");
  const transaction = (...operations: xdr.Operation[]) => {
    const builder = new TransactionBuilder(source(), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    }).setTimeout(180);
    for (const operation of operations) builder.addOperation(operation);
    return builder.build();
  };
  const factoryCall = (method: string, ...args: xdr.ScVal[]) =>
    new Contract(ROUTER).call(method, ...args);
  const redeploy = (blueprints: xdr.ScVal[]) =>
    transaction(
      factoryCall("deploy_pipeline", address(OWNER), xdr.ScVal.scvVec(blueprints)),
    ).toXDR();

  it("treats the builds from before Sprint 2 D1 as legacy", async () => {
    await deploy(swapGraph(), OLD_HASHES);
    await legacy({});
  });
  it("looks only at the trigger: another step on the trusted trigger build is still legacy", async () => {
    await deploy(swapGraph(), {
      ...PROTECTED_SWAP_WASM_HASHES,
      trigger: OLD_HASHES.trigger,
      swapper: PROTECTED_SWAP_WASM_HASHES.trigger,
    });
    await legacy({});
  });
  it("reads a salt stored as a JSON-serialized Buffer too", async () => {
    expect(await recognise(withSalt(fixture.pipeline[0]!.salt.toJSON()))).toMatchObject({
      kind: "protected",
    });
  });
  it("finds the trigger by salt, not by position", async () => {
    const unsignedXdr = redeploy(deployBlueprints(fixture.deployment.unsignedXdr!).reverse());
    expect(await recognise({ unsignedXdr })).toMatchObject({ kind: "protected" });
  });
  it.each([
    ["missing", null],
    ["empty", ""],
    ["garbage", "not-a-transaction"],
    ["truncated", "AAAAAgAAAAA="],
  ])("%s unsignedXdr", async (_name, unsignedXdr) => legacy({ unsignedXdr }));
  it("a transaction that is not one deploy_pipeline call", async () => {
    const blueprints = xdr.ScVal.scvVec(deployBlueprints(fixture.deployment.unsignedXdr!));
    const call = factoryCall("deploy_pipeline", address(OWNER), blueprints);
    const payment = Operation.payment({
      destination: OWNER,
      asset: Asset.native(),
      amount: "1",
    });
    const feeBump = TransactionBuilder.buildFeeBumpTransaction(
      Keypair.random(),
      "1000",
      transaction(call),
      Networks.TESTNET,
    );
    for (const tx of [
      transaction(payment),
      transaction(call, call),
      transaction(factoryCall("deploy", address(OWNER), blueprints)),
      transaction(factoryCall("deploy_pipeline", blueprints)),
      transaction(factoryCall("deploy_pipeline", address(OWNER), address(OWNER))),
      transaction(Operation.uploadContractWasm({ wasm: Buffer.from("00", "hex") })),
      feeBump,
    ])
      await legacy({ unsignedXdr: tx.toXDR() });
  });
  it.each<[string, unknown]>([
    ["missing", undefined],
    ["null", null],
    ["another node's", Buffer.alloc(32, 7).toString("base64")],
    ["short", Buffer.alloc(16, 7).toString("base64")],
    ["not base64", "?".repeat(44)],
    ["a number", 7],
    ["a Buffer of the wrong length", { type: "Buffer", data: [1, 2, 3] }],
    ["a Buffer with impossible bytes", { type: "Buffer", data: Array(32).fill(999) }],
  ])("%s salt", async (_name, salt) => legacy(withSalt(salt)));
  it("the right salt in any other encoding", async () => {
    const { salt } = fixture.pipeline[0]!;
    await legacy(withSalt(`${salt.toString("base64")}\n`));
    await legacy(withSalt(salt.toString("hex")));
    await legacy(withSalt({ data: [...salt] }));
  });
  it("two blueprints with the trigger's salt, or none", async () => {
    const [trigger, ...others] = deployBlueprints(fixture.deployment.unsignedXdr!);
    await legacy({ unsignedXdr: redeploy([trigger!, trigger!, ...others]) });
    await legacy({ unsignedXdr: redeploy(others) });
    await legacy({ unsignedXdr: redeploy([]) });
  });
  it("a malformed blueprint", async () => {
    const salt = fixture.pipeline[0]!.salt;
    const whole = nodeBlueprint(PROTECTED_SWAP_WASM_HASHES.trigger, salt, []).map()!;
    const [, saltEntry, hashEntry] = whole;
    for (const entries of [[saltEntry!], [hashEntry!], [saltEntry!, hashEntry!, hashEntry!]])
      await legacy({ unsignedXdr: redeploy([xdr.ScVal.scvMap(entries)]) });
    await legacy({ unsignedXdr: redeploy([u32(1)]) });
  });
  it("a snapshot without exactly one trigger entry", async () => {
    const nodes = pipeline();
    for (const value of [null, {}, [], nodes.slice(1), [...nodes, nodes[0]!]])
      await legacy({ pipelineSnapshot: value as SwapFixture["deployment"]["pipelineSnapshot"] });
  });
});

describe("row 5: a snapshot that does not match the graph is refused, with no RPC call", () => {
  it.each<[string, (nodes: SnapshotNode[]) => unknown]>([
    ["a missing step", (nodes) => nodes.slice(0, 2)],
    [
      "an extra step",
      (nodes) => [...nodes, { ...nodes[2], nodeId: "pay2", templateKind: "YIELD" }],
    ],
    ["a malformed extra entry", (nodes) => [...nodes, null]],
    ["another kind", ([a, b, c]) => [a, b, { ...c, templateKind: "SPLITTER" }]],
    ["two swappers", ([a, b]) => [a, b, { ...b, nodeId: "pay" }]],
    ["another node ID", ([a, b, c]) => [a, b, { ...c, nodeId: "someone-else" }]],
    ["swapped node IDs", ([a, b, c]) => [a, { ...b, nodeId: "pay" }, { ...c, nodeId: "swap" }]],
    ["a shared address", ([a, b, c]) => [a, b, { ...c, contractAddress: b!.contractAddress }]],
    ["an invalid address", ([a, b, c]) => [a, b, { ...c, contractAddress: "CNOPE" }]],
    ["a wallet address", ([a, b, c]) => [a, b, { ...c, contractAddress: OWNER }]],
    ["no trigger address", ([a, b, c]) => [{ ...a, contractAddress: null }, b, c]],
  ])("%s", async (_name, change) => {
    const pipelineSnapshot = change(pipeline()) as SwapFixture["deployment"]["pipelineSnapshot"];
    expect(await recognise({ pipelineSnapshot })).toEqual(refusedBy("wiring", /three steps/));
    expectNoRpc();
  });
});

describe("row 6: an unusable ledger read is an error, never legacy", () => {
  const unavailable = { code: "UPSTREAM_RPC", message: expect.stringMatching(/wiring.*recipient/) };
  it("RPC fails, and the upstream error stays private", async () => {
    mock.rpc._getLedgerEntries.mockRejectedValue(new Error("https://rpc.example/?key=private"));
    await expect(recognise()).rejects.toMatchObject(unavailable);
    await expect(recognise()).rejects.not.toThrow(/private/);
  });
  it("the interactive RPC budget is spent", async () => {
    await expect(withInteractiveRpcBudget(() => recognise(), 0)).rejects.toMatchObject(unavailable);
    expect(mock.rpc._getLedgerEntries).not.toHaveBeenCalled();
  });
  it.each<[string, (answer: RawEntries) => unknown]>([
    ["no entries", (answer) => ({ ...answer, entries: null })],
    ["an empty list", (answer) => ({ ...answer, entries: [] })],
    ["one missing entry", (answer) => ({ ...answer, entries: answer.entries.slice(1) })],
    [
      "an entry nobody asked for",
      ({ entries, ...rest }) => ({
        ...rest,
        entries: [...entries, instanceEntry(otherContract(), fixture.instances.payer)],
      }),
    ],
    ["a fourth entry", ({ entries, ...rest }) => ({ ...rest, entries: [...entries, entries[0]] })],
    ["one contract twice", ({ entries: [a, b], ...rest }) => ({ ...rest, entries: [a, b, b] })],
    ["no ledger", ({ entries }) => ({ entries })],
    ["ledger 0", (answer) => ({ ...answer, latestLedger: 0 })],
    [
      "a change after the reported ledger",
      ({ entries: [a, ...rest], latestLedger }) => ({
        latestLedger,
        entries: [{ ...a, lastModifiedLedgerSeq: latestLedger + 1 }, ...rest],
      }),
    ],
    [
      "an expired instance",
      ({ entries: [a, ...rest], latestLedger }) => ({
        latestLedger,
        entries: [{ ...a, liveUntilLedgerSeq: latestLedger - 1 }, ...rest],
      }),
    ],
    [
      "another contract's data under a requested key",
      ({ entries: [a, b, c], ...rest }) => ({
        ...rest,
        entries: [a, { ...b, xdr: c!.xdr }, c],
      }),
    ],
    [
      "unreadable data",
      ({ entries: [a, ...rest], latestLedger }) => ({
        latestLedger,
        entries: [{ ...a, xdr: "AAAA" }, ...rest],
      }),
    ],
    [
      "a contract that is not WASM",
      ({ entries: [a, ...rest], latestLedger }) => {
        const data = xdr.LedgerEntryData.fromXDR(a!.xdr, "base64");
        data
          .contractData()
          .val()
          .instance()
          .executable(xdr.ContractExecutable.contractExecutableStellarAsset());
        return { latestLedger, entries: [{ ...a, xdr: data.toXDR("base64") }, ...rest] };
      },
    ],
  ])("%s", async (_name, change) => {
    mock.rpc._getLedgerEntries.mockImplementation(async (...keys: xdr.LedgerKey[]) =>
      change(ledgerAnswer(fixture, keys)),
    );
    await expect(recognise()).rejects.toMatchObject(unavailable);
  });
});

describe("row 7: code, wiring, assets, router and slippage", () => {
  it.each<[string, RegExp, () => void]>([
    ["trigger code", /trigger.*code/, () => (fixture.instances.trigger.hash = OLD_HASHES.trigger)],
    ["swapper code", /swapper.*code/, () => (fixture.instances.swapper.hash = OLD_HASHES.swapper)],
    ["payer code", /payer.*code/, () => (fixture.instances.payer.hash = "ab".repeat(32))],
    ["trigger asset", /trigger.*XLM/, () => set("trigger", "Asset", address(USDC_SAC))],
    [
      "trigger next step",
      /trigger.*swapper/,
      () => set("trigger", "NextSteps", steps(otherContract())),
    ],
    ["no trigger next step", /trigger.*swapper/, () => set("trigger", "NextSteps", steps())],
    [
      "a second trigger next step",
      /trigger.*swapper/,
      () => set("trigger", "NextSteps", steps(fixture.contracts.swapper, otherContract())),
    ],
    [
      "trigger next-step data",
      /trigger.*swapper/,
      () => set("trigger", "NextSteps", steps([fixture.contracts.swapper, "x"])),
    ],
    ["swapper asset in", /swapper.*XLM/, () => set("swapper", "AssetIn", address(USDC_SAC))],
    ["swapper asset out", /swapper.*USDC/, () => set("swapper", "AssetOut", address(XLM_SAC))],
    ["slippage", /slippage/, () => set("swapper", "SlippageBps", u32(101))],
    ["slippage of another type", /slippage/, () => set("swapper", "SlippageBps", i128(100n))],
    ["router", /router/, () => set("swapper", "Router", address(otherContract()))],
    [
      "swapper parent",
      /swapper's parent/,
      () => set("swapper", "ParentNode", address(otherContract())),
    ],
    [
      "swapper next step",
      /swapper.*Pay step/,
      () => set("swapper", "NextSteps", steps(otherContract())),
    ],
    [
      "swapper next-step data",
      /swapper.*Pay step/,
      () => set("swapper", "NextSteps", steps([fixture.contracts.payer, "x"])),
    ],
    ["payer asset", /USDC/, () => set("payer", "Asset", address(XLM_SAC))],
    [
      "payer parent",
      /Pay step's parent/,
      () => set("payer", "ParentNode", address(fixture.contracts.trigger)),
    ],
    ["a step after Pay", /last step/, () => set("payer", "NextSteps", steps(otherContract()))],
    [
      "an unreadable step after Pay",
      /last step/,
      () => set("payer", "NextSteps", xdr.ScVal.scvVec([u32(1)])),
    ],
    [
      "absent payer next steps",
      /last step/,
      () => delete fixture.instances.payer.storage.NextSteps,
    ],
    [
      "absent swapper parent",
      /swapper's parent/,
      () => delete fixture.instances.swapper.storage.ParentNode,
    ],
  ])("refuses a wrong %s", async (_name, detail, change) => {
    change();
    expect(await recognise()).toEqual(refusedBy("wiring", detail));
  });
  function set(role: "trigger" | "swapper" | "payer", key: string, value: xdr.ScVal) {
    fixture.instances[role].storage[key] = value;
  }

  it.each(["swapper", "payer"] as const)(
    "refuses the new trigger deployed with an unknown %s",
    async (role) => {
      await deploy(swapGraph(), { ...PROTECTED_SWAP_WASM_HASHES, [role]: "5e".repeat(32) });
      expect(await recognise()).toEqual(refusedBy("wiring", new RegExp(`${role}.*code`)));
    },
  );
  it("refuses unknown code whose storage Paiflow cannot read; it is not an RPC error", async () => {
    fixture.instances.swapper = { hash: "ab".repeat(32), storage: {} };
    expect(await recognise()).toEqual(refusedBy("wiring", /swapper.*code/));
  });
  it("refuses when this environment has no router", async () => {
    mock.router.mockReturnValue(undefined);
    expect(await recognise()).toEqual(refusedBy("wiring", /router/));
  });
  it("refuses slippage that is unreadable both in the snapshot and on-chain", async () => {
    const paramsSnapshot = params();
    delete paramsSnapshot[1]!.params.slippageBps;
    delete fixture.instances.swapper.storage.SlippageBps;
    expect(
      await recognise({ paramsSnapshot } as unknown as Partial<SwapFixture["deployment"]>),
    ).toEqual(refusedBy("wiring", /slippage/));
  });
  it("refuses when the graph and the constructor parameters disagree on slippage", async () => {
    const paramsSnapshot = params();
    paramsSnapshot[1]!.params.slippageBps = 5_000;
    fixture.instances.swapper.storage.SlippageBps = u32(5_000);
    expect(
      await recognise({ paramsSnapshot } as unknown as Partial<SwapFixture["deployment"]>),
    ).toEqual(refusedBy("wiring", /slippage/));
  });
});

describe("constructor parameters nobody can read", () => {
  it.each(["malformed", null, { nodes: [] }, [{ nodeId: 7 }]])("%j", async (paramsSnapshot) => {
    expect(
      await recognise({ paramsSnapshot } as unknown as Partial<SwapFixture["deployment"]>),
    ).toEqual(refusedBy("wiring", /slippage/));
  });
});

describe("row 8: the Pay settings against the deployed configuration", () => {
  const other = OWNER;
  it.each<[string, RegExp, string, () => xdr.ScVal]>([
    ["recipient", /recipient/, "Recipient", () => address(other)],
    ["contract recipient", /recipient/, "Recipient", () => address(otherContract())],
    ["amount", /amount/, "Amount", () => i128(1n)],
    ["amount type", /amount/, "Amount", () => u32(0)],
    ["percentage", /percentage/, "PercentageBps", () => u32(9_999)],
  ])("refuses a different on-chain %s", async (_name, detail, key, value) => {
    fixture.instances.payer.storage[key] = value();
    expect(await recognise()).toEqual(refusedBy("recipient", detail));
  });
  it("refuses a fixed Pay one stroop off, beyond float precision", async () => {
    await deploy(swapGraph({ mode: "fixed", amountStroops: "9007199254740993" }));
    expect(await recognise()).toMatchObject({ kind: "protected" });
    fixture.instances.payer.storage.Amount = i128(9007199254740992n);
    expect(await recognise()).toEqual(refusedBy("recipient", /amount/));
  });
  it("refuses when the graph and the constructor parameters disagree, even if the chain matches one", async () => {
    for (const change of [
      { recipient: other },
      { percentageBps: 5_000 },
      { amountStroops: "5" },
      { kind: "splitter" },
    ]) {
      const paramsSnapshot = params();
      Object.assign(paramsSnapshot[2]!.params, change);
      expect(
        await recognise({ paramsSnapshot } as unknown as Partial<SwapFixture["deployment"]>),
      ).toEqual(refusedBy("recipient", /unclear/));
    }
    const graphSnapshot = swapGraph({ fullAmount: true, recipient: other });
    fixture.instances.payer.storage.Recipient = address(other);
    expect(await recognise({ graphSnapshot })).toEqual(refusedBy("recipient", /unclear/));
  });
  it("refuses a fixed Pay whose amounts disagree, or are zero on every side", async () => {
    await deploy(swapGraph({ mode: "fixed", amountStroops: "7" }));
    const disagreeing = swapGraph({ mode: "fixed", amountStroops: "8" });
    expect(await recognise({ graphSnapshot: disagreeing })).toEqual(
      refusedBy("recipient", /unclear/),
    );
    await deploy(swapGraph({ mode: "fixed", amountStroops: "0" }));
    expect(await recognise()).toEqual(refusedBy("recipient", /unclear/));
  });
  it("refuses missing or repeated constructor parameters for the Pay step", async () => {
    const all = params();
    for (const paramsSnapshot of [all.slice(0, 2), [...all, all[2]!]])
      expect(
        await recognise({ paramsSnapshot } as unknown as Partial<SwapFixture["deployment"]>),
      ).toEqual(refusedBy("recipient", /unclear/));
  });
  it("reports wiring first when both are wrong", async () => {
    fixture.instances.payer.storage.Recipient = address(other);
    fixture.instances.payer.storage.NextSteps = steps(otherContract());
    expect(await recognise()).toEqual(refusedBy("wiring", /last step/));
  });
});
