/**
 * No submission route that existed before #1333 can send a protected swap payment. The envelope
 * here is a real one: prepared by Paiflow, signed by its payer, and with its intent still open,
 * so only each route's own allowlist or binding stops it. These are regressions of existing
 * checks. The legacy branch of `execute/submit` is covered in `api-path.test.ts`.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  Account,
  Address,
  Contract,
  Keypair,
  Networks,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
} from "@stellar/stellar-sdk";
import type { Prisma, PrismaClient, WalletControlIntent } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEDGER,
  OWNER,
  ROUTER,
  SWAP_AMOUNT,
  answerSwapRpc,
  deployRpc,
  swapDeployment,
  swapGraph,
  type SwapFixture,
} from "@/tests/fixtures/protected-swap";
import { ctx, request } from "@/tests/unit/api/v1/execute-fixtures";
import { scratchDatabase } from "@/tests/helpers/scratch-database";

const mock = vi.hoisted(() => ({
  client: null as unknown as PrismaClient,
  session: vi.fn(),
  rpc: {
    _getLedgerEntries: vi.fn(),
    simulateTransaction: vi.fn(),
    sendTransaction: vi.fn(),
    getTransaction: vi.fn(),
  },
}));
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
vi.mock("@/lib/auth", () => ({ requireSession: mock.session, getSessionUser: mock.session }));
vi.mock("@/lib/stellar/client", () => ({ sorobanRpc: () => mock.rpc, horizon: vi.fn() }));
vi.mock("@/lib/stellar/config", () => ({
  getFactoryAddress: async () => "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
}));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  soroswapRouterAddress: () => ROUTER,
  stellarRelayerAddress: () => OWNER,
}));

import { POST as appSubmitTrigger } from "@/app/api/deployments/[id]/submit-trigger/route";
import { POST as appSubmitInvoke } from "@/app/api/deployments/[id]/submit-invoke/route";
import { POST as appHosted } from "@/app/api/deployments/[id]/hosted-execution/submit/route";
import { POST as appConfiguration } from "@/app/api/deployments/[id]/configuration/submit/route";
import { POST as appAllowance } from "@/app/api/deployments/[id]/subscription-allowance/submit/route";
import { POST as appDeploy } from "@/app/api/deployments/[id]/submit/route";
import { POST as v1Execute } from "@/app/api/v1/deployments/[id]/execute/submit/route";
import { POST as v1Configuration } from "@/app/api/v1/deployments/[id]/configuration/submit/route";
import { POST as v1Funding } from "@/app/api/v1/deployments/[id]/funding/submit/route";
import { POST as v1Pause } from "@/app/api/v1/deployments/[id]/schedule/pause/submit/route";
import { POST as v1Resume } from "@/app/api/v1/deployments/[id]/schedule/resume/submit/route";
import { POST as v1Retrieve } from "@/app/api/v1/deployments/[id]/schedule/retrieve/submit/route";
import { POST as v1Cancel } from "@/app/api/v1/deployments/[id]/subscription/cancel/submit/route";
import { POST as v1Reactivate } from "@/app/api/v1/deployments/[id]/subscription/reactivate/submit/route";
import { hashApiToken } from "@/lib/auth/api-token";
import { WalletControlActionSchema } from "@/lib/api/v1/control-intent";
import { submitControlIntent } from "@/lib/api/v1/control-submission";
import { submitOwnedDeployment } from "@/lib/deployments/submit";
import { createAllowanceIntent } from "@/lib/subscription/intent";
import { recogniseSwapSnapshots } from "@/lib/swap-payments/recognition";
import { prepareSwapPayment } from "@/lib/swap-payments/service";

const scratch = scratchDatabase();
const PAYER = Keypair.random();
const NOW = 1_797_900_022;
let db: PrismaClient;
let fixture: SwapFixture;
let ownerId: string;
let flowId: string;
let id: string;
let token: string;
let intent: WalletControlIntent;
let signedXdr: string;

beforeAll(async () => {
  mock.client = db = await scratch.start();
  ownerId = (await db.user.create({ data: { username: "swap-routes", passwordHash: "x" } })).id;
  flowId = (
    await db.flow.create({
      data: { ownerId, name: "Swap", templateKind: "SWAPPER", graph: {}, parameters: {} },
    })
  ).id;
  mock.rpc._getLedgerEntries.mockResolvedValue(deployRpc.account());
  mock.rpc.simulateTransaction.mockResolvedValue(deployRpc.simulation());
  fixture = await swapDeployment();
}, 120_000);
afterAll(() => scratch.stop());
beforeEach(async () => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW * 1000 });
  mock.session.mockResolvedValue({ id: ownerId, role: "USER" });
  answerSwapRpc(mock.rpc, fixture);
  // Unique, so the previous test's deployment gives it up.
  await db.deployment.updateMany({ data: { contractAddress: null } });
  const deployment = await db.deployment.create({
    data: {
      ownerId,
      flowId,
      network: "testnet",
      status: "CONFIRMED",
      ...({ ...fixture.deployment, id: undefined } as object),
      contractAddress: fixture.contracts.trigger,
    } as Prisma.DeploymentUncheckedCreateInput,
  });
  id = deployment.id;
  token = `pfk_${createHash("sha256").update(id).digest("hex")}`;
  await db.deploymentApiToken.create({
    data: {
      deploymentId: id,
      createdById: ownerId,
      tokenHash: hashApiToken(token),
      tokenPrefix: token.slice(0, 12),
    },
  });
  const recognition = recogniseSwapSnapshots(deployment);
  if (recognition.kind !== "candidate") throw new Error("Not a candidate");
  const {
    prepared: { xdr },
  } = await prepareSwapPayment({
    deployment,
    recognition,
    payer: PAYER.publicKey(),
    amountStroops: SWAP_AMOUNT,
    caller: { path: "app", ip: "127.0.0.1" },
  });
  const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
  tx.sign(PAYER);
  signedXdr = tx.toXDR();
  intent = await db.walletControlIntent.findFirstOrThrow({ where: { deploymentId: id } });
  for (const fn of Object.values(mock.rpc)) fn.mockClear();
});
afterEach(() => vi.useRealTimers());

type Handler = (
  req: ReturnType<typeof request>,
  context: { params: Promise<{ id: string }> },
) => Promise<Response>;
async function expectRefused(response: Response, status: number, message: RegExp) {
  const { error } = await response.json();
  expect(error?.message).toMatch(message);
  expect(response.status).toBe(status);
  await expectNothingSent();
}
async function expectNothingSent() {
  expect(mock.rpc.sendTransaction).not.toHaveBeenCalled();
  expect(await db.signedTransaction.count({ where: { txHash: intent.txHash } })).toBe(0);
  expect(await db.walletControlIntent.findUniqueOrThrow({ where: { id: intent.id } })).toEqual(
    intent,
  );
}
const post = (handler: unknown, body: object, query = "") =>
  (handler as Handler)(request(`/api/deployments/${id}/submit${query}`, { token, body }), ctx(id));

describe("a signed execute_swap_v1 payment on the existing submission routes", () => {
  it.each<[string, unknown, number, RegExp]>([
    ["submit-trigger", appSubmitTrigger, 422, /does not match this deployment's funding operation/],
    ["submit-invoke", appSubmitInvoke, 422, /Unsupported deployment control operation/],
    ["deploy submit", appDeploy, 409, /already confirmed with a different transaction/],
  ])("%s refuses it", async (_name, handler, status, message) => {
    await expectRefused(await post(handler, { signedXdr }), status, message);
  });

  it.each<[string, unknown, object?]>([
    ["app configuration/submit", appConfiguration],
    ["v1 configuration/submit", v1Configuration],
    ["v1 funding/submit (schedule)", v1Funding, { action: "schedule.fund" }],
    ["v1 funding/submit (webhook)", v1Funding, { action: "webhook.fund" }],
    ["v1 schedule/pause/submit", v1Pause],
    ["v1 schedule/resume/submit", v1Resume],
    ["v1 schedule/retrieve/submit", v1Retrieve],
    ["v1 subscription/cancel/submit", v1Cancel],
    ["v1 subscription/reactivate/submit", v1Reactivate],
  ])("%s does not find the swap's intent", async (_name, handler, extra = {}) => {
    await expectRefused(
      await post(handler, { signedXdr, intent: intent.id, ...extra }),
      404,
      /not found/i,
    );
  });

  it.each(WalletControlActionSchema.options.filter((action) => action !== "swap.execute"))(
    "even an intent of action %s with this exact hash cannot send it",
    async (action) => {
      intent = await db.walletControlIntent.update({
        where: { id: intent.id },
        data: { action },
      });
      const assertEligible = vi.fn();
      await expect(
        submitControlIntent({
          deployment: await db.deployment.findUniqueOrThrow({ where: { id } }),
          tokenId: randomUUID(),
          action,
          intent: intent.id,
          signedXdr,
          ip: "127.0.0.1",
          assertEligible,
        }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      expect(assertEligible).not.toHaveBeenCalled();
      await expectNothingSent();
    },
  );

  it("v1 execute/submit, policy-v1 branch, does not find it", async () => {
    await db.deployment.update({
      where: { id },
      data: {
        graphSnapshot: { ...swapGraph(), fieldPolicies: { version: 1, nodes: [] } } as never,
      },
    });
    for (const body of [{ signedXdr }, { signedXdr, intent: intent.id }])
      await expectRefused(await post(v1Execute, body), 422, /does not match an execution/);
  });
  it("v1 execute/submit, version-2 branch, does not find it", async () => {
    for (const body of [{ signedXdr }, { signedXdr, intent: intent.id }])
      await expectRefused(await post(v1Execute, body, "?version=2"), 422, /does not match/);
  });
  it("hosted-execution/submit has no payment form for this deployment", async () => {
    await expectRefused(
      await post(appHosted, { signedXdr, intent: intent.id, recoveryKey: "a".repeat(64) }),
      404,
      /unavailable/,
    );
  });
  it("subscription-allowance/submit accepts only the approval it prepared", async () => {
    const approval = new TransactionBuilder(new Account(PAYER.publicKey(), "41"), {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        new Contract(fixture.contracts.payer).call(
          "approve",
          new Address(PAYER.publicKey()).toScVal(),
          new Address(fixture.contracts.trigger).toScVal(),
          nativeToScVal(1n, { type: "i128" }),
          nativeToScVal(LEDGER + 100, { type: "u32" }),
        ),
      )
      .setTimeout(180)
      .build();
    const allowance = createAllowanceIntent(
      approval.toXDR(),
      {
        preparationLedger: LEDGER,
        deploymentId: id,
        network: "testnet",
        subscriber: PAYER.publicKey(),
        tokenContractAddress: fixture.contracts.payer,
        contractAddress: fixture.contracts.trigger,
      },
      "1",
    );
    await expectRefused(
      await post(appAllowance, { signedXdr, intent: allowance.intent }),
      422,
      /does not match the prepared allowance approval/,
    );
  });
  it("deploy submit refuses it for a deployment waiting for its own signature", async () => {
    await db.deployment.update({ where: { id }, data: { status: "PENDING_SIGNATURE" } });
    await expectRefused(
      await post(appDeploy, { signedXdr }),
      422,
      /does not match the prepared deployment transaction/,
    );
  });
  it("template-instance submit refuses it, in the service both routes share", async () => {
    const template = await db.flowTemplate.create({
      data: { ownerId, name: "Swap", draft: {} },
    });
    const version = await db.flowTemplateVersion.create({
      data: {
        templateId: template.id,
        version: 1,
        definition: {},
        network: "testnet",
        artifacts: {},
        contentHash: "ab".repeat(32),
      },
    });
    const row = await db.deployment.findUniqueOrThrow({ where: { id } });
    const prepared = TransactionBuilder.fromXDR(row.unsignedXdr!, Networks.TESTNET);
    await db.deployment.update({
      where: { id },
      data: {
        status: "PENDING_SIGNATURE",
        templateVersionId: version.id,
        instanceSnapshot: {},
        instanceRequestDigest: "ab".repeat(32),
        idempotencyKey: "instance",
        sourceAccount: (prepared as Transaction).source,
        preparedTxHash: prepared.hash().toString("hex"),
      },
    });
    await expect(
      submitOwnedDeployment(request("/submit", { body: { signedXdr } }), id, {
        id: ownerId,
        role: "USER",
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/exact prepared instance transaction/),
    });
    await expectNothingSent();
  });
});
