/** Expired swap intents close only with proof, against real PostgreSQL and a mocked RPC. */
import { randomBytes } from "node:crypto";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDatabase } from "@/tests/helpers/scratch-database";

const mock = vi.hoisted(() => ({
  client: null as unknown as PrismaClient,
  get: vi.fn(),
  latest: vi.fn(),
  ledgers: vi.fn(),
  send: vi.fn(),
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
vi.mock("@/lib/stellar/client", () => ({
  sorobanRpc: () => ({
    getTransaction: mock.get,
    getLatestLedger: mock.latest,
    getLedgers: mock.ledgers,
    sendTransaction: mock.send,
  }),
}));
vi.mock("@/lib/redis", () => ({ redis: () => null }));

import { reconcileControlIntent } from "@/lib/api/v1/control-intent";
import { requestRetirement, reconcileRetirement } from "@/lib/deployments/retirement";
import { remainingInteractiveRpcMs } from "@/lib/stellar/interactive-rpc-budget";
import { reconcileExpiredSwapIntents } from "@/lib/stellar/reconcile-expired-swap-intents";

const scratch = scratchDatabase();
const payer = Keypair.random().publicKey();
const maxTime = Math.floor(Date.now() / 1000) - 60;
let db: PrismaClient;
let ownerId: string;
let flowId: string;

/** The network's answer for a hash it does not hold. `close` is its newest ledger's time. */
const notFound = (close = maxTime + 1, oldest = 80) => ({
  status: "NOT_FOUND",
  latestLedger: 100,
  oldestLedger: oldest,
  latestLedgerCloseTime: String(close),
  oldestLedgerCloseTime: String(maxTime - 100),
});
type Options = {
  action?: string;
  state?: "PREPARED" | "SUBMITTING" | "SUCCESS" | "FAILED" | "EXPIRED";
  maxTime?: number;
  nextCheck?: Date;
  serviceState?: "ACTIVE" | "RETIRING";
  network?: string;
};
async function intent(options: Options = {}) {
  const network = options.network ?? "testnet";
  const contractAddress = StrKey.encodeContract(randomBytes(32));
  const deployment = await db.deployment.create({
    data: {
      ownerId,
      flowId,
      network,
      status: "CONFIRMED",
      graphSnapshot: {},
      paramsSnapshot: {},
      pipelineSnapshot: [{ nodeId: "in", templateKind: "DEPOSIT_TRIGGER", contractAddress }],
      serviceState: options.serviceState ?? "ACTIVE",
      ...(options.serviceState === "RETIRING" ? { retirementRequestedAt: new Date() } : {}),
    },
  });
  return db.walletControlIntent.create({
    data: {
      deploymentId: deployment.id,
      network,
      nodeId: "in",
      contractAddress,
      walletAddress: payer,
      action: options.action ?? "swap.execute",
      txHash: randomBytes(32).toString("hex"),
      maxTime: String(options.maxTime ?? maxTime),
      preparationLedger: 90,
      state: options.state ?? "PREPARED",
      finalityNextCheckAt: options.nextCheck ?? new Date(0),
      ...(["SUCCESS", "FAILED"].includes(options.state ?? "")
        ? { ledger: 95, completedAt: new Date() }
        : {}),
    },
  });
}
/** Another connection holds the deployment's lock until `release`, or for 1.5 s. */
async function holdLock(deploymentId: string) {
  let release!: () => void;
  const until = new Promise<void>((resolve) => (release = resolve));
  let locked!: () => void;
  const held = new Promise<void>((resolve) => (locked = resolve));
  const state = { released: false };
  const timer = setTimeout(release, 1_500);
  const done = db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Deployment" WHERE "id" = ${deploymentId}::uuid FOR UPDATE`;
    locked();
    await until;
    state.released = true;
  });
  await held;
  return {
    state,
    release: () => {
      clearTimeout(timer);
      release();
      return done;
    },
  };
}
const read = (id: string) => db.walletControlIntent.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  mock.client = db = await scratch.start();
  ownerId = (await db.user.create({ data: { username: "expiry", passwordHash: "x" } })).id;
  flowId = (
    await db.flow.create({
      data: { ownerId, name: "Swap", templateKind: "SWAPPER", graph: {}, parameters: {} },
    })
  ).id;
}, 120_000);
afterAll(() => scratch.stop());
beforeEach(async () => {
  vi.resetAllMocks();
  await db.serviceTransaction.deleteMany();
  await db.deploymentWork.deleteMany();
  await db.walletControlIntent.deleteMany();
  mock.get.mockResolvedValue(notFound());
  mock.latest.mockResolvedValue({ sequence: 100, closeTime: String(maxTime + 1) });
  // Read only by a retiring deployment, which proves expiry one intent at a time.
  mock.ledgers.mockResolvedValue({
    ledgers: [{ sequence: 100, ledgerCloseTime: String(maxTime + 1) }],
  });
});

