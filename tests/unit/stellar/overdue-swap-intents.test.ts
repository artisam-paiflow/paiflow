/** The backlog alert of the swap expiry batch (decision 17), against real PostgreSQL. */
import { randomBytes } from "node:crypto";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import type { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDatabase } from "@/tests/helpers/scratch-database";

const mock = vi.hoisted(() => ({
  client: null as unknown as PrismaClient,
  error: vi.fn(),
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
vi.mock("@/lib/log", () => ({ log: { error: mock.error } }));

import {
  BACKLOG_ALERT_INTERVAL_MS,
  checkOverdueSwapIntents,
  resetBacklogAlert,
} from "@/lib/stellar/overdue-swap-intents";

const scratch = scratchDatabase();
const NOW = 1_797_900_000;
const DAY = 24 * 60 * 60;
const payer = Keypair.random().publicKey();
let db: PrismaClient;
let ownerId: string;
let flowId: string;

/** An open swap intent this many seconds past its `maxTime`. */
async function intent(
  overdue: number,
  data: Partial<Prisma.WalletControlIntentUncheckedCreateInput> = {},
  deployment: Partial<Prisma.DeploymentUncheckedCreateInput> = {},
) {
  const contractAddress = StrKey.encodeContract(randomBytes(32));
  const { id } = await db.deployment.create({
    data: {
      ownerId,
      flowId,
      network: "testnet",
      status: "CONFIRMED",
      graphSnapshot: {},
      paramsSnapshot: {},
      pipelineSnapshot: [],
      ...deployment,
    },
  });
  await db.walletControlIntent.create({
    data: {
      deploymentId: id,
      network: "testnet",
      nodeId: "in",
      contractAddress,
      walletAddress: payer,
      action: "swap.execute",
      txHash: randomBytes(32).toString("hex"),
      maxTime: String(NOW - overdue),
      preparationLedger: 90,
      unsignedXdr: "AAAAAgAAAAA=",
      ...data,
    },
  });
  return { id, contractAddress };
}
const none = { overdue: 0, oldestOverdueSeconds: 0, alert: false };

beforeAll(async () => {
  mock.client = db = await scratch.start();
  ownerId = (await db.user.create({ data: { username: "backlog", passwordHash: "x" } })).id;
  flowId = (
    await db.flow.create({
      data: { ownerId, name: "Swap", templateKind: "SWAPPER", graph: {}, parameters: {} },
    })
  ).id;
}, 120_000);
afterAll(() => scratch.stop());
beforeEach(async () => {
  vi.clearAllMocks();
  resetBacklogAlert();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW * 1000 });
  await db.walletControlIntent.deleteMany();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("overdue swap intents", () => {
  it("none open, or none past its maxTime yet: nothing to report", async () => {
    expect(await checkOverdueSwapIntents()).toEqual(none);
    await intent(-60);
    await intent(0);
    expect(await checkOverdueSwapIntents()).toEqual(none);
    expect(mock.error).not.toHaveBeenCalled();
  });
  it("the oldest exactly a day overdue: reported, no alert", async () => {
    await intent(DAY);
    await intent(60);
    expect(await checkOverdueSwapIntents()).toEqual({
      overdue: 2,
      oldestOverdueSeconds: DAY,
      alert: false,
    });
    expect(mock.error).not.toHaveBeenCalled();
  });
  it("the oldest a second over a day overdue: an error with the count and age, and no address", async () => {
    const oldest = await intent(DAY + 1);
    await intent(60, { state: "SUBMITTING" });
    await intent(3_600);
    const result = await checkOverdueSwapIntents();
    expect(result).toEqual({ overdue: 3, oldestOverdueSeconds: DAY + 1, alert: true });
    expect(mock.error).toHaveBeenCalledExactlyOnceWith(
      { code: "SWAP_INTENT_BACKLOG", overdue: 3, oldestOverdueHours: 24 },
      expect.any(String),
    );
    const output = JSON.stringify([result, mock.error.mock.calls]);
    for (const secret of [payer, oldest.contractAddress, oldest.id, "AAAA"])
      expect(output).not.toContain(secret);
  });
  it.each(["PREPARED", "SUBMITTING"] as const)("counts a %s intent", async (state) => {
    await intent(2 * DAY, { state });
    expect(await checkOverdueSwapIntents()).toMatchObject({ overdue: 1, alert: true });
  });
  it("counts a retiring deployment's intent, which the expiry batch does not select", async () => {
    await intent(2 * DAY, {}, { serviceState: "RETIRING", retirementRequestedAt: new Date() });
    expect(await checkOverdueSwapIntents()).toMatchObject({ overdue: 1, alert: true });
  });
  it.each<[string, Partial<Prisma.WalletControlIntentUncheckedCreateInput>]>([
    ["another action", { action: "payment.execute" }],
    ["another network", { network: "mainnet" }],
    ["an expired intent", { state: "EXPIRED", completedAt: new Date() }],
    ["a paid intent", { state: "SUCCESS", ledger: 95, completedAt: new Date() }],
    ["a failed intent", { state: "FAILED", ledger: 95, completedAt: new Date() }],
  ])("ignores %s", async (_name, data) => {
    await intent(2 * DAY, data);
    expect(await checkOverdueSwapIntents()).toEqual(none);
  });
  it("logs the same backlog once an hour, and reports it every time", async () => {
    await intent(2 * DAY);
    for (const [minutes, logged] of [
      [0, 1],
      [1, 1],
      [59, 1],
      [60, 2],
      [61, 2],
    ] as const) {
      vi.setSystemTime(NOW * 1000 + minutes * 60_000);
      expect(await checkOverdueSwapIntents()).toMatchObject({ alert: true });
      expect(mock.error).toHaveBeenCalledTimes(logged);
    }
    expect(BACKLOG_ALERT_INTERVAL_MS).toBe(3_600_000);
  });
  it("a row whose maxTime is not a number does not break the check", async () => {
    await intent(2 * DAY);
    await intent(0, { maxTime: "soon" });
    await intent(0, { maxTime: "" });
    expect(await checkOverdueSwapIntents()).toMatchObject({ overdue: 1, alert: true });
  });
  it("a query that takes too long is given up, so the cron goes on", async () => {
    await intent(2 * DAY);
    await db.$transaction(async (other) => {
      await other.$executeRaw`LOCK TABLE "WalletControlIntent" IN ACCESS EXCLUSIVE MODE`;
      expect(await checkOverdueSwapIntents({ budgetMs: 100 })).toEqual({ unavailable: true });
    });
    expect(await checkOverdueSwapIntents({ budgetMs: 100 })).toMatchObject({ overdue: 1 });
  });
  it("a failing check does not throw, and logs an error once an hour, with no query or address", async () => {
    await intent(2 * DAY);
    await checkOverdueSwapIntents();
    mock.error.mockClear();
    vi.spyOn(db, "$transaction").mockRejectedValue(new Error(`relation missing ${payer}`));
    // The backlog logged just before does not hide it.
    for (let i = 0; i < 2; i++)
      expect(await checkOverdueSwapIntents()).toEqual({ unavailable: true });
    expect(mock.error).toHaveBeenCalledExactlyOnceWith(
      { code: "SWAP_INTENT_BACKLOG_CHECK_FAILED", error: "Error" },
      expect.any(String),
    );
  });
});
