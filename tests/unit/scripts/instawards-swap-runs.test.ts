import { randomUUID } from "node:crypto";
import type { PrismaClient, SignedTxKind } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scratchDatabase } from "@/tests/helpers/scratch-database";
import { countSwapRuns } from "../../../scripts/instawards-swap-runs";

const scratch = scratchDatabase();
let client: PrismaClient;

const windowStart = new Date("2026-12-17T00:00:00Z");
const tx = (c: string) => c.repeat(32);
const SIGNER = "GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUV";

beforeAll(async () => {
  client = await scratch.start();
  const owner = await client.user.create({ data: { username: `swap-runs-${randomUUID()}` } });
  const flow = await client.flow.create({
    data: { ownerId: owner.id, name: "Swap", templateKind: "SWAPPER", graph: {}, parameters: {} },
  });
  const deployment = (createdAt: Date) =>
    client.deployment.create({
      data: {
        ownerId: owner.id,
        flowId: flow.id,
        network: "testnet",
        status: "CONFIRMED",
        graphSnapshot: {},
        paramsSnapshot: [],
        createdAt,
      },
    });
  const inWindow = await deployment(new Date("2026-12-18T00:00:00Z"));
  const beforeWindow = await deployment(new Date("2026-12-01T00:00:00Z"));

  let ledger = 100;
  const event = (deploymentId: string, txHash: string, topic: string) =>
    client.contractEvent.create({
      data: {
        deploymentId,
        eventId: `${txHash}-${ledger}`,
        kind: "PAYOUT",
        ledger: ledger++,
        txHash,
        payload: { topics: [topic], value: ["100", "10"] },
        occurredAt: new Date("2026-12-18T01:00:00Z"),
      },
    });
  const signed = (txHash: string, kind: SignedTxKind) =>
    client.signedTransaction.create({
      data: { txHash, signerAddress: SIGNER, kind, network: "testnet" },
    });

  // aa: two swap events in one API/SDK transaction, counted once.
  await event(inWindow.id, tx("aa"), "swap");
  await event(inWindow.id, tx("aa"), "swap");
  await signed(tx("aa"), "API_EXECUTE");
  // bb: the payer's deposit through the app.
  await event(inWindow.id, tx("bb"), "swap");
  await signed(tx("bb"), "TRIGGER");
  // cc: another wallet action whose downstream swapper swapped; not a payer run.
  await event(inWindow.id, tx("cc"), "swap");
  await signed(tx("cc"), "INVOKE");
  // dd: no SignedTransaction (relayer or cron).
  await event(inWindow.id, tx("dd"), "swap");
  // ee: an API/SDK transaction with no swap.
  await event(inWindow.id, tx("ee"), "transfer");
  await signed(tx("ee"), "API_EXECUTE");
  // ff: an API/SDK swap on a deployment created before the window.
  await event(beforeWindow.id, tx("ff"), "swap");
  await signed(tx("ff"), "API_EXECUTE");
});

afterAll(async () => {
  await scratch.stop();
});

describe("countSwapRuns", () => {
  it("counts one API/SDK run and one app (TRIGGER) run in the window", async () => {
    await expect(countSwapRuns(client, windowStart)).resolves.toEqual({ apiSdk: 1, app: 1 });
  });

  it("counts the pre-window deployment's swap once the window includes it", async () => {
    await expect(countSwapRuns(client, new Date("2026-11-01T00:00:00Z"))).resolves.toEqual({
      apiSdk: 2,
      app: 1,
    });
  });
});
