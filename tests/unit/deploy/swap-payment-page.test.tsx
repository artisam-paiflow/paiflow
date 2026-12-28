/**
 * The payment page of a protected swap deployment against the real server (#1397, SOW §6.3:
 * previewed values match the signed transaction, 100%). The page, its form, the prepare, submit and
 * tx-status routes, PostgreSQL and the wallet connection run for real; only the RPC client and the
 * browser extension are made up.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  Keypair,
  Networks,
  Transaction,
  TransactionBuilder,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEDGER,
  OLD_HASHES,
  OWNER,
  RECIPIENT,
  ROUTER,
  ROUTER_OUTPUT,
  SWAP_AMOUNT,
  answerSwapRpc,
  deployRpc,
  edge,
  invokedCall,
  native,
  otherContract,
  pay,
  receive,
  swapDeployment,
  swapGraph,
  usdc,
  type SwapFixture,
} from "@/tests/fixtures/protected-swap";
import { ctx, request } from "@/tests/unit/api/v1/execute-fixtures";
import { scratchDatabase } from "@/tests/helpers/scratch-database";
import { formatStroops } from "@/lib/utils";
import { SwapIntentSchema } from "@/lib/swap-payments/schema";

const mock = vi.hoisted(() => {
  // jsdom and the SDK's Node Buffer have different Uint8Array realms.
  Object.defineProperty(globalThis, "Uint8Array", {
    configurable: true,
    writable: true,
    value: Object.getPrototypeOf(Buffer.prototype).constructor,
  });
  return {
    client: null as unknown as PrismaClient,
    kit: null as unknown,
    rpc: {
      _getLedgerEntries: vi.fn(),
      simulateTransaction: vi.fn(),
      sendTransaction: vi.fn(),
      getTransaction: vi.fn(),
    },
  };
});
vi.mock("@/lib/db", () => ({
  db: new Proxy(
    {},
    {
      get(_target, key) {
        const value = Reflect.get(mock.client, key);
        return typeof value === "function" ? value.bind(mock.client) : value;
      },
    },
  ),
}));
vi.mock("@/lib/redis", () => ({ redis: () => null }));
vi.mock("@/lib/auth", () => ({ getSessionUser: async () => null }));
vi.mock("@/lib/stellar/client", () => ({ sorobanRpc: () => mock.rpc, horizon: vi.fn() }));
vi.mock("@/lib/stellar/events", () => ({
  pollEventsFor: vi.fn(async () => 1),
  recordAllowanceEvent: vi.fn(),
}));
vi.mock("@/lib/stellar/trustline-check", () => ({ checkPayoutTrustlines: async () => [] }));
vi.mock("@/lib/stellar/config", () => ({
  getFactoryAddress: async () => "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
}));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  soroswapRouterAddress: () => ROUTER,
  stellarRelayerAddress: () => OWNER,
}));
vi.mock("@/lib/analytics/client", () => ({ track: vi.fn() }));
vi.mock("@/lib/wallet-tracking", () => ({ trackWalletConnection: vi.fn() }));
vi.mock("@/components/deploy/wallet-kit", () => ({
  getWalletKit: async () => mock.kit,
  getCachedWalletKit: () => mock.kit,
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not-found");
  },
}));

import TriggerPage from "@/app/trigger/[deploymentId]/page";
import { POST as prepareRoute } from "@/app/api/deployments/[id]/protected-swap/prepare/route";
import { POST as submitRoute } from "@/app/api/deployments/[id]/protected-swap/submit/route";
import { GET as statusRoute } from "@/app/api/deployments/[id]/tx-status/route";

const scratch = scratchDatabase();
let db: PrismaClient;
let ownerId: string;
let flowId: string;
let payer: Keypair;
let sign: ReturnType<typeof vi.fn<(xdr: string) => Promise<{ signedTxXdr: string }>>>;
let urls: string[];
/** `contractAddress` is unique. */
let contracts = 20;

async function build(...args: Parameters<typeof swapDeployment>) {
  mock.rpc._getLedgerEntries.mockResolvedValue(deployRpc.account());
  mock.rpc.simulateTransaction.mockResolvedValue(deployRpc.simulation());
  const fixture = await swapDeployment(...args);
  answerSwapRpc(mock.rpc, fixture);
  return fixture;
}
async function deploy(fixture: SwapFixture, data: object = {}) {
  const row = await db.deployment.create({
    data: {
      ownerId,
      flowId,
      network: "testnet",
      status: "CONFIRMED",
      contractAddress: fixture.contracts.trigger,
      ...({ ...fixture.deployment, id: undefined, ...data } as object),
    } as Prisma.DeploymentUncheckedCreateInput,
  });
  return row.id;
}
const openPage = async (id: string) => {
  const page = await TriggerPage({ params: Promise.resolve({ deploymentId: id }) });
  await act(async () => void render(page));
};
const shown = (id: string) => screen.getByTestId(id).textContent;
const state = () => screen.getByTestId("swap-payment-state").dataset.state;
const click = (name: string | RegExp) =>
  act(async () => void fireEvent.click(screen.getByRole("button", { name })));

