/**
 * After a swap, a split must use percentages (Sprint 2 D1, #1280). New swaps are
 * paid only through the payer-signed protected path, which guarantees each
 * payment's approved minimum; a fixed-amount splitter pays only once its total
 * is reached, so it has no per-payment minimum to guarantee.
 */
import { describe, expect, it } from "vitest";
import { validateFlow } from "@/lib/flows/validate";

const A = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const B = "GC5Q654OUY2FMR6TVBCTQYNGZLGX4ZCGUJ5XDE2UMBSLYYHTNIN3L6O6";
const XLM = { kind: "native" } as const;
const USDC = { kind: "known", symbol: "USDC" } as const;

const trigger = { id: "t", type: "on_receive", config: { asset: XLM } };
const swap = (id = "s", assetIn = XLM, assetOut = USDC) => ({
  id,
  type: "swap",
  config: { assetIn, assetOut, slippageBps: 100, deadlineSecs: 300 },
});
const percentageSplit = (id = "x", asset: object = USDC) => ({
  id,
  type: "split",
  config: {
    asset,
    recipients: [
      { mode: "percentage", address: A, bps: 6_000 },
      { mode: "percentage", address: B, bps: 4_000 },
    ],
  },
});
const fixedSplit = (id = "x", asset: object = USDC) => ({
  id,
  type: "split",
  config: {
    asset,
    recipients: [
      { mode: "fixed", address: A, amountStroops: "30000000" },
      { mode: "fixed", address: B, amountStroops: "20000000" },
    ],
  },
});
const mixedSplit = {
  id: "x",
  type: "split",
  config: {
    asset: USDC,
    recipients: [
      { mode: "percentage", address: A, bps: 10_000 },
      { mode: "fixed", address: B, amountStroops: "20000000" },
    ],
  },
};
const pay = (config: Record<string, unknown>, id = "p", asset: object = USDC) => ({
  id,
  type: "pay",
  config: { recipient: A, asset, mode: "fixed", amountStroops: "1000000", ...config },
});
const edge = (source: string, target: string) => ({ id: `${source}-${target}`, source, target });
const chain = (...ids: string[]) => ids.slice(1).map((id, i) => edge(ids[i]!, id));

function run(nodes: object[], edges: object[]) {
  return validateFlow({ nodes, edges } as never);
}
const fixedSplitErrors = (v: ReturnType<typeof validateFlow>) =>
  v.ok ? [] : v.errors.filter((e) => e.code === "SWAP_FIXED_SPLIT");
const ok = (v: ReturnType<typeof validateFlow>) => {
  expect(v.ok, v.ok ? "" : JSON.stringify(v.errors)).toBe(true);
};

describe("a split after a swap must use percentages", () => {
  it("refuses Swap → fixed-amount Split, naming the split", () => {
    const v = run([trigger, swap(), fixedSplit()], chain("t", "s", "x"));
    expect(v.ok).toBe(false);
    expect(fixedSplitErrors(v)).toEqual([
      {
        path: "nodes.x.config.recipients",
        message: "A split after a swap must use percentage recipients",
        friendlyMessage: expect.stringMatching(/^After a swap, a split must use percentages\./),
        code: "SWAP_FIXED_SPLIT",
        nodeId: "x",
        field: "recipients",
      },
    ]);
  });

  it("refuses a fixed-amount Split reached through intermediate steps", () => {
    // Swap → Pay 50% (which forwards the rest) → fixed Split.
    const viaPay = run(
      [trigger, swap(), pay({ mode: "percentage", percentage: 50 }), fixedSplit()],
      chain("t", "s", "p", "x"),
    );
    expect(fixedSplitErrors(viaPay).map((e) => e.nodeId)).toEqual(["x"]);
    // Swap → percentage Split → fixed Split.
    const viaSplit = run(
      [trigger, swap(), percentageSplit("y"), fixedSplit()],
      chain("t", "s", "y", "x"),
    );
    expect(fixedSplitErrors(viaSplit).map((e) => e.nodeId)).toEqual(["x"]);
  });

  it("refuses a mixed-mode Split after a swap as well", () => {
    const v = run([trigger, swap(), mixedSplit], chain("t", "s", "x"));
    expect(fixedSplitErrors(v).map((e) => e.nodeId)).toEqual(["x"]);
  });

  it("accepts Swap → percentage Split", () => {
    ok(run([trigger, swap(), percentageSplit()], chain("t", "s", "x")));
  });

  it("accepts Swap → Pay in every mode", () => {
    for (const config of [
      { fullAmount: true },
      { mode: "fixed", amountStroops: "1000000" },
      { mode: "percentage", percentage: 25 },
    ])
      ok(run([trigger, swap(), pay(config)], chain("t", "s", "p")));
  });

  it("leaves a fixed-amount Split without a swap upstream alone", () => {
    // No swap anywhere.
    expect(fixedSplitErrors(run([trigger, fixedSplit("x", XLM)], chain("t", "x")))).toEqual([]);
    // A fixed Split before the swap, not after it.
    const before = run(
      [trigger, fixedSplit("x", XLM), swap(), pay({ fullAmount: true })],
      chain("t", "x", "s", "p"),
    );
    expect(fixedSplitErrors(before)).toEqual([]);
  });

  it("follows the swap through a condition branch", () => {
    const condition = {
      id: "c",
      type: "condition",
      config: { kind: "amount_gt", amountStroops: "50" },
    };
    const v = run(
      [trigger, swap(), condition, fixedSplit(), pay({ fullAmount: true })],
      [
        ...chain("t", "s", "c"),
        { id: "c-x", source: "c", target: "x", sourceHandle: "true" },
        { id: "c-p", source: "c", target: "p", sourceHandle: "false" },
      ],
    );
    expect(fixedSplitErrors(v).map((e) => e.nodeId)).toEqual(["x"]);
  });

  it("terminates on a loop that never reaches the swap, with no false refusal", () => {
    // A swap exists, but the fixed split sits in its own x <-> y loop.
    const v = run(
      [trigger, swap(), pay({ fullAmount: true }), fixedSplit("x", XLM), percentageSplit("y", XLM)],
      [...chain("t", "s", "p"), edge("x", "y"), edge("y", "x")],
    );
    expect(v.ok).toBe(false); // the loop itself is refused
    expect(fixedSplitErrors(v)).toEqual([]);
  });

  it("terminates on a loop through the swap and still refuses the split", () => {
    const loop = run([trigger, swap(), fixedSplit()], [...chain("t", "s", "x"), edge("x", "s")]);
    expect(loop.ok).toBe(false);
    expect(fixedSplitErrors(loop).map((e) => e.nodeId)).toEqual(["x"]);
  });
});
