import "server-only";
import { randomUUID } from "node:crypto";
import { Address, nativeToScVal, xdr, StrKey } from "@stellar/stellar-sdk";
import { simulateContractCall, simulateGetter } from "./relayer";
import { assetContractId } from "./assets";
import { createContractReadCache } from "@/lib/contract-read-cache";
import { soroswapRouterAddress, SWAP_ROUTER_UNSET_MESSAGE } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { SimulationError } from "./sim-error";
import { isOriginatingContractError } from "./soroban-errors";
import { simulateContractCallAtLedger, type ContractReadContext } from "./contract-read";
import type { Asset } from "@/lib/flows/schema";
import { I128_MAX } from "@/lib/flows/primitives";
import { minOut, orientReserves, spotOut, type SoroswapQuote } from "@/lib/soroswap/quote";

/**
 * Soroswap's pair factory, as reported by the router.
 *
 * Not to be confused with `stellarFactoryAddress()` in `lib/env.ts`, which is
 * Paiflow's own deploy factory. This one belongs to Soroswap and is only needed
 * to attribute a contract error to the right table: `do_swap` resolves the pair
 * through the factory before it calls the router, so a missing pool fails in
 * the factory's frame, not the router's.
 *
 * Read rather than configured, so it can never drift out of step with
 * STELLAR_SOROSWAP_ROUTER_*. The router sets its factory at construction and
 * exposes no setter, which is the precondition `contract-read-cache` documents
 * for anything cached.
 */
export async function readSoroswapFactory(
  routerAddress: string,
  context: ContractReadContext = {},
): Promise<string> {
  const value = await simulateGetter(routerAddress, "get_factory", context);
  if (typeof value !== "string" || !StrKey.isValidContract(value)) {
    throw new AppError(
      "UPSTREAM_RPC",
      `Soroswap router ${routerAddress} returned an unusable factory address`,
    );
  }
  return value;
}

/**
 * Cache-wrapped variant. `createContractReadCache` is request-scoped by design
 * — its in-memory memo lives on the returned closure — so build one per request
 * and let Redis carry the value between them.
 */
export function cachedSoroswapFactoryReader(context: ContractReadContext = {}) {
  return createContractReadCache()(
    "soroswap:factory",
    (router: string) => readSoroswapFactory(router, context),
    (router) => router,
  );
}

const addr = (a: string) => new Address(a).toScVal();

/** The pinned router, or the plain-English message the deploy path also uses. */
function requireRouterAddress(): string {
  const routerAddress = soroswapRouterAddress();
  if (!routerAddress) throw new AppError("VALIDATION", SWAP_ROUTER_UNSET_MESSAGE);
  return routerAddress;
}

export type SoroswapPool = {
  routerAddress: string;
  factoryAddress: string;
  pairAddress: string;
  token0: string;
  reserve0: bigint;
  reserve1: bigint;
};

/**
 * Router → factory → pair → reserves for one asset pair, by simulation
 * (Instawards D1, #391). Read-only: nothing here is ever submitted.
 */
export async function readSoroswapPool(
  input: {
    assetIn: Asset;
    assetOut: Asset;
  },
  context: ContractReadContext = {},
): Promise<SoroswapPool> {
  return readSoroswapPoolByContracts(
    {
      routerAddress: requireRouterAddress(),
      inId: assetContractId(input.assetIn),
      outId: assetContractId(input.assetOut),
    },
    context,
  );
}

async function readSoroswapPoolByContracts(
  input: { routerAddress: string; inId: string; outId: string },
  context: ContractReadContext,
): Promise<SoroswapPool> {
  const { routerAddress, inId, outId } = input;
  const factoryAddress = await cachedSoroswapFactoryReader(context)(routerAddress);
  let rawPair: unknown;
  try {
    rawPair = await simulateContractCall(
      factoryAddress,
      "get_pair",
      [addr(inId), addr(outId)],
      context,
    );
  } catch (err) {
    // Only the originating factory's PairDoesNotExist (#205) means no pool.
    // Transport errors, host errors, and a nested contract's re-raised #205 do not.
    if (
      !(err instanceof SimulationError) ||
      !isOriginatingContractError(err.details ?? "", factoryAddress, 205)
    )
      throw err;
    throw new AppError(
      "VALIDATION",
      "Soroswap has no liquidity pool for this asset pair on this network.",
      undefined,
      err.details,
    );
  }
  if (typeof rawPair !== "string" || !StrKey.isValidContract(rawPair)) {
    throw new AppError(
      "UPSTREAM_RPC",
      `Soroswap factory ${factoryAddress} returned an unusable pair address`,
    );
  }
  const pairAddress = rawPair;
  const rawReserves: unknown = await simulateContractCall(pairAddress, "get_reserves", [], context);
  // Same reasoning as the router quote below: an unvalidated decode reaches the
  // operator as a plausible number on a screen they sign from. A zero here would
  // spot at 0 and render "Minimum: ~0" beside a real expected output.
  const reserve0 = Array.isArray(rawReserves) ? rawReserves[0] : undefined;
  const reserve1 = Array.isArray(rawReserves) ? rawReserves[1] : undefined;
  if (
    typeof reserve0 !== "bigint" ||
    typeof reserve1 !== "bigint" ||
    reserve0 <= 0n ||
    reserve0 > I128_MAX ||
    reserve1 <= 0n ||
    reserve1 > I128_MAX
  ) {
    throw new AppError("UPSTREAM_RPC", `Soroswap pair ${pairAddress} returned unusable reserves`);
  }
  const token0 = String(await simulateContractCall(pairAddress, "token_0", [], context));

  return {
    routerAddress,
    factoryAddress,
    pairAddress,
    token0,
    reserve0,
    reserve1,
  };
}

