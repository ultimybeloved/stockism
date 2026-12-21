import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { rollDailyStock } = require('./dailyDropRoll') as typeof import('./dailyDropRoll');
const { CHARACTERS } = require('../shared/characters') as typeof import('../shared/characters');
const { DAILY_DROP_MAX_SHARES } = require('../shared/constants') as typeof import('../shared/constants');

// Real-ish market: every character priced at base, so the capped megacaps sit
// in the legendary tier the jackpot draws from.
const prices: Record<string, number> = {};
for (const c of CHARACTERS) prices[c.ticker] = c.basePrice || 10;
const launched = CHARACTERS.map((c) => c.ticker);

afterEach(() => vi.restoreAllMocks());

describe('daily drop per-stock cap', () => {
  it('never pays more than the cap of a capped stock, jackpots included', () => {
    // One expect at the end: an expect per pick made this run past the 5s
    // timeout when the whole suite ran at once.
    let sawCapped = false;
    const over: string[] = [];
    for (let i = 0; i < 20000; i++) {
      const { picks } = rollDailyStock(prices, launched);
      for (const p of picks) {
        const cap = DAILY_DROP_MAX_SHARES[p.ticker];
        if (cap === undefined) continue;
        sawCapped = true;
        if (p.shares > cap) over.push(`${p.ticker} ${p.shares}`);
      }
    }
    expect(over).toEqual([]);
    expect(sawCapped).toBe(true);
  }, 20_000);

  it('caps GAP, SHNG, and KTAE at 4', () => {
    expect(DAILY_DROP_MAX_SHARES).toEqual({ GAP: 4, SHNG: 4, KTAE: 4 });
  });
});
