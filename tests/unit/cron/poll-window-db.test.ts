import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SANDBOX_POLL_WINDOW_MS, cronPollableDeploymentWhere } from "@/lib/sandbox";
import { scratchDatabase } from "@/tests/helpers/scratch-database";

// Proves against real Postgres how Prisma reads the NOT list: a deployment
// drops out only when its owner is limited AND it is past the window (#1293).
const scratch = scratchDatabase();
let db: PrismaClient;
const NOW = new Date("2026-12-18T12:00:00.000Z");
const OLD = new Date(NOW.getTime() - SANDBOX_POLL_WINDOW_MS - 60_000);
const FRESH = new Date(NOW.getTime() - 60_000);

beforeAll(async () => {
  db = await scratch.start();
});
afterAll(async () => {
  await scratch.stop();
});

async function deployment(
  owner: { role?: "USER" | "SANDBOX"; walletSignedOnly?: boolean },
  createdAt: Date,
  label: string,
) {
  const user = await db.user.create({
    data: { username: `poll-${label}`, role: owner.role ?? "USER", ...owner },
  });
  const flow = await db.flow.create({
    data: {
      ownerId: user.id,
      name: label,
      templateKind: "PAYER",
      graph: {},
      parameters: {},
    },
  });
  const row = await db.deployment.create({
    data: {
      flowId: flow.id,
      ownerId: user.id,
      network: "testnet",
      graphSnapshot: {},
      paramsSnapshot: {},
      status: "CONFIRMED",
      createdAt,
    },
  });
  return [label, row.id] as const;
}

describe("cronPollableDeploymentWhere against Postgres", () => {
  it("stops polling only limited owners' deployments past the window", async () => {
    const rows = new Map([
      await deployment({}, OLD, "full-old"),
      await deployment({}, FRESH, "full-fresh"),
      await deployment({ role: "SANDBOX" }, OLD, "sandbox-old"),
      await deployment({ role: "SANDBOX" }, FRESH, "sandbox-fresh"),
      await deployment({ walletSignedOnly: true }, OLD, "codeless-old"),
      await deployment({ walletSignedOnly: true }, FRESH, "codeless-fresh"),
    ]);
    const polled = await db.deployment.findMany({
      where: cronPollableDeploymentWhere(NOW),
      select: { id: true },
    });
    const labels = [...rows].filter(([, id]) => polled.some((p) => p.id === id)).map(([l]) => l);
    expect(labels.sort()).toEqual(["codeless-fresh", "full-fresh", "full-old", "sandbox-fresh"]);
  });
});
