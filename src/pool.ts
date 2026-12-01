import { MAX_TICK_32 } from './constants.js';
import { tickSqrtPrices, getTickSqrtPriceAndL } from './tickMath.js';
import { tokenScaleToAmmScale, ammScaleToTokenScale } from './math.js';
import { computeSwapExactIn, computeSwapExactOut, type TickDataInput } from './swapMath.js';
import type { PoolConfig, SimulatedSwap, TickDelta, TickState } from './types.js';

export interface PoolSnapshot {
  poolSqrtPrice: bigint;
  activeTick: number;
  reserveA: bigint;
  reserveB: bigint;
  protocolFeeRatioD3: number;
}

export type TickFetcher = (tick: number) => TickState | null;

const MAX_UINT128 = (1n << 128n) - 1n;

// Highest tick whose upper edge (tick + 1) is still a valid price for this spacing.
function maxUsableTick(tickSpacing: number): number {
  return Math.floor(MAX_TICK_32 / tickSpacing) - 1;
}

function minUsableTick(tickSpacing: number): number {
  return -Math.floor(MAX_TICK_32 / tickSpacing);
}

function hasReserves(tickState: TickState | null): tickState is TickState {
  return tickState !== null && (tickState.reserveA !== 0n || tickState.reserveB !== 0n);
}

/**
 * Walk the pool tick by tick the way the pool contract's swap does: start at
 * `activeTick`, take each tick's price and liquidity from its reserves, skip
 * ticks with no reserves, and stop at the tick limit or the end of the tick
 * range. Amounts are in token units; they are converted to the pool's
 * 18-decimal internal scale with `tokenAScale`/`tokenBScale` and back again.
 */
function simulateSwap(
  pool: PoolSnapshot,
  config: PoolConfig,
  getTick: TickFetcher,
  amount: bigint,
  tokenAIn: boolean,
  exactOutput: boolean,
  tickLimit?: number,
): SimulatedSwap {
  // The Quoter takes a uint128 amount; larger amounts can overflow the pool's
  // 256-bit math and revert on-chain, which BigInt would not reproduce.
  if (amount < 0n || amount > MAX_UINT128) {
    throw new RangeError(`Swap amount ${amount} is outside uint128`);
  }
  const { tickSpacing } = config;
  const inScale = tokenAIn ? config.tokenAScale : config.tokenBScale;
  const outScale = tokenAIn ? config.tokenBScale : config.tokenAScale;
  const fee = tokenAIn ? config.feeAIn : config.feeBIn;
  const protocolFeeD3 = BigInt(pool.protocolFeeRatioD3);

  const step = tokenAIn ? 1 : -1;
  const lastTick = tokenAIn ? maxUsableTick(tickSpacing) : minUsableTick(tickSpacing);
  const limit = tickLimit === undefined
    ? lastTick
    : (tokenAIn ? Math.min(tickLimit, lastTick) : Math.max(tickLimit, lastTick));
  const pastLimit = (tick: number) => (tokenAIn ? tick > limit : tick < limit);

  let tick = pool.activeTick;
  if (tickLimit !== undefined && (tokenAIn ? tick > tickLimit : tick < tickLimit)) {
    // The pool reverts with PoolCurrentTickBeyondSwapLimit(activeTick).
    throw new Error(`PoolCurrentTickBeyondSwapLimit: ${tick}`);
  }

  let excess = tokenScaleToAmmScale(amount, exactOutput ? outScale : inScale);
  let totalIn = 0n;
  let totalOut = 0n;
  let swappedToMaxPrice = false;
  const tickDeltas: TickDelta[] = [];

  while (excess !== 0n) {
    let tickState = pastLimit(tick) ? null : getTick(tick);
    while (!hasReserves(tickState) && !pastLimit(tick)) {
      tick += step;
      tickState = pastLimit(tick) ? null : getTick(tick);
    }
    if (!hasReserves(tickState)) {
      // Reached the limit: the pool leaves the active tick at the last tick it may use.
      swappedToMaxPrice = true;
      tick -= step;
      break;
    }

    const { sqrtLowerPrice, sqrtUpperPrice } = tickSqrtPrices(tickSpacing, tick);
    const { sqrtPrice, liquidity } = getTickSqrtPriceAndL(
      tickState.reserveA,
      tickState.reserveB,
      sqrtLowerPrice,
      sqrtUpperPrice,
    );
    const tickData: TickDataInput = {
      currentReserveA: tickState.reserveA,
      currentReserveB: tickState.reserveB,
      currentLiquidity: liquidity,
    };

    const result = exactOutput
      ? computeSwapExactOut(sqrtPrice, tickData, excess, tokenAIn, fee, protocolFeeD3, sqrtLowerPrice, sqrtUpperPrice)
      : computeSwapExactIn(sqrtPrice, tickData, excess, tokenAIn, fee, protocolFeeD3, sqrtLowerPrice, sqrtUpperPrice);

    totalIn += result.deltaInErc;
    totalOut += result.deltaOutErc;
    tickDeltas.push({ tick, deltaIn: result.deltaInErc, deltaOut: result.deltaOutErc });
    excess = result.excess;
    if (excess !== 0n) tick += step;
  }

  const amountOut = ammScaleToTokenScale(totalOut, outScale, false);
  // An exact-in swap that fills completely keeps the whole input; otherwise
  // the pool charges the input it used, rounded up to token units.
  const amountIn = !exactOutput && excess === 0n
    ? amount
    : ammScaleToTokenScale(totalIn, inScale, true);

  return {
    amountIn,
    amountOut,
    tickDeltas,
    endTick: tick,
    swappedToMaxPrice,
    excess: exactOutput ? amount - amountOut : amount - amountIn,
  };
}

/**
 * Simulate an exact-input swap across ticks. `amountIn` and the returned
 * `amountIn`, `amountOut` and `excess` are in token units; `tickDeltas` are in
 * the pool's 18-decimal internal units. Throws if `tickLimit` is already
 * behind the active tick, as the pool does.
 */
export function simulateSwapExactIn(
  pool: PoolSnapshot,
  config: PoolConfig,
  getTick: TickFetcher,
  amountIn: bigint,
  tokenAIn: boolean,
  tickLimit?: number,
): SimulatedSwap {
  return simulateSwap(pool, config, getTick, amountIn, tokenAIn, false, tickLimit);
}

/**
 * Simulate an exact-output swap across ticks. `amountOut` and the returned
 * `amountIn`, `amountOut` and `excess` are in token units; `tickDeltas` are in
 * the pool's 18-decimal internal units. Throws if `tickLimit` is already
 * behind the active tick, as the pool does.
 */
export function simulateSwapExactOut(
  pool: PoolSnapshot,
  config: PoolConfig,
  getTick: TickFetcher,
  amountOut: bigint,
  tokenAIn: boolean,
  tickLimit?: number,
): SimulatedSwap {
  return simulateSwap(pool, config, getTick, amountOut, tokenAIn, true, tickLimit);
}