/**
 * Expected output (the router's own quote, fee and impact included) and the
 * minimum the swapper contract will enforce (spot less slippage), as strings.
 */
export async function readSoroswapQuote(input: {
  assetIn: Asset;
  assetOut: Asset;
  amountStroops: string;
  slippageBps: number;
}): Promise<SoroswapQuote> {
  return readSoroswapContractQuote({
    inId: assetContractId(input.assetIn),
    outId: assetContractId(input.assetOut),
    routerAddress: requireRouterAddress(),
    amountStroops: input.amountStroops,
    slippageBps: input.slippageBps,
  });
}

const amountsOutArgs = (amount: bigint, inId: string, outId: string) => [
  nativeToScVal(amount, { type: "i128" }),
  xdr.ScVal.scvVec([addr(inId), addr(outId)]),
];

const AMOUNT_TOO_SMALL =
  "The amount is too small to swap: Soroswap would pay out nothing for it. Choose a larger amount.";

/** The output in a `router_get_amounts_out` answer for a single-hop path. `field` is what the
 * caller's request names the amount. */
function routerOutput(
  amounts: unknown,
  amountIn: bigint,
  routerAddress: string,
  field: "amount" | "amountStroops",
): bigint {
  // An empty vec or a scalar would otherwise fall through as a real "~0" quote,
  // which is worse than a visible failure on a screen the operator signs from.
  const last = Array.isArray(amounts) ? amounts[amounts.length - 1] : undefined;
  if (
    !Array.isArray(amounts) ||
    amounts.length !== 2 ||
    amounts[0] !== amountIn ||
    typeof last !== "bigint" ||
    last < 0n ||
    last > I128_MAX
  ) {
    throw new AppError(
      "UPSTREAM_RPC",
      `Soroswap router ${routerAddress} returned an unusable quote`,
    );
  }
  // A real answer: the output rounds down to nothing.
  if (last === 0n)
    throw new AppError("VALIDATION", AMOUNT_TOO_SMALL, { [field]: [AMOUNT_TOO_SMALL] });
  return last;
}

/**
 * The router's own output for one swap, with the ledger it was simulated on and the Unix
 * second just before the simulation was sent: what a payer-signed minimum and expiry are
 * counted from. Unlike `readSoroswapContractQuote` it reads no pool and returns no
 * spot-based minimum, which the protected swap never uses.
 */
export async function readSoroswapLedgerQuote(
  input: { inId: string; outId: string; routerAddress: string; amountStroops: string },
  context: ContractReadContext = { requestId: randomUUID() },
): Promise<{
  amountOutStroops: string;
  quoteLedger: number;
  requestedAt: string;
  router: string;
}> {
  const amount = BigInt(input.amountStroops);
  const { value, latestLedger, simulationStartedAt } = await simulateContractCallAtLedger(
    input.routerAddress,
    "router_get_amounts_out",
    amountsOutArgs(amount, input.inId, input.outId),
    context,
  );
  return {
    amountOutStroops: routerOutput(value, amount, input.routerAddress, "amount").toString(),
    quoteLedger: latestLedger,
    requestedAt: Math.floor(simulationStartedAt / 1000).toString(),
    router: input.routerAddress,
  };
}

/** Internal deployed-node reader: callers verify addresses against the contract first. */
export async function readSoroswapContractQuote(
  input: {
    inId: string;
    outId: string;
    routerAddress: string;
    amountStroops: string;
    slippageBps: number;
  },
  context: ContractReadContext = { requestId: randomUUID() },
): Promise<SoroswapQuote> {
  const pool = await readSoroswapPoolByContracts(input, context);
  const { inId, outId } = input;
  const amount = BigInt(input.amountStroops);

  const amounts: unknown = await simulateContractCall(
    pool.routerAddress,
    "router_get_amounts_out",
    amountsOutArgs(amount, inId, outId),
    context,
  );
  const amountOut = routerOutput(amounts, amount, pool.routerAddress, "amountStroops");

  // `token_0` decides which reserve is the input side. Without this check a decode
  // that is neither asset picks the opposite orientation silently, and the minimum
  // shown is the reciprocal price.
  if (pool.token0 !== inId && pool.token0 !== outId) {
    throw new AppError(
      "UPSTREAM_RPC",
      `Soroswap pair ${pool.pairAddress} reported an unexpected token_0`,
    );
  }
  const { reserveIn, reserveOut } = orientReserves(
    pool.reserve0,
    pool.reserve1,
    pool.token0 === inId,
  );
  // Match the contract's checked i128 arithmetic, rather than quoting an
  // amount whose spot/minimum computations would overflow during execution.
  if (amount * reserveOut > I128_MAX)
    throw new AppError("VALIDATION", "Amount exceeds the deployed swap's arithmetic range");
  const spot = spotOut(amount, reserveIn, reserveOut);
  if (spot * BigInt(10_000 - input.slippageBps) > I128_MAX)
    throw new AppError("VALIDATION", "Amount exceeds the deployed swap's arithmetic range");
  const min = minOut(spot, input.slippageBps);

  return {
    amountOutStroops: amountOut.toString(),
    amountOutMinStroops: min.toString(),
    pairAddress: pool.pairAddress,
    routerAddress: pool.routerAddress,
  };
}
