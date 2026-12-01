import { describe, it, expect } from 'vitest';
import { encodeArg, decodeBin, decodeStateWords, decodeTickWords } from './index.js';

const word = (v: bigint) => '0x' + BigInt.asUintN(256, v).toString(16).padStart(64, '0');

describe('encodeArg', () => {
  it('encodes negative int32 ticks as two\'s complement', () => {
    expect(encodeArg(-1)).toBe('f'.repeat(64));
    expect(encodeArg(-2)).toBe('f'.repeat(63) + 'e');
    expect(encodeArg(5)).toBe('0'.repeat(63) + '5');
  });
});

describe('decodeStateWords', () => {
  it('decodes the getState() word array, including a negative tick and TWA', () => {
    const raw = [10n, 20n, -300n, -400n, 1_700_000_000n, -1n, 1n, 42n, 5n].map(word);
    expect(decodeStateWords(raw)).toEqual({
      reserveA: 10n,
      reserveB: 20n,
      lastTwaD8: -300n,
      lastLogPriceD8: -400n,
      lastTimestamp: 1_700_000_000,
      activeTick: -1,
      isLocked: true,
      binCounter: 42,
      protocolFeeRatioD3: 5,
    });
  });

  it('rejects a short response instead of throwing a TypeError later', () => {
    expect(() => decodeStateWords([word(1n)])).toThrow(/getState/);
  });
});

describe('decodeTickWords', () => {
  it('decodes the getTick() word array and drops empty bin slots', () => {
    const raw = [1n, 2n, 3n, 7n, 0n, 9n, 0n].map(word);
    expect(decodeTickWords(raw)).toEqual({ reserveA: 1n, reserveB: 2n, totalSupply: 3n, binIdsByTick: [7, 9] });
  });
});

describe('decodeBin', () => {
  it('decodes the bin tick as signed int32', () => {
    const raw = [1n, 2n, 3n, 1n, -1n, 0n].map(word);
    expect(decodeBin(raw).tick).toBe(-1);
  });
});