describe("expiry batch for swap intents", () => {
  it.each(["PREPARED", "SUBMITTING"] as const)(
    "expires a %s intent once the ledger proves it never landed, and never sends",
    async (state) => {
      const row = await intent({ state });
      expect(await reconcileExpiredSwapIntents()).toEqual({
        checked: 1,
        closed: 1,
        failed: 0,
        truncated: false,
      });
      expect(await read(row.id)).toMatchObject({ state: "EXPIRED", ledger: null });
      expect(mock.send).not.toHaveBeenCalled();
    },
  );
  it.each<[string, () => void]>([
    [
      "the network's clock has not passed maxTime",
      () => mock.latest.mockResolvedValue({ sequence: 100, closeTime: String(maxTime) }),
    ],
    [
      "RPC history starts after the preparation",
      () => mock.get.mockResolvedValue(notFound(maxTime + 1, 91)),
    ],
    [
      "the lookup server is behind maxTime",
      () => mock.get.mockResolvedValue(notFound(maxTime - 1)),
    ],
    [
      "the lookup server is behind the ledger read before it",
      () => mock.latest.mockResolvedValue({ sequence: 101, closeTime: String(maxTime + 1) }),
    ],
    ["RPC fails", () => mock.get.mockRejectedValue(new Error("unavailable"))],
  ])("leaves the intent as it is when %s", async (_name, withhold) => {
    withhold();
    const rows = [await intent(), await intent({ state: "SUBMITTING" })];
    expect(await reconcileExpiredSwapIntents()).toMatchObject({ checked: 2, closed: 0 });
    for (const row of rows) {
      const after = await read(row.id);
      expect(after.state).toBe(row.state);
      expect(after.finalityNextCheckAt.getTime()).toBeGreaterThan(Date.now());
    }
    // Due again only later, so it does not hold up the others.
    expect(await reconcileExpiredSwapIntents()).toMatchObject({ checked: 0 });
  });
  it.each(["SUCCESS", "FAILED"] as const)(
    "records the real result of a transaction that landed: %s",
    async (status) => {
      mock.get.mockResolvedValue({ status, ledger: 95 });
      const row = await intent({ state: "SUBMITTING" });
      expect(await reconcileExpiredSwapIntents()).toMatchObject({ checked: 1, closed: 1 });
      expect(await read(row.id)).toMatchObject({ state: status, ledger: 95 });
    },
  );
  it("one bad row does not stop the batch", async () => {
    const [bad, good] = [
      await intent({ nextCheck: new Date(0) }),
      await intent({ nextCheck: new Date(1) }),
    ];
    mock.get.mockImplementation(async (hash: string) => {
      if (hash === bad.txHash) throw new Error("unavailable");
      return notFound();
    });
    expect(await reconcileExpiredSwapIntents()).toEqual({
      checked: 2,
      closed: 1,
      failed: 1,
      truncated: false,
    });
    expect((await read(bad.id)).state).toBe("PREPARED");
    expect((await read(good.id)).state).toBe("EXPIRED");
  });
  describe("another connection holds a deployment's lock", () => {
    it("before the check: that row fails and is retried, and the batch does not wait for it", async () => {
      const [held, free] = [await intent(), await intent({ nextCheck: new Date(1) })];
      const lock = await holdLock(held.deploymentId);
      const result = await reconcileExpiredSwapIntents({ concurrency: 1 });
      expect(lock.state.released).toBe(false);
      await lock.release();
      expect(result).toEqual({ checked: 1, closed: 1, failed: 1, truncated: false });
      // The limit ends with the batch's own transactions: no pooled connection keeps it.
      const limits = await Promise.all(
        Array.from(
          { length: 10 },
          () => db.$queryRaw<Array<{ lock_timeout: string }>>`SHOW lock_timeout`,
        ),
      );
      expect(new Set(limits.map(([limit]) => limit!.lock_timeout))).toEqual(new Set(["0"]));
      expect((await read(free.id)).state).toBe("EXPIRED");
      const after = await read(held.id);
      expect(after.state).toBe("PREPARED");
      // Behind the others, as after a failed lookup.
      expect(after.finalityNextCheckAt.getTime()).toBeGreaterThan(Date.now());
      await db.walletControlIntent.update({
        where: { id: held.id },
        data: { finalityNextCheckAt: new Date(0) },
      });
      expect(await reconcileExpiredSwapIntents()).toMatchObject({ closed: 1, failed: 0 });
      expect((await read(held.id)).state).toBe("EXPIRED");
    });
    it("after the lookup: no expiry is recorded without the lock", async () => {
      const row = await intent({ state: "SUBMITTING" });
      let lock!: Awaited<ReturnType<typeof holdLock>>;
      mock.get.mockImplementation(async () => {
        lock = await holdLock(row.deploymentId);
        return notFound();
      });
      const result = await reconcileExpiredSwapIntents();
      expect(lock.state.released).toBe(false);
      expect((await read(row.id)).state).toBe("SUBMITTING");
      await lock.release();
      expect(result).toMatchObject({ checked: 1, closed: 0, failed: 1 });
    });
    it("just after an expiry is recorded: nothing about it is left unfinished", async () => {
      const row = await intent({ state: "SUBMITTING" });
      await db.deploymentWork.create({
        data: {
          deploymentId: row.deploymentId,
          kind: "wallet-control:swap.execute",
          state: "DONE",
          transactions: { create: { txHash: row.txHash, transport: "rpc" } },
        },
      });
      let next!: Promise<Awaited<ReturnType<typeof holdLock>>>;
      mock.get.mockImplementation(async () => {
        const first = await holdLock(row.deploymentId);
        // The batch waits for the first holder, and the next one waits behind the batch.
        setTimeout(() => (next = holdLock(row.deploymentId)), 100);
        setTimeout(() => void first.release(), 200);
        return notFound();
      });
      const result = await reconcileExpiredSwapIntents();
      const lock = await next;
      expect(lock.state.released).toBe(false);
      await lock.release();
      expect(result).toMatchObject({ checked: 1, closed: 1, failed: 0 });
      expect((await read(row.id)).state).toBe("EXPIRED");
      expect(
        await db.serviceTransaction.findFirstOrThrow({ where: { txHash: row.txHash } }),
      ).toMatchObject({ state: "REJECTED" });
    });
    it("every other caller still waits for it", async () => {
      const row = await intent();
      const lock = await holdLock(row.deploymentId);
      const waiting = reconcileControlIntent(row.id, row.deploymentId, "swap.execute", {
        sequence: 100,
        closeTime: BigInt(maxTime + 1),
      }).then((result) => [result.state, lock.state.released]);
      // Longer than the batch would wait.
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect((await read(row.id)).state).toBe("PREPARED");
      await lock.release();
      expect(await waiting).toEqual(["EXPIRED", true]);
    });
  });
  it("reads the ledger once, before every lookup, then makes one call a row", async () => {
    for (let i = 0; i < 5; i++) await intent();
    expect(await reconcileExpiredSwapIntents()).toMatchObject({ checked: 5, closed: 5 });
    expect(mock.latest).toHaveBeenCalledOnce();
    expect(mock.ledgers).not.toHaveBeenCalled();
    expect(mock.get).toHaveBeenCalledTimes(5);
    for (const order of mock.get.mock.invocationCallOrder)
      expect(order).toBeGreaterThan(mock.latest.mock.invocationCallOrder[0]!);
  });
  it("a row the network's clock has not passed waits, without a lookup, while others close", async () => {
    const waiting = await intent({ maxTime: maxTime + 1 });
    const due = await intent();
    expect(await reconcileExpiredSwapIntents()).toEqual({
      checked: 2,
      closed: 1,
      failed: 0,
      truncated: false,
    });
    expect((await read(waiting.id)).state).toBe("PREPARED");
    expect((await read(due.id)).state).toBe("EXPIRED");
    expect(mock.get).toHaveBeenCalledExactlyOnceWith(due.txHash);
  });
  it.each<[string, () => void]>([
    ["fails", () => mock.latest.mockRejectedValue(new Error("unavailable"))],
    ["has no close time", () => mock.latest.mockResolvedValue({ sequence: 100 })],
  ])("changes nothing, and does not throw, when the ledger read %s", async (_name, withhold) => {
    withhold();
    const row = await intent();
    expect(await reconcileExpiredSwapIntents()).toEqual({
      checked: 0,
      closed: 0,
      failed: 1,
      truncated: true,
    });
    expect(await read(row.id)).toEqual(row);
    expect(mock.get).not.toHaveBeenCalled();
  });
  it("the ledger read gets no more time than the batch has", async () => {
    await intent();
    let left = 0;
    mock.latest.mockImplementation(async () => {
      left = remainingInteractiveRpcMs();
      return { sequence: 100, closeTime: String(maxTime + 1) };
    });
    await reconcileExpiredSwapIntents({ budgetMs: 1_500 });
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThanOrEqual(1_500);
  });
  it("never replaces a result recorded while the lookup was running", async () => {
    const row = await intent({ state: "SUBMITTING" });
    mock.get.mockImplementation(async () => {
      await db.walletControlIntent.update({
        where: { id: row.id },
        data: { state: "SUCCESS", ledger: 95, completedAt: new Date() },
      });
      return notFound();
    });
    await reconcileExpiredSwapIntents();
    expect(await read(row.id)).toMatchObject({ state: "SUCCESS", ledger: 95 });
  });
  it.each<[string, Options]>([
    ["another action", { action: "payment.execute" }],
    ["an unexpired intent", { maxTime: Math.floor(Date.now() / 1000) + 600 }],
    ["a finished intent", { state: "SUCCESS" }],
    ["an intent checked a moment ago", { nextCheck: new Date(Date.now() + 60_000) }],
    ["a retiring deployment, which reconciles its own", { serviceState: "RETIRING" }],
    ["another network", { network: "mainnet" }],
  ])("does not select %s", async (_name, options) => {
    const row = await intent(options);
    expect(await reconcileExpiredSwapIntents()).toEqual({
      checked: 0,
      closed: 0,
      failed: 0,
      truncated: false,
    });
    expect(await read(row.id)).toEqual(row);
    expect(mock.get).not.toHaveBeenCalled();
    expect(mock.latest).not.toHaveBeenCalled();
  });
  it("takes the longest-waiting rows first, up to the batch and time limits", async () => {
    const newer = await intent({ nextCheck: new Date(2_000) });
    const older = await intent({ nextCheck: new Date(1_000) });
    expect(await reconcileExpiredSwapIntents({ batch: 1 })).toMatchObject({ checked: 1 });
    expect((await read(older.id)).state).toBe("EXPIRED");
    expect(await reconcileExpiredSwapIntents({ budgetMs: 0 })).toEqual({
      checked: 0,
      closed: 0,
      failed: 0,
      truncated: true,
    });
    expect((await read(newer.id)).state).toBe("PREPARED");
  });
  it("a retiring deployment's row does not use up the batch", async () => {
    await intent({ serviceState: "RETIRING", nextCheck: new Date(0) });
    const active = await intent({ nextCheck: new Date(1) });
    expect(await reconcileExpiredSwapIntents({ batch: 1 })).toMatchObject({ closed: 1 });
    expect((await read(active.id)).state).toBe("EXPIRED");
  });
  it("two overlapping runs check a row once", async () => {
    await intent();
    // Hold both runs after their SELECT, so both have the row before either claims it.
    const query = db.$queryRaw.bind(db);
    let waiting = 0;
    let release!: () => void;
    const both = new Promise<void>((resolve) => (release = resolve));
    const spy = vi.spyOn(db, "$queryRaw").mockImplementation((async (
      sql: TemplateStringsArray,
      ...values: unknown[]
    ) => {
      const rows = await query(sql, ...values);
      if (sql[0]?.includes('SELECT i."id", i."deploymentId", i."finalityNextCheckAt"')) {
        expect(rows).toHaveLength(1);
        if (++waiting === 2) release();
        await both;
      }
      return rows;
    }) as typeof db.$queryRaw);
    try {
      const runs = await Promise.all([
        reconcileExpiredSwapIntents(),
        reconcileExpiredSwapIntents(),
      ]);
      expect(waiting).toBe(2);
      expect(runs.reduce((sum, run) => sum + run.checked, 0)).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
  it("checks several rows at once, up to the concurrency limit, each with its own RPC limit", async () => {
    for (let i = 0; i < 5; i++) await intent();
    let running = 0;
    let most = 0;
    const left: number[] = [];
    mock.get.mockImplementation(async () => {
      left.push(remainingInteractiveRpcMs());
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 50));
      running--;
      return notFound();
    });
    expect(await reconcileExpiredSwapIntents({ concurrency: 2 })).toMatchObject({ closed: 5 });
    expect(most).toBe(2);
    expect(left).toHaveLength(5);
    for (const ms of left) {
      expect(ms).toBeGreaterThan(0);
      expect(ms).toBeLessThanOrEqual(3_000);
    }
  });
  it("a retiring deployment closes its own swap intent, and keeps it", async () => {
    const row = await intent();
    await requestRetirement(row.deploymentId, ownerId);
    await reconcileRetirement(row.deploymentId);
    expect((await read(row.id)).state).toBe("EXPIRED");
    expect(
      (await db.deployment.findUniqueOrThrow({ where: { id: row.deploymentId } })).serviceState,
    ).toBe("RETIRED");
  });
});