beforeAll(async () => {
  mock.client = db = await scratch.start();
  ownerId = (await db.user.create({ data: { username: "swap-page", passwordHash: "x" } })).id;
  flowId = (
    await db.flow.create({
      data: { ownerId, name: "Coffee", templateKind: "ROUTER", graph: {}, parameters: {} },
    })
  ).id;
}, 120_000);
afterAll(() => scratch.stop());
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  payer = Keypair.random();
  urls = [];
  sign = vi.fn(async (xdr: string) => {
    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
    tx.sign(payer);
    return { signedTxXdr: tx.toXDR() };
  });
  mock.kit = {
    kit: {
      openModal: async (options: { onWalletSelected: (wallet: object) => void }) =>
        options.onWalletSelected({ id: "freighter", name: "Freighter" }),
      setWallet: () => {},
      getAddress: async () => ({ address: payer.publicKey() }),
      getNetwork: async () => ({ networkPassphrase: Networks.TESTNET }),
      signTransaction: sign,
    },
    client: null,
    modal: null,
    module: null,
    mobile: false,
  };
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("navigator", {
    userAgent: "Desktop",
    locks: {
      request: async (_key: string, _options: unknown, action: (lock: object) => unknown) =>
        action({}),
    },
  });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    urls.push(url);
    const req = request(
      url,
      init?.body ? { body: JSON.parse(init.body as string) } : {},
    ) as NextRequest;
    const context = ctx(url.split("/")[3]!);
    if (url.includes("/protected-swap/prepare")) return prepareRoute(req, context);
    if (url.includes("/protected-swap/submit")) return submitRoute(req, context);
    if (url.includes("/tx-status")) return statusRoute(req, context);
    throw new Error(`Unexpected request: ${url}`);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a protected swap deployment", () => {
  // `min_out` is the quote less 1%, rounded up.
  const MIN_OUT = "57307628";
  it.each<[string, object, string]>([
    ["the full amount", { fullAmount: true }, MIN_OUT],
    ["12.5%", { mode: "percentage", percentage: 12.5 }, "7163453"],
    ["a fixed amount below the minimum", { mode: "fixed", amountStroops: "5000000" }, "5000000"],
    ["a fixed amount above it", { mode: "fixed", amountStroops: "60000000" }, MIN_OUT],
  ])(
    "the previewed values match the transaction the wallet is given and the stored payment: Pay %s",
    async (_name, config, recipientMinimum) => {
      const fixture = await build(swapGraph(config));
      const id = await deploy(fixture);
      await openPage(id);
      const field = screen.getByTestId<HTMLInputElement>("trigger-amount");
      await waitFor(() => expect(field.disabled).toBe(false));
      fireEvent.change(field, {
        target: { value: formatStroops(SWAP_AMOUNT) },
      });
      await click(/GET QUOTE/);
      await waitFor(() => expect(state()).toBe("quoted"));
      const preview = {
        amount: shown("quote-amount"),
        estimate: shown("quote-estimate"),
        recipient: shown("quote-recipient"),
        recipientMinimum: shown("recipient-minimum"),
        minOut: screen.queryByTestId("quote-min-out")?.textContent ?? shown("recipient-minimum"),
        network: shown("network-chip"),
        contracts: Object.fromEntries(
          ["trigger", "swapper", "pay", "asset", "assetOut"].map((key) => [
            key,
            shown(`quote-contract-${key}`),
          ]),
        ),
      };
      const payingWallet = screen.getByText("Paying wallet").nextSibling?.textContent;
      const expiry = screen.getByText("Quote expires").nextSibling?.textContent;
      expect(sign).not.toHaveBeenCalled();

      mock.rpc.getTransaction.mockResolvedValue({ status: "SUCCESS", ledger: LEDGER + 5 });
      await click("APPROVE AND SIGN");
      await waitFor(() => expect(sign).toHaveBeenCalledTimes(1));

      // Decoded from the bytes the wallet was given, not from anything the page or server says.
      const tx = TransactionBuilder.fromXDR(
        sign.mock.calls[0]![0],
        Networks.TESTNET,
      ) as Transaction;
      const call = invokedCall(tx);
      const [from, asset, amount, , , assetOut, minOut] = call
        .args()
        .map((arg) => scValToNative(arg));
      // The rest is not in the call: the quote behind it, and what was fixed at deployment. The
      // server stored them with this very transaction, after checking the live contracts.
      const row = await db.walletControlIntent.findUniqueOrThrow({
        where: { txHash: tx.hash().toString("hex") },
      });
      const stored = SwapIntentSchema.parse(row.executionIntent);
      expect(preview).toEqual({
        amount: `${formatStroops(amount)} XLM`,
        minOut: `${formatStroops(minOut)} USDC`,
        network: expect.stringContaining("TESTNET"),
        contracts: {
          trigger: scValToNative(xdr.ScVal.scvAddress(call.contractAddress())),
          asset,
          assetOut,
          swapper: stored.swapper.contract,
          pay: stored.pay.contract,
        },
        recipient: stored.pay.recipient,
        recipientMinimum: `${formatStroops(recipientMinimum)} USDC`,
        estimate: `${formatStroops(stored.quote.amountOutStroops)} USDC`,
      });
      // And that stored payment is this deployment's.
      expect(stored).toMatchObject({
        swapper: { contract: fixture.contracts.swapper },
        pay: { contract: fixture.contracts.payer, recipient: RECIPIENT },
        quote: { amountOutStroops: String(ROUTER_OUTPUT) },
      });
      expect(payingWallet).toBe(from);
      expect(tx.source).toBe(from);
      expect(BigInt(amount)).toBe(BigInt(SWAP_AMOUNT));
      expect(BigInt(minOut)).toBe(BigInt(MIN_OUT));
      // The shown time is the transaction's own limit, on this device's clock.
      const limit = Number(tx.timeBounds!.maxTime) * 1000;
      expect(
        [-1, 0, 1].map((s) => `At ${new Date(limit + s * 1000).toLocaleTimeString()}`),
      ).toContain(expiry);

      await waitFor(() => expect(state()).toBe("paid"), { timeout: 5_000 });
      const [sent] = mock.rpc.sendTransaction.mock.calls[0]! as [Transaction];
      expect(sent.hash().equals(tx.hash())).toBe(true);
      expect(shown("payment-hash")).toBe(tx.hash().toString("hex"));
      expect(urls.some((url) => /\/(trigger|submit-trigger)$/.test(url))).toBe(false);
      expect(localStorage.getItem(`paiflow_contract_call_pending:${id}:testnet`)).toBeNull();
    },
    20_000,
  );
});

