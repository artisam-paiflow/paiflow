/**
 * Recognition of a deployment read back from Postgres. Row 4 matches the salt the
 * snapshot stores, and Prisma decides how a Buffer inside a Json column is written
 * (base64, not `{ type: "Buffer" }`), so this pins the real encoding. If it changed,
 * every protected-capable deployment would quietly become legacy.
 */
import type { xdr } from "@stellar/stellar-sdk";
import type { Prisma } from "@prisma/client";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { ROUTER, deployRpc, ledgerAnswer, swapDeployment } from "@/tests/fixtures/protected-swap";
import { scratchDatabase } from "@/tests/helpers/scratch-database";

const mock = vi.hoisted(() => ({
  rpc: { _getLedgerEntries: vi.fn(), simulateTransaction: vi.fn() },
}));
vi.mock("@/lib/stellar/client", () => ({ sorobanRpc: () => mock.rpc, horizon: vi.fn() }));
vi.mock("@/lib/stellar/config", () => ({
  getFactoryAddress: async () => "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
}));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  soroswapRouterAddress: () => ROUTER,
}));
import { recogniseSwapPayment } from "@/lib/swap-payments/recognition";

const scratch = scratchDatabase();
let db: Awaited<ReturnType<typeof scratch.start>>;
beforeAll(async () => {
  db = await scratch.start();
}, 120_000);
afterAll(() => scratch.stop());

it("recognises the row the prepare route writes", async () => {
  mock.rpc._getLedgerEntries.mockResolvedValue(deployRpc.account());
  mock.rpc.simulateTransaction.mockResolvedValue(deployRpc.simulation());
  const fixture = await swapDeployment();
  const owner = await db.user.create({
    data: { email: "swap@example.test", username: "swap-owner", passwordHash: "x" },
  });
  const flow = await db.flow.create({
    data: {
      ownerId: owner.id,
      name: "Swap",
      templateKind: "SWAPPER",
      graph: fixture.deployment.graphSnapshot as Prisma.InputJsonValue,
      parameters: {},
    },
  });
  const { id } = await db.deployment.create({
    data: {
      ownerId: owner.id,
      flowId: flow.id,
      network: "testnet",
      status: "CONFIRMED",
      graphSnapshot: fixture.deployment.graphSnapshot as Prisma.InputJsonValue,
      paramsSnapshot: fixture.deployment.paramsSnapshot as Prisma.InputJsonValue,
      // As app/api/deployments/prepare/route.ts passes it: salts are still Buffers.
      pipelineSnapshot: fixture.pipeline as object,
      unsignedXdr: fixture.deployment.unsignedXdr,
    },
  });
  mock.rpc._getLedgerEntries.mockImplementation(async (...keys: xdr.LedgerKey[]) =>
    ledgerAnswer(fixture, keys),
  );
  const stored = await db.deployment.findUniqueOrThrow({ where: { id } });
  expect(stored.pipelineSnapshot).toEqual(fixture.deployment.pipelineSnapshot);
  expect(await recogniseSwapPayment(stored)).toMatchObject({ kind: "protected" });
});
