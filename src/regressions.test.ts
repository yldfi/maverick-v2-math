import { describe, it, expect } from 'vitest';
import { ONE } from './constants.js';
import { tickSqrtPrices } from './tickMath.js';
import { feeForTickMode, TickMode } from './swapMath.js';
import { getTickInfo, getSwapQuote, getMaxSwapExactIn, determineTickMode } from './poolLens.js';
import { simulateSwapExactIn, simulateSwapExactOut } from './pool.js';
import { encodeArg } from './rpc/index.js';
import type { PoolSnapshot, TickFetcher } from './pool.js';
import type { PoolConfig, TickState } from './types.js';
import * as SIX from './fixtures/mainnet-6-decimal-pool.js';

// Maverick tick reserves at a price: A = L * (p - lower), B = L * (1/p - 1/upper).
function tickAt(tick: number, spacing: number, liquidity: bigint, where: 'lower' | 'upper' | 'mid'): TickState {
  const { sqrtLowerPrice: lo, sqrtUpperPrice: hi } = tickSqrtPrices(spacing, tick);
  const p = where === 'lower' ? lo : where === 'upper' ? hi : lo + (hi - lo) / 2n;
  return {
    reserveA: (liquidity * (p - lo)) / ONE,
    reserveB: (liquidity * ((ONE * ONE) / p - (ONE * ONE) / hi)) / ONE,
    totalSupply: liquidity,
    binIdsByTick: [],
  };
}

const config = (over: Partial<PoolConfig> = {}): PoolConfig => ({
  tickSpacing: 1, feeAIn: 3_000_000_000_000_000n, feeBIn: 3_000_000_000_000_000n,
  protocolFeeRatioD3: 0, tokenAScale: 1n, tokenBScale: 1n, kinds: 1, ...over,
});
const snap = (activeTick: number): PoolSnapshot => ({
  poolSqrtPrice: 0n, activeTick, reserveA: 0n, reserveB: 0n, protocolFeeRatioD3: 0,
});

