import { ONE, ONE_D3 } from './constants.js';
import { getTickSqrtPriceAndL } from './tickMath.js';
import { min, clip, mulDown, divUp, mulDivDown, mulDivCeil, invFloor, invCeil } from './math.js';

export interface TickDataInput {
  currentReserveA: bigint;
  currentReserveB: bigint;
  currentLiquidity: bigint;
}

export enum TickMode {
  TOKEN_A = 0,
  TOKEN_B = 1,
  BOTH = 2,
}

/**
 * Fee for a swap direction. The pool charges `fee(tokenAIn)` whatever the
 * bin kinds in the tick, so `mode` does not change the result; the parameter
 * is kept for API compatibility.
 */
export function feeForTickMode(_mode: TickMode, tokenAIn: boolean, feeA: bigint, feeB: bigint): bigint {
  return tokenAIn ? feeA : feeB;
}

export interface SwapTickResult {
  deltaInBinInternal: bigint;
  deltaInErc: bigint;
  deltaOutErc: bigint;
  /** LP plus protocol fee charged on this tick, in the input token. */
  feeBasis: bigint;
  excess: bigint;
  endSqrtPrice: bigint;
  swappedToMaxPrice: boolean;
}

/**
 * Matches on-chain SwapMath._amountToBinNetOfProtocolFee:
 * clip(deltaInErc, ceil(feeBasis * protocolFeeD3 / 1000))
 */
function amountToBinNetOfProtocolFee(
  deltaInErc: bigint,
  feeBasis: bigint,
  protocolFeeD3: bigint,
): bigint {
  if (protocolFeeD3 === 0n) return deltaInErc;
  return clip(deltaInErc, mulDivCeil(feeBasis, protocolFeeD3, ONE_D3));
}

/**
 * Bin input needed to take `output` out of a tick, matching on-chain
 * SwapMath.remainingBinInputSpaceGivenOutput. Exact-in uses it with the
 * tick's whole output reserve to find the input that drains the tick.
 */
export function remainingBinInputSpaceGivenOutput(
  liquidity: bigint,
  output: bigint,
  sqrtPrice: bigint,
  tokenAIn: boolean,
): bigint {
  const outOverL = liquidity === 0n ? 0n : divUp(output, liquidity);
  return tokenAIn
    ? mulDivCeil(output, sqrtPrice, invFloor(sqrtPrice) - outOverL)
    : divUp(output, mulDown(sqrtPrice, sqrtPrice - outOverL));
}

/**
 * Price after a swap that stays inside the tick: the price of the tick's new
 * reserves, which is what the pool reports afterwards. The input side gains
 * the amount that reaches the bins (LP fee included, protocol fee excluded).
 */
function priceAfterSwap(
  tickData: TickDataInput,
  deltaInBinInternal: bigint,
  deltaOutErc: bigint,
  tokenAIn: boolean,
  sqrtLowerTickPrice: bigint,
  sqrtUpperTickPrice: bigint,
): bigint {
  const reserveA = tokenAIn ? tickData.currentReserveA + deltaInBinInternal : tickData.currentReserveA - deltaOutErc;
  const reserveB = tokenAIn ? tickData.currentReserveB - deltaOutErc : tickData.currentReserveB + deltaInBinInternal;
  return getTickSqrtPriceAndL(reserveA, reserveB, sqrtLowerTickPrice, sqrtUpperTickPrice).sqrtPrice;
}

function emptyResult(sqrtPrice: bigint, excess: bigint): SwapTickResult {
  return {
    deltaInBinInternal: 0n,
    deltaInErc: 0n,
    deltaOutErc: 0n,
    feeBasis: 0n,
    excess,
    endSqrtPrice: sqrtPrice,
    swappedToMaxPrice: false,
  };
}

