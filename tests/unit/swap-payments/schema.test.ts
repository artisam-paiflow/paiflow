import { describe, expect, it } from "vitest";
import {
  SwapIntentSchema,
  SwapPrepareRequestSchema,
  SwapSubmitRequestSchema,
  type SwapIntent,
} from "@/lib/swap-payments/schema";

const G = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const C = "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD";
const I128_MAX = (2n ** 127n - 1n).toString();
const intent: SwapIntent = {
  version: 1,
  flowType: "receive_swap_pay",
  networkPassphraseHash: "cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472",
  deploymentId: "3f0c9d3e-6f0b-4c58-9f0e-0f3a7b1c2d4e",
  payer: G,
  trigger: { nodeId: "trigger 1", contract: C },
  swapper: { nodeId: "swap", contract: C },
  pay: { nodeId: "pay", contract: C, recipient: G, amountStroops: "0", percentageBps: 10_000 },
  asset: C,
  assetOut: C,
  amountStroops: "100000000",
  quote: {
    amountOutStroops: "12345678",
    quoteLedger: 1_234_567,
    requestedAt: "1766400000",
    router: C,
  },
  floor: { slippageBps: 100, amountStroops: "12222222" },
  minOutStroops: "12222222",
  expiresAtLedger: 1_234_579,
  maxTime: "1766400050",
  nonce: "0f".repeat(32),
  stateLedger: 1_234_566,
  codeHashes: { trigger: "aa".repeat(32), swapper: "bb".repeat(32), payer: "cc".repeat(32) },
};
/** The intent with one value replaced, or removed when `value` is undefined. */
function altered(path: string, value: unknown): unknown {
  const copy = structuredClone(intent) as unknown as Record<string, unknown>;
  const keys = path.split(".");
  const last = keys.pop()!;
  const parent = keys.reduce((node, key) => node[key] as Record<string, unknown>, copy);
  if (value === undefined) delete parent[last];
  else parent[last] = value;
  return copy;
}
const accepts = (path: string, value: unknown) =>
  SwapIntentSchema.safeParse(altered(path, value)).success;

