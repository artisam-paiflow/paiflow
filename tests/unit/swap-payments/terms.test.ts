import { describe, expect, it } from "vitest";
import {
  SwapPaymentTermsSchema,
  SwapPrepareResponseSchema,
  type SwapIntent,
} from "@/lib/swap-payments/schema";
import { recipientMinimum, swapPaymentTerms } from "@/lib/swap-payments/terms";

const G = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const RECIPIENT = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const C = "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD";
const I128_MAX = 2n ** 127n - 1n;
const share = (percentageBps: number) => ({ amountStroops: "0", percentageBps });
const fixed = (amountStroops: string) => ({ amountStroops, percentageBps: 0 });

/** `percentage_share` as contracts/payment-math.rs writes it, which splits the product. */
function contractShare(amount: bigint, bps: bigint) {
  return (amount / 10_000n) * bps + ((amount % 10_000n) * bps) / 10_000n;
}

describe("recipientMinimum, as the Pay contract pays", () => {
  it.each<[string, Parameters<typeof recipientMinimum>[0], string, string]>([
    ["full amount", share(10_000), "57307628", "57307628"],
    ["half, rounded down", share(5_000), "9", "4"],
    ["a third, rounded down", share(3_333), "99000000", "32996700"],
    ["one stroop short of the next", share(9_999), "10001", "9999"],
    ["a share that rounds down to nothing", share(1), "9999", "0"],
    ["fixed, below the output", fixed("5"), "6", "5"],
    ["fixed, equal to the output", fixed("6"), "6", "6"],
    ["fixed, above the output", fixed("7"), "6", "6"],
    ["the largest amount a contract holds", share(10_000), String(I128_MAX), String(I128_MAX)],
  ])("%s", (_name, pay, out, expected) => {
    expect(recipientMinimum(pay, out)).toBe(expected);
  });

  it("matches the contract's own formula, and never falls when the output rises", () => {
    for (const bps of [1, 3_333, 5_000, 9_999, 10_000])
      for (const out of [1n, 9_999n, 10_000n, 10_001n, 123_456_789n, I128_MAX - 1n]) {
        const least = BigInt(recipientMinimum(share(bps), String(out)));
        expect(least).toBe(contractShare(out, BigInt(bps)));
        expect(BigInt(recipientMinimum(share(bps), String(out + 1n)))).toBeGreaterThanOrEqual(
          least,
        );
      }
  });
});

const intent = (pay: { amountStroops: string; percentageBps: number }): SwapIntent => ({
  version: 1,
  flowType: "receive_swap_pay",
  networkPassphraseHash: "ce".repeat(32),
  deploymentId: "3f0c9d3e-6f0b-4c58-9f0e-0f3a7b1c2d4e",
  payer: G,
  trigger: { nodeId: "in", contract: C },
  swapper: { nodeId: "swap", contract: C },
  pay: { nodeId: "pay", contract: C, recipient: RECIPIENT, ...pay },
  asset: C,
  assetOut: C,
  amountStroops: "1000000000",
  quote: {
    amountOutStroops: "100000000",
    quoteLedger: 1_000,
    requestedAt: "1766400000",
    router: C,
  },
  floor: { slippageBps: 100, amountStroops: "99000000" },
  minOutStroops: "99000000",
  expiresAtLedger: 1_012,
  maxTime: "1766400050",
  nonce: "0f".repeat(32),
  stateLedger: 999,
  codeHashes: { trigger: "aa".repeat(32), swapper: "bb".repeat(32), payer: "cc".repeat(32) },
});

describe("swapPaymentTerms", () => {
  it.each([
    [share(10_000), { mode: "full" }, "99000000", "none"],
    [share(5_000), { mode: "percentage", percentageBps: 5_000 }, "49500000", "always"],
    [share(9_999), { mode: "percentage", percentageBps: 9_999 }, "98990100", "always"],
    [fixed("98999999"), { mode: "fixed", amountStroops: "98999999" }, "98999999", "always"],
    [fixed("99000000"), { mode: "fixed", amountStroops: "99000000" }, "99000000", "possible"],
    [fixed("99000001"), { mode: "fixed", amountStroops: "99000001" }, "99000000", "possible"],
  ])("%j: the recipient's setting, minimum and what stays", (pay, setting, minimum, remainder) => {
    const terms = swapPaymentTerms(intent(pay));
    expect(terms.recipient).toEqual({
      address: RECIPIENT,
      setting,
      minimumStroops: minimum,
      remainder,
    });
    expect(SwapPaymentTermsSchema.parse(terms)).toEqual(terms);
  });
});

describe("SwapPrepareResponseSchema", () => {
  const response = {
    xdr: "AAAA",
    networkPassphrase: "Test SDF Network ; September 2015",
    network: "testnet",
    expiresAt: "2026-12-28T09:00:50.000Z",
    serverTime: "2026-12-28T08:59:59.412Z",
    terms: swapPaymentTerms(intent(share(1))),
  };
  it("accepts a response, also when a small share rounds down to nothing", () => {
    expect(SwapPrepareResponseSchema.parse(response)).toEqual(response);
    const { terms } = response;
    const nothing = { ...terms, recipient: { ...terms.recipient, minimumStroops: "0" } };
    expect(SwapPrepareResponseSchema.safeParse({ ...response, terms: nothing }).success).toBe(true);
  });
  it.each([
    ["no terms", { terms: undefined }],
    ["no server time", { serverTime: undefined }],
    ["a server time that is not a time", { serverTime: "soon" }],
    ["an expiry that is not a time", { expiresAt: "1766400050" }],
    ["an unknown network", { network: "futurenet" }],
    ["an amount as a number", { terms: { ...response.terms, minOutStroops: 99 } }],
    ["a negative amount", { terms: { ...response.terms, estimatedOutStroops: "-1" } }],
  ])("refuses %s", (_name, change) => {
    expect(SwapPrepareResponseSchema.safeParse({ ...response, ...change }).success).toBe(false);
  });
});
