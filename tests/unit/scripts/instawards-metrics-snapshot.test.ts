import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { type MetricCounts, snapshotMetrics } from "../../../scripts/instawards-metrics-snapshot";
import { SPRINTS } from "../../../scripts/instawards-sprint";

const root = path.resolve(__dirname, "../../..");

/** The counts behind the committed docs/instawards/evidence/metrics-live-2026-09-30.json. */
const sprint1Counts: MetricCounts = {
  since: "2026-09-07",
  deployments: 86,
  distinctFlows: 50,
  events: 177,
  swapperFlows: 23,
  swapTransactions: 33,
  walletsDeploying: 28,
  walletsConnected: 28,
  sandboxSessions: 44,
  usersTotal: 62,
  deploymentsAllTime: 86,
  eventsAllTime: 177,
  wasmUploaded: 1,
};

describe("Sprint 1 metrics", () => {
  it("are byte for byte the committed snapshot's metrics", () => {
    const committed = readFileSync(
      path.join(root, "docs/instawards/evidence/metrics-live-2026-09-30.json"),
      "utf8",
    );
    const metrics = snapshotMetrics(SPRINTS[1], sprint1Counts);
    const expected = JSON.stringify(
      (JSON.parse(committed) as { metrics: unknown }).metrics,
      null,
      2,
    );
    expect(JSON.stringify(metrics, null, 2)).toBe(expected);
  });
});

describe("Sprint 2 metrics", () => {
  const counts: MetricCounts = {
    ...sprint1Counts,
    since: "2026-12-17",
    swapRuns: { apiSdk: 5, app: 1 },
  };
  const metrics = snapshotMetrics(SPRINTS[2], counts);
  const text = JSON.stringify(metrics);

  it("use the Sprint 2 SOW targets", () => {
    expect(metrics.swapRunsThroughApiSdk).toMatchObject({ value: 5, target: "≥ 5", met: true });
    expect(metrics.swapRunsThroughApp).toMatchObject({ value: 1, target: "≥ 2", met: false });
    expect(metrics.newTriggerAndSwapperVersionsDeployed).toMatchObject({
      value: false,
      target: "Yes (contract IDs and wasm hashes)",
      met: false,
    });
    expect(metrics.newTriggerAndSwapperVersionsDeployed!.definition).toMatch(
      /to be recorded after the D1 upload/,
    );
    expect(metrics.endToEndDemoWithRejectedCase).toMatchObject({
      target: "1 recording",
      met: false,
    });
  });

  it("carry none of Sprint 1's targets, fields, identities or section references", () => {
    for (const key of ["contractWasmUploaded", "publicTestnetUrlLive", "demoVideoPublished"]) {
      expect(metrics).not.toHaveProperty(key);
    }
    for (const [key, m] of Object.entries(metrics)) {
      if (
        !key.startsWith("swapRuns") &&
        !["newTriggerAndSwapperVersionsDeployed", "endToEndDemoWithRejectedCase"].includes(key)
      ) {
        expect(m).not.toHaveProperty("target");
      }
    }
    expect(text).not.toContain(SPRINTS[1].contracts.swapperWasm!);
    expect(text).not.toContain(SPRINTS[1].contracts.factory!);
    expect(text).not.toContain("not §6.3");
    expect(text).not.toContain("d1/14-swapper-flows.json");
    expect(text).not.toContain("D1 screen recording");
    expect(text).not.toContain("2026-09-07");
  });

  it("name the recorded D1 hashes once they exist", () => {
    const recorded = snapshotMetrics(
      {
        ...SPRINTS[2],
        contracts: { factory: null, swapperWasm: "a".repeat(64), triggerWasm: "b".repeat(64) },
      },
      counts,
    );
    expect(recorded.newTriggerAndSwapperVersionsDeployed).toMatchObject({ value: true, met: true });
    expect(recorded.newTriggerAndSwapperVersionsDeployed!.definition).toContain("a".repeat(64));
    expect(recorded.newTriggerAndSwapperVersionsDeployed!.definition).toContain("b".repeat(64));
  });

  it("refuse to build without the swap runs by path", () => {
    expect(() => snapshotMetrics(SPRINTS[2], sprint1Counts)).toThrow(/by path/);
  });
});