describe("SwapIntentSchema", () => {
  it("accepts a realistic intent and returns it unchanged, also after JSON storage", () => {
    expect(SwapIntentSchema.parse(intent)).toEqual(intent);
    expect(SwapIntentSchema.parse(JSON.parse(JSON.stringify(intent)))).toEqual(intent);
  });
  it("accepts every Pay setting and the edges of each range", () => {
    const fixed = { ...intent.pay, amountStroops: I128_MAX, percentageBps: 0 };
    expect(accepts("pay", fixed)).toBe(true);
    expect(accepts("pay.percentageBps", 1)).toBe(true);
    expect(accepts("amountStroops", "1")).toBe(true);
    expect(accepts("amountStroops", I128_MAX)).toBe(true);
    expect(accepts("floor.slippageBps", 0)).toBe(true);
    expect(accepts("floor.slippageBps", 500)).toBe(true);
    expect(accepts("expiresAtLedger", 0xffff_ffff)).toBe(true);
  });
  it("requires every field", () => {
    const paths = Object.entries(intent).flatMap(([key, value]) =>
      typeof value === "object" ? [key, ...Object.keys(value).map((k) => `${key}.${k}`)] : [key],
    );
    expect(paths.length).toBeGreaterThan(30);
    for (const path of paths) expect(accepts(path, undefined), path).toBe(false);
  });
  it("refuses unknown fields at every level", () => {
    for (const path of ["", "trigger.", "swapper.", "pay.", "quote.", "floor.", "codeHashes."])
      expect(accepts(`${path}extra`, "x"), path).toBe(false);
  });

  const stroops = [
    "amountStroops",
    "quote.amountOutStroops",
    "floor.amountStroops",
    "minOutStroops",
  ];
  it.each([...stroops, "pay.amountStroops"])("refuses a malformed amount in %s", (path) => {
    const bad = ["-1", "1.5", "1e7", "", " 1", "01", "0x10", "+1", "1\n", 1, 1.5, null];
    for (const value of [...bad, (2n ** 127n).toString(), "9".repeat(400)])
      expect(accepts(path, value), String(value)).toBe(false);
  });
  it.each(stroops)("refuses zero in %s", (path) => expect(accepts(path, "0")).toBe(false));

  it.each(["quote.quoteLedger", "expiresAtLedger", "stateLedger"])(
    "refuses a malformed ledger in %s",
    (path) => {
      for (const value of [0, -1, 1.5, 0x1_0000_0000, Number.NaN, "1234567", null])
        expect(accepts(path, value), String(value)).toBe(false);
    },
  );
  it.each(["quote.requestedAt", "maxTime"])("refuses a malformed time in %s", (path) => {
    for (const value of ["0", "-1", "1766400000.5", "", "2026-12-22T00:00:00Z", "1".repeat(16), 1])
      expect(accepts(path, value), String(value)).toBe(false);
  });
  it.each([
    "nonce",
    "networkPassphraseHash",
    "codeHashes.trigger",
    "codeHashes.swapper",
    "codeHashes.payer",
  ])("refuses anything but 32 lowercase hex bytes in %s", (path) => {
    const bad = ["0f".repeat(31), "0f".repeat(33), "0F".repeat(32), "0g".repeat(32), "", 0];
    for (const value of [...bad, `0x${"0f".repeat(31)}`, `${"0f".repeat(32)}\n`])
      expect(accepts(path, value), String(value)).toBe(false);
  });
  it.each(["payer", "pay.recipient"])("accepts only a wallet address in %s", (path) => {
    for (const value of [C, `${G.slice(0, -1)}A`, G.toLowerCase(), "PENDING:me", "", null])
      expect(accepts(path, value), String(value)).toBe(false);
  });
  it.each([
    "trigger.contract",
    "swapper.contract",
    "pay.contract",
    "asset",
    "assetOut",
    "quote.router",
  ])("accepts only a contract address in %s", (path) => {
    for (const value of [G, `${C.slice(0, -1)}A`, "native", "", null])
      expect(accepts(path, value), String(value)).toBe(false);
  });
  it("refuses another version, flow type, deployment ID or empty node ID", () => {
    expect(accepts("version", 2)).toBe(false);
    expect(accepts("version", "1")).toBe(false);
    expect(accepts("flowType", "receive_swap_split")).toBe(false);
    expect(accepts("deploymentId", "1")).toBe(false);
    expect(accepts("trigger.nodeId", "")).toBe(false);
  });
  it("refuses basis points out of range, and a floor discount above the 5% cap", () => {
    for (const value of [-1, 10_001, 1.5, "100"]) {
      expect(accepts("pay.percentageBps", value), String(value)).toBe(false);
      expect(accepts("floor.slippageBps", value), String(value)).toBe(false);
    }
    expect(accepts("floor.slippageBps", 501)).toBe(false);
  });
  it("refuses a Pay that is both a fixed amount and a percentage, or neither", () => {
    expect(accepts("pay.amountStroops", "5")).toBe(false);
    expect(accepts("pay.percentageBps", 0)).toBe(false);
  });
  it("leaves relations between fields to the verifier, which names the failed check", () => {
    expect(accepts("minOutStroops", "1")).toBe(true);
    expect(accepts("expiresAtLedger", 1)).toBe(true);
    expect(accepts("maxTime", "1")).toBe(true);
  });
});

describe("SwapPrepareRequestSchema", () => {
  const body = { amount: "100000000", userAddress: G };
  it("accepts the trigger page's fields, up to the largest i128", () => {
    expect(SwapPrepareRequestSchema.parse(body)).toEqual(body);
    expect(SwapPrepareRequestSchema.safeParse({ ...body, amount: I128_MAX }).success).toBe(true);
  });
  it.each<[string, object]>([
    ["no amount", { amount: undefined }],
    ["zero", { amount: "0" }],
    ["a negative amount", { amount: "-1" }],
    ["a decimal", { amount: "1.5" }],
    ["an exponent", { amount: "1e9" }],
    ["spaces", { amount: " 1" }],
    ["a number", { amount: 1 }],
    ["one above the largest i128", { amount: (2n ** 127n).toString() }],
    ["no payer", { userAddress: undefined }],
    ["a contract as payer", { userAddress: C }],
    ["a mistyped payer", { userAddress: `${G.slice(0, -1)}A` }],
    ["a field it does not know", { minOut: "1" }],
  ])("refuses %s", (_name, change) => {
    expect(SwapPrepareRequestSchema.safeParse({ ...body, ...change }).success).toBe(false);
  });
});

describe("SwapSubmitRequestSchema", () => {
  it("accepts a transaction up to the size limit", () => {
    const body = { signedXdr: "A".repeat(200_000) };
    expect(SwapSubmitRequestSchema.parse(body)).toEqual(body);
  });
  it.each<[string, object]>([
    ["nothing", {}],
    ["an empty transaction", { signedXdr: "" }],
    ["a transaction over the size limit", { signedXdr: "A".repeat(200_001) }],
    ["a transaction that is not text", { signedXdr: ["A".repeat(20)] }],
    ["a field it does not know", { signedXdr: "A".repeat(20), intent: "x" }],
  ])("refuses %s", (_name, body) => {
    expect(SwapSubmitRequestSchema.safeParse(body).success).toBe(false);
  });
});
