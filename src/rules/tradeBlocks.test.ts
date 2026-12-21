import { describe, it, expect } from 'vitest';
import { blockTimeLeft } from './tradeBlocks';

const M = 60_000;
const H = 60 * M;

describe('blockTimeLeft', () => {
  it('never shows 60 minutes', () => {
    expect(blockTimeLeft(59 * M + 30_000)).toBe('1h 0m');
    expect(blockTimeLeft(2 * H - 10_000)).toBe('2h 0m');
    expect(blockTimeLeft(47 * H + 59 * M + 59_000)).toBe('48h 0m');
    for (let ms = 0; ms < 3 * H; ms += 7_919) expect(blockTimeLeft(ms)).not.toMatch(/60m/);
  });

  it('rounds partial minutes up', () => {
    expect(blockTimeLeft(1)).toBe('1m');
    expect(blockTimeLeft(5 * H + 12 * M)).toBe('5h 12m');
    expect(blockTimeLeft(0)).toBe('0m');
  });
});
