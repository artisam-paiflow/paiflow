/**
 * Instawards D1 (#391): the RPC-facing half of the swap quote preview. The pure
 * maths is covered in tests/unit/soroswap/quote.test.ts; what matters here is
 * that a bad decode fails loudly instead of rendering as a plausible number.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const ROUTER = "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD";
const FACTORY = "CADMRKVJHWAKO2ECTNQALFZ7VEXDIYJIJG3ZSEGIX2HDWADM7EOGCYDG";
const PAIR = "CCBX3NZTCQLQFSPG7HBOKL4P2RVPOPVFHDNRTOSCCJWBTPL2GHEH7RQS";
const XLM_SAC = "CDLLYSUI3U4BZBQXQJENHZUHTO4PQ2X54LSVSPQ3SQXC6RAGJYIKGKV6";
const USDC_SAC = "CCH3TIPZCI35FM3BOOBQA4JLLTU6KYOPQEFKWQMYMR5P2J47G3BZDWWN";

// Live XLM/USDC pool on 2026-09-06, the same reserves quote.test.ts pins:
// USDC is token_0, so 10 XLM spots at 10594700 and bounds at 10488753 (1%).
const USDC_RESERVE = 4170509596864n;
const XLM_RESERVE = 39364110253472n;
const TEN_XLM = "100000000";
const ROUTER_OUTPUT = 10_562_889n;
const SPOT = 10_594_700n;
const MIN_1PCT = 10_488_753n;

const stub = vi.hoisted(() => ({
  router: undefined as string | undefined,
  cacheBuilds: 0,
  getPair: undefined as (() => unknown) | undefined,
  reserves: undefined as unknown,
  token0: undefined as unknown,
  amountsOut: undefined as unknown,
}));

vi.mock("@/lib/env", () => ({
  env: () => ({ LOG_LEVEL: "silent" }),
  soroswapRouterAddress: () => stub.router,
  SWAP_ROUTER_UNSET_MESSAGE: "Swap flows need the Soroswap router address.",
}));

vi.mock("@/lib/stellar/assets", () => ({
  assetContractId: (a: { kind: string }) => (a.kind === "native" ? XLM_SAC : USDC_SAC),
}));

// Pass-through cache: the point of the counter is to prove readSoroswapPool goes
// through cachedSoroswapFactoryReader rather than reading the factory raw.
vi.mock("@/lib/contract-read-cache", () => ({
  createContractReadCache: () => {
    stub.cacheBuilds += 1;
    return <TArgs extends unknown[], TReturn>(
      _name: string,
      fn: (...args: TArgs) => Promise<TReturn>,
    ) => fn;
  },
}));

vi.mock("@/lib/stellar/relayer", () => ({
  simulateGetter: vi.fn(async (address: string, fn: string) => {
    if (address === ROUTER && fn === "get_factory") return FACTORY;
    throw new Error(`unexpected getter ${fn}@${address}`);
  }),
  simulateContractCall: vi.fn(async (address: string, fn: string) => {
    if (address === FACTORY && fn === "get_pair") return stub.getPair!();
    if (address === PAIR && fn === "get_reserves") return stub.reserves;
    if (address === PAIR && fn === "token_0") return stub.token0;
    if (address === ROUTER && fn === "router_get_amounts_out") return stub.amountsOut;
    throw new Error(`unexpected call ${fn}@${address}`);
  }),
}));

import { AppError } from "@/lib/errors";
import { simulationFailure } from "@/lib/stellar/sim-error";
import { readSoroswapQuote } from "@/lib/stellar/soroswap";

const NATIVE_TO_USDC = {
  assetIn: { kind: "native" } as const,
  assetOut: { kind: "known", symbol: "USDC" } as const,
  amountStroops: TEN_XLM,
  slippageBps: 100,
};

describe("readSoroswapQuote", () => {
  beforeEach(() => {
    stub.router = ROUTER;
    stub.cacheBuilds = 0;
    stub.getPair = () => PAIR;
    stub.reserves = [USDC_RESERVE, XLM_RESERVE];
    stub.token0 = USDC_SAC;
    stub.amountsOut = [BigInt(TEN_XLM), ROUTER_OUTPUT];
  });

  it("orients reserves by token_0 and returns both numbers as strings", async () => {
    const q = await readSoroswapQuote(NATIVE_TO_USDC);
    expect(q).toEqual({
      amountOutStroops: ROUTER_OUTPUT.toString(),
      amountOutMinStroops: MIN_1PCT.toString(),
      pairAddress: PAIR,
      routerAddress: ROUTER,
    });
    expect(typeof q.amountOutMinStroops).toBe("string");
    // The bound the contract asserts sits below the router's real output.
    expect(BigInt(q.amountOutStroops)).toBeGreaterThan(BigInt(q.amountOutMinStroops));
    expect(BigInt(q.amountOutMinStroops)).toBeLessThan(SPOT);
  });

  it("orients the other way when token_0 is the input asset", async () => {
    stub.token0 = XLM_SAC;
    stub.reserves = [XLM_RESERVE, USDC_RESERVE];
    const q = await readSoroswapQuote(NATIVE_TO_USDC);
    expect(q.amountOutMinStroops).toBe(MIN_1PCT.toString());
  });

  it("rejects a quote whose contract spot multiplication would overflow i128", async () => {
    const amount = ((1n << 127n) - 1n).toString();
    stub.amountsOut = [BigInt(amount), ROUTER_OUTPUT];
    await expect(
      readSoroswapQuote({ ...NATIVE_TO_USDC, amountStroops: amount }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("resolves the factory through the cached reader", async () => {
    await readSoroswapQuote(NATIVE_TO_USDC);
    expect(stub.cacheBuilds).toBe(1);
  });

  const unusable: Array<[string, unknown]> = [
    ["an empty vec", []],
    ["a scalar", 10_562_889n],
    ["a wrong input echo", [1n, ROUTER_OUTPUT]],
    ["a multi-hop vec", [BigInt(TEN_XLM), 1n, ROUTER_OUTPUT]],
    ["an overflowing output", [BigInt(TEN_XLM), 1n << 127n]],
    ["a negative output", [BigInt(TEN_XLM), -1n]],
    ["a zero for another input", [1n, 0n]],
    ["a non-bigint element", [BigInt(TEN_XLM), "10562889"]],
  ];

  it.each(unusable)("rejects a router quote that decodes to %s", async (_label, value) => {
    stub.amountsOut = value;
    await expect(readSoroswapQuote(NATIVE_TO_USDC)).rejects.toMatchObject({
      code: "UPSTREAM_RPC",
      message: expect.stringContaining("unusable quote"),
    });
  });

  it("says so when the router would pay out nothing", async () => {
    stub.amountsOut = [BigInt(TEN_XLM), 0n];
    await expect(readSoroswapQuote(NATIVE_TO_USDC)).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/too small to swap/),
      fields: { amountStroops: [expect.stringMatching(/too small to swap/)] },
    });
  });

  const unusableReserves: Array<[string, unknown]> = [
    ["a non-array", { reserve_0: USDC_RESERVE, reserve_1: XLM_RESERVE }],
    ["a short vec", [USDC_RESERVE]],
    ["a non-bigint element", [USDC_RESERVE, "39364110253472"]],
    ["a zero reserve", [USDC_RESERVE, 0n]],
  ];

  it.each(unusableReserves)("rejects reserves that decode to %s", async (_label, value) => {
    stub.reserves = value;
    await expect(readSoroswapQuote(NATIVE_TO_USDC)).rejects.toMatchObject({
      code: "UPSTREAM_RPC",
      message: expect.stringContaining("unusable reserves"),
    });
  });

  const unusablePair: Array<[string, unknown]> = [
    ["a non-string", { pair: PAIR }],
    ["an account id, not a contract", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"],
    ["an empty string", ""],
  ];

  // The guard sits below the catch on purpose: raised inside it, this
  // UPSTREAM_RPC would be re-reported as "no liquidity pool".
  it.each(unusablePair)("rejects a get_pair that decodes to %s", async (_label, value) => {
    stub.getPair = () => value;
    await expect(readSoroswapQuote(NATIVE_TO_USDC)).rejects.toMatchObject({
      code: "UPSTREAM_RPC",
      message: expect.stringContaining("unusable pair address"),
    });
  });

  it("rejects a token_0 that is neither side of the pair rather than inverting silently", async () => {
    stub.token0 = {};
    await expect(readSoroswapQuote(NATIVE_TO_USDC)).rejects.toMatchObject({
      code: "UPSTREAM_RPC",
      message: expect.stringContaining("unexpected token_0"),
    });
  });

  it("reports a failing get_pair as a missing pool, keeping the reason in details", async () => {
    stub.getPair = () => {
      throw simulationFailure(
        `HostError: Error(Contract, #205)\n[Diagnostic Event] contract:${FACTORY}, topics:[error, Error(Contract, #205)]`,
      );
    };
    await expect(readSoroswapQuote(NATIVE_TO_USDC)).rejects.toMatchObject({
      code: "VALIDATION",
      message: "Soroswap has no liquidity pool for this asset pair on this network.",
      details: expect.stringContaining("Error(Contract, #205)"),
    });
  });

  it.each([
    new AppError("UPSTREAM_RPC", "RPC unavailable"),
    new Error("socket hang up"),
    simulationFailure(
      `HostError: Error(Contract, #201)\n[Diagnostic Event] contract:${FACTORY}, topics:[error, Error(Contract, #201)]`,
    ),
    simulationFailure(
      `HostError: Error(Contract, #205)\n[Diagnostic Event] contract:${FACTORY}, topics:[error, Error(Contract, #205)]\n[Diagnostic Event] contract:${PAIR}, topics:[error, Error(Contract, #205)]`,
    ),
    simulationFailure("HostError: Error(Contract, #205)"),
    simulationFailure(
      `HostError: Error(Context, InvalidAction)\n[Diagnostic Event] contract:${FACTORY}, topics:[error, Error(Contract, #205)]`,
    ),
    simulationFailure(
      `HostError: Error(Contract, #201)\n[Diagnostic Event] contract:${FACTORY}, topics:[error, Error(Contract, #205)]`,
    ),
    new AppError("UPSTREAM_RPC", `contract:${FACTORY}, topics:[error, Error(Contract, #205)]`),
  ])(
    "preserves transport, unrelated, unattributed, and non-simulation failures (%#)",
    async (error) => {
      stub.getPair = () => {
        throw error;
      };
      await expect(readSoroswapQuote(NATIVE_TO_USDC)).rejects.toBe(error);
    },
  );

  it("does not disguise an unfunded relayer as a missing pool", async () => {
    stub.getPair = () => {
      throw new AppError("INSUFFICIENT_FUNDS", "Relayer account GXXX is not funded");
    };
    await expect(readSoroswapQuote(NATIVE_TO_USDC)).rejects.toMatchObject({
      code: "INSUFFICIENT_FUNDS",
      message: expect.stringContaining("not funded"),
    });
  });

  it("asks for the router address before touching the network", async () => {
    stub.router = undefined;
    await expect(readSoroswapQuote(NATIVE_TO_USDC)).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringContaining("Soroswap router address"),
    });
  });
});