/** Matches on-chain SwapMath.computeSwapExactIn for one tick. */
export function computeSwapExactIn(
  sqrtPrice: bigint,
  tickData: TickDataInput,
  amountIn: bigint,
  tokenAIn: boolean,
  fee: bigint,
  protocolFeeD3: bigint,
  sqrtLowerTickPrice: bigint,
  sqrtUpperTickPrice: bigint,
): SwapTickResult {
  const L = tickData.currentLiquidity;
  if (L === 0n || amountIn === 0n) return emptyResult(sqrtPrice, amountIn);

  const availableOutput = tokenAIn ? tickData.currentReserveB : tickData.currentReserveA;
  const drainBinAmountIn = remainingBinInputSpaceGivenOutput(L, availableOutput, sqrtPrice, tokenAIn);
  const userBinAmountIn = mulDown(amountIn, ONE - fee);

  let binAmountIn: bigint;
  let deltaInErc: bigint;
  let feeBasis: bigint;
  let excess = 0n;
  if (userBinAmountIn < drainBinAmountIn) {
    // The whole input fits inside this tick.
    binAmountIn = userBinAmountIn;
    deltaInErc = amountIn;
    feeBasis = amountIn - userBinAmountIn;
  } else {
    // The input reaches the end of the tick.
    binAmountIn = drainBinAmountIn;
    feeBasis = mulDivCeil(drainBinAmountIn, fee, ONE - fee);
    deltaInErc = drainBinAmountIn + feeBasis;
    excess = clip(amountIn, deltaInErc);
  }
  const deltaInBinInternal = amountToBinNetOfProtocolFee(deltaInErc, feeBasis, protocolFeeD3);

  if (excess !== 0n) {
    // Drained with input left over: take all of the tick's output, move on.
    return {
      deltaInBinInternal,
      deltaInErc,
      deltaOutErc: availableOutput,
      feeBasis,
      excess,
      endSqrtPrice: tokenAIn ? sqrtUpperTickPrice : sqrtLowerTickPrice,
      swappedToMaxPrice: true,
    };
  }

  // No input left over (including an input that exactly drains the tick): the
  // pool prices the output with the swap formula, capped at the reserve.
  const inOverL = divUp(binAmountIn, L + 1n);
  const deltaOutErc = min(
    availableOutput,
    tokenAIn
      ? mulDivDown(binAmountIn, invFloor(sqrtPrice), inOverL + sqrtPrice)
      : mulDivDown(binAmountIn, sqrtPrice, inOverL + invCeil(sqrtPrice)),
  );
  const endSqrtPrice = priceAfterSwap(tickData, deltaInBinInternal, deltaOutErc, tokenAIn, sqrtLowerTickPrice, sqrtUpperTickPrice);
  return {
    deltaInBinInternal,
    deltaInErc,
    deltaOutErc,
    feeBasis,
    excess: 0n,
    endSqrtPrice,
    swappedToMaxPrice: binAmountIn === drainBinAmountIn,
  };
}

/** Matches on-chain SwapMath.computeSwapExactOut for one tick. */
export function computeSwapExactOut(
  sqrtPrice: bigint,
  tickData: TickDataInput,
  amountOut: bigint,
  tokenAIn: boolean,
  fee: bigint,
  protocolFeeD3: bigint,
  sqrtLowerTickPrice: bigint,
  sqrtUpperTickPrice: bigint,
): SwapTickResult {
  const L = tickData.currentLiquidity;
  if (L === 0n || amountOut === 0n) return emptyResult(sqrtPrice, amountOut);

  const amountOutAvailable = tokenAIn ? tickData.currentReserveB : tickData.currentReserveA;
  const swapped = amountOutAvailable <= amountOut;
  const deltaOutErc = swapped ? amountOutAvailable : amountOut;

  const binAmountIn = remainingBinInputSpaceGivenOutput(L, deltaOutErc, sqrtPrice, tokenAIn);
  const feeBasis = mulDivCeil(binAmountIn, fee, ONE - fee);
  const deltaInErc = binAmountIn + feeBasis;
  const deltaInBinInternal = amountToBinNetOfProtocolFee(deltaInErc, feeBasis, protocolFeeD3);

  return {
    deltaInBinInternal,
    deltaInErc,
    deltaOutErc,
    feeBasis,
    excess: swapped ? clip(amountOut, deltaOutErc) : 0n,
    endSqrtPrice: swapped
      ? (tokenAIn ? sqrtUpperTickPrice : sqrtLowerTickPrice)
      : priceAfterSwap(tickData, deltaInBinInternal, deltaOutErc, tokenAIn, sqrtLowerTickPrice, sqrtUpperTickPrice),
    swappedToMaxPrice: swapped,
  };
}