describe("which screen a deployment gets", () => {
  const wiringMismatch = (fixture: SwapFixture) => {
    const pipeline = structuredClone(fixture.deployment.pipelineSnapshot) as Array<{
      templateKind: string;
      nodeId: string;
    }>;
    pipeline.find((node) => node.templateKind === "PAYER")!.nodeId = "elsewhere";
    return { pipelineSnapshot: pipeline };
  };
  it("a deployment whose record doesn't match: a message, and no way to pay", async () => {
    const fixture = await build();
    await openPage(await deploy(fixture, wiringMismatch(fixture)));
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/can’t take payments/);
    expect(screen.queryByRole("button")).toBeNull();
    expect(shown("network-chip")).toContain("TESTNET");
  });
  it("another network, or a retired deployment: not found", async () => {
    const fixture = await build();
    for (const data of [
      { network: "mainnet" },
      { network: "mainnet", ...wiringMismatch(fixture) },
      { serviceState: "RETIRING", retirementRequestedAt: new Date() },
    ])
      await expect(
        openPage(await deploy(fixture, { contractAddress: otherContract(++contracts), ...data })),
      ).rejects.toThrow("not-found");
  });
  it.each<[string, () => Promise<SwapFixture>]>([
    ["an old swap deployment", () => build(swapGraph(), OLD_HASHES)],
    [
      "Receive → Pay",
      () =>
        build({
          nodes: [receive(), pay("pay", { fullAmount: true, asset: native })],
          edges: [edge("in", "pay")],
        }),
    ],
    [
      "Swap → Split",
      async () => {
        // The fixture has no splitter contract; the graph alone decides this.
        const fixture = await build();
        const { nodes, edges } = swapGraph();
        const recipients = [RECIPIENT, OWNER].map((address) => ({
          address,
          mode: "percentage",
          bps: 5_000,
        }));
        const split = { id: "pay", type: "split", config: { asset: usdc, recipients } };
        fixture.deployment.graphSnapshot = { nodes: [nodes[0]!, nodes[1]!, split], edges };
        return fixture;
      },
    ],
  ])("%s keeps today's screen", async (_name, make) => {
    await openPage(await deploy(await make()));
    expect(screen.queryByTestId("swap-payment-state")).toBeNull();
    expect(screen.getByRole("button", { name: /CONNECT WALLET & TRIGGER/ })).toBeTruthy();
    expect(shown("network-chip")).toBe("/ TRIGGER · TESTNET");
  });
});
