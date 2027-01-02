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

describe('daily drop and open shorts', () => {
  const totalValue = (picks: { shares: number; currentPrice: number | undefined }[]) =>
    picks.reduce((sum, p) => sum + p.shares * (p.currentPrice || 0), 0);

  it('never pays a stock the player is short on, and still pays whole shares', () => {
    const shorted = launched.filter((_, i) => i % 2 === 0);
    const bad: string[] = [];
    for (let i = 0; i < 3000; i++) {
      const { picks, cashPicks } = rollDailyStock(prices, launched, shorted);
      if (!picks.length && !cashPicks.length) bad.push('empty claim');
      for (const p of picks) {
        if (shorted.includes(p.ticker) || !Number.isInteger(p.shares) || p.shares < 1) {
          bad.push(`${p.ticker} ${p.shares}`);
        }
      }
    }
    expect(bad).toEqual([]);
  }, 20_000);

  it('cannot be steered by shorting everything but the most expensive stocks', () => {
    const cheap = [...CHARACTERS]
      .sort((a, b) => a.basePrice - b.basePrice)
      .slice(0, -10)
      .map((c) => c.ticker);
    const average = (shorted: string[]) => {
      let sum = 0;
      for (let i = 0; i < 6000; i++) {
        const { picks, cashPicks } = rollDailyStock(prices, launched, shorted);
        sum += totalValue(picks) + totalValue(cashPicks);
      }
      return sum / 6000;
    };
    expect(average(cheap) / average([])).toBeLessThan(1.3);
  }, 20_000);

  it('pays everything in cash when every stock is shorted, inside the per-stock cap', () => {
    const bad: string[] = [];
    for (let i = 0; i < 5000; i++) {
      const { picks, cashPicks } = rollDailyStock(prices, launched, launched);
      if (picks.length || !cashPicks.length || !(totalValue(cashPicks) > 0)) bad.push('not all cash');
      for (const p of cashPicks) {
        if (p.shares > (DAILY_DROP_MAX_SHARES[p.ticker] ?? Infinity)) bad.push(`${p.ticker} ${p.shares}`);
      }
    }
    expect(bad).toEqual([]);
  }, 20_000);

  it('pays no cash to a player with no shorts', () => {
    for (let i = 0; i < 500; i++) expect(rollDailyStock(prices, launched).cashPicks).toEqual([]);
  });
});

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