// Mainnet pool 0x42681C71e1DDe3214EC618d971F03F7B5B322c5c at block 26535138; the
// expected values are the Maverick V2 Quoter's calculateSwap results at that block.
describe('mainnet multi-tick swaps match the Quoter exactly', () => {
  const ticks = new Map<number, TickState>([
    [15, { reserveA: 1826522279011667904267n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [16, { reserveA: 1342224100473967879264n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [17, { reserveA: 647594644939179155920n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [18, { reserveA: 813481043379345876502n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [19, { reserveA: 622696261254315435296n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [20, { reserveA: 640625686414970531120n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [21, { reserveA: 2092290023195680517722n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [22, { reserveA: 2791338437831556682418n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [23, { reserveA: 2589887143054962810296n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [24, { reserveA: 1238819798414100411170n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [25, { reserveA: 15917412561n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [26, { reserveA: 19494937144n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [27, { reserveA: 23876468327n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [28, { reserveA: 29242807513n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
    [29, { reserveA: 35815226718n, reserveB: 0n, totalSupply: 1n, binIdsByTick: [] }],
  ]);
  const getTick: TickFetcher = (t) => ticks.get(t) ?? null;
  const cfg = config({ tickSpacing: 4055, feeAIn: 1_500_000_000_000_000n, feeBIn: 1_500_000_000_000_000n, kinds: 0 });

  it.each([
    [1_000_000n, 96_670_307_216n],
    [35_815_226n, 982_574_260_565n], // 6 ticks; the old drain formula over-quoted by 75,782
  ])('exact in %s B gives %s A', (amountIn, expectedOut) => {
    const r = simulateSwapExactIn(snap(29), cfg, getTick, amountIn, false);
    expect(r.amountOut).toBe(expectedOut);
    expect(r.amountIn).toBe(amountIn);
  });

  it('exact out 100000000000 A costs 1070637 B', () => {
    const r = simulateSwapExactOut(snap(29), cfg, getTick, 100_000_000_000n, false);
    expect(r.amountIn).toBe(1_070_637n);
    expect(r.amountOut).toBe(100_000_000_000n);
  });
});

describe('a mainnet pool with a 6-decimal token matches the Quoter exactly', () => {
  const ticks = new Map<number, TickState>(
    SIX.TICKS.map(([t, reserveA, reserveB]) => [t, { reserveA, reserveB, totalSupply: 1n, binIdsByTick: [] }]),
  );
  const cfg = config({
    tickSpacing: SIX.TICK_SPACING, feeAIn: SIX.FEE_A_IN, feeBIn: SIX.FEE_B_IN,
    tokenAScale: SIX.TOKEN_A_SCALE, tokenBScale: SIX.TOKEN_B_SCALE,
  });

  it.each(SIX.QUOTES)('%o', ({ tokenAIn, exactOut, amount, amountIn, amountOut }) => {
    const simulate = exactOut ? simulateSwapExactOut : simulateSwapExactIn;
    const r = simulate(snap(SIX.ACTIVE_TICK), cfg, (t) => ticks.get(t) ?? null, amount, tokenAIn);
    expect(r.amountIn).toBe(amountIn);
    expect(r.amountOut).toBe(amountOut);
  });
});

describe('token decimals', () => {
  // The same pool with token A at 6 decimals (scale 1e12) must give the same
  // result as the 18-decimal pool, in token units.
  const ticks = new Map<number, TickState>([[0, tickAt(0, 10, 1000n * ONE, 'mid')], [1, tickAt(1, 10, 1000n * ONE, 'lower')]]);
  const getTick: TickFetcher = (t) => ticks.get(t) ?? null;

  it('exact in: 6-decimal input is scaled up and 18-decimal output is unchanged', () => {
    const r18 = simulateSwapExactIn(snap(0), config({ tickSpacing: 10 }), getTick, ONE / 10n, true);
    const r6 = simulateSwapExactIn(snap(0), config({ tickSpacing: 10, tokenAScale: 10n ** 12n }), getTick, 100_000n, true);
    expect(r18.excess).toBe(0n);
    expect(r6.amountOut).toBe(r18.amountOut);
    expect(r6.amountIn).toBe(100_000n);
  });

  it('exact in: 6-decimal output is rounded down to token units', () => {
    const r18 = simulateSwapExactIn(snap(0), config({ tickSpacing: 10 }), getTick, 5n * ONE, true);
    const r6 = simulateSwapExactIn(snap(0), config({ tickSpacing: 10, tokenBScale: 10n ** 12n }), getTick, 5n * ONE, true);
    expect(r6.amountOut).toBe(r18.amountOut / 10n ** 12n);
  });

  it('exact out: 6-decimal input is rounded up to token units', () => {
    const r18 = simulateSwapExactOut(snap(0), config({ tickSpacing: 10 }), getTick, ONE, true);
    const r6 = simulateSwapExactOut(snap(0), config({ tickSpacing: 10, tokenAScale: 10n ** 12n }), getTick, ONE, true);
    expect(r6.amountIn).toBe((r18.amountIn + 10n ** 12n - 1n) / 10n ** 12n);
  });
});

describe('tick walking', () => {
  it('reaches liquidity more than 200 empty ticks away', () => {
    const getTick: TickFetcher = (t) => (t === 250 ? tickAt(250, 1, 1000n * ONE, 'lower') : null);
    const r = simulateSwapExactIn(snap(0), config(), getTick, ONE, true);
    expect(r.amountOut).toBeGreaterThan(0n);
    expect(r.tickDeltas.map((d) => d.tick)).toEqual([250]);
  });

  it('fills through more than 200 consecutive liquid ticks', () => {
    const getTick: TickFetcher = (t) => (t >= 0 && t < 300 ? tickAt(t, 1, 1000n * ONE, 'lower') : null);
    const target = 250n * tickAt(0, 1, 1000n * ONE, 'lower').reserveB;
    const r = simulateSwapExactOut(snap(0), config(), getTick, target, true);
    expect(r.amountOut).toBe(target);
    expect(r.tickDeltas.length).toBeGreaterThan(200);
  });

  it('throws when the tick limit is already behind the active tick, as the pool does', () => {
    const getTick: TickFetcher = (t) => (t === 5 ? tickAt(5, 1, 1000n * ONE, 'mid') : null);
    expect(() => simulateSwapExactIn(snap(5), config(), getTick, ONE, true, 4)).toThrow(/PoolCurrentTickBeyondSwapLimit/);
  });

  it('rejects amounts outside uint128, which the Quoter cannot take', () => {
    const getTick: TickFetcher = (t) => (t === 0 ? tickAt(0, 1, 1000n * ONE, 'mid') : null);
    for (const amount of [1n << 128n, -1n]) {
      expect(() => simulateSwapExactIn(snap(0), config(), getTick, amount, true)).toThrow(RangeError);
      expect(() => simulateSwapExactOut(snap(0), config(), getTick, amount, true)).toThrow(RangeError);
    }
    const max = (1n << 128n) - 1n; // still accepted: a partial fill
    expect(simulateSwapExactIn(snap(0), config(), getTick, max, true).swappedToMaxPrice).toBe(true);
  });

  it('ends on the limit tick when the limit stops the swap', () => {
    const getTick: TickFetcher = (t) => (t >= 0 && t <= 10 ? tickAt(t, 1, 1000n * ONE, t === 0 ? 'mid' : 'lower') : null);
    const r = simulateSwapExactIn(snap(0), config(), getTick, 10n ** 30n, true, 3);
    expect(r.endTick).toBe(3);
    expect(r.swappedToMaxPrice).toBe(true);
    expect(r.tickDeltas.map((d) => d.tick)).toEqual([0, 1, 2, 3]);
  });
});

describe('single-tick swap math', () => {
  const spacing = 10;
  const state = tickAt(4, spacing, 1000n * ONE, 'mid');
  const fee = 30_000_000_000_000_000n; // 3%

  // Mainnet pool 0x57d292957f61C5761faDB16AA7A8244954b89ac0, block 26533680: a real
  // single-tick B->A swap. The lens price after it was 1444798023166271636; the old
  // fee-free formula reported 1444798437738570315.
  it('the end price is the price the pool reports after a real swap', () => {
    const spacing = 50;
    const { sqrtLowerPrice, sqrtUpperPrice } = tickSqrtPrices(spacing, 147);
    const after = { reserveA: 85600551847516704155n, reserveB: 168971315058955973819n };
    const amountIn = 123446825644713394176n;
    const amountOut = 257808881454996867208n;
    // Reserves before = reserves after, less the input (all of it reaches the bins: pf = 0), plus the output.
    const reserveA = after.reserveA + amountOut;
    const reserveB = after.reserveB - amountIn;
    const info = getTickInfo(147, spacing, reserveA, reserveB, TickMode.TOKEN_A);
    expect(info.sqrtPrice).toBe(1446922253906394309n);
    const q = getSwapQuote(info.sqrtPrice, info, amountIn, false, false, 1_000_000_000_000_000n, 0n);
    expect(q.amountOut).toBe(amountOut);
    expect(q.endSqrtPrice).toBe(1444798023166271636n);
    expect(sqrtLowerPrice < q.endSqrtPrice && q.endSqrtPrice < sqrtUpperPrice).toBe(true);
  });

  it('getMaxSwapExactIn is the exact drain amount', () => {
    const info = getTickInfo(4, spacing, state.reserveA, state.reserveB, TickMode.TOKEN_A);
    for (const tokenAIn of [true, false]) {
      const max = getMaxSwapExactIn(info.sqrtPrice, info, tokenAIn, fee, fee, 0n);
      expect(max.excess).toBe(0n);
      const over = getSwapQuote(info.sqrtPrice, info, max.amountIn + 1n, tokenAIn, false, fee, 0n);
      expect(over.excess).toBe(1n);
    }
  });

  it('a tiny swap starting at the tick edge does not report swappedToMaxPrice', () => {
    const edge = tickAt(4, spacing, 1000n * ONE, 'lower');
    const info = getTickInfo(4, spacing, edge.reserveA, edge.reserveB, TickMode.TOKEN_A);
    const q = getSwapQuote(info.sqrtPrice, info, 1_000_000n, true, false, fee, 0n);
    expect(q.swappedToMaxPrice).toBe(false);
  });
});

describe('fees and tick mode', () => {
  it('the fee depends only on the swap direction', () => {
    for (const mode of [TickMode.TOKEN_A, TickMode.TOKEN_B, TickMode.BOTH]) {
      expect(feeForTickMode(mode, true, 2n, 1n)).toBe(2n);
      expect(feeForTickMode(mode, false, 2n, 1n)).toBe(1n);
    }
  });

  it('a tick with a "both" bin is BOTH', () => {
    expect(determineTickMode([3])).toBe(TickMode.BOTH);
  });
});

describe('encodeArg', () => {
  it.each([['-17'], [undefined], [1.5], ['0x' + '1'.repeat(80)]])('rejects %s instead of encoding zero', (arg) => {
    expect(() => encodeArg(arg)).toThrow();
  });
});
