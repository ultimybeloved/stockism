import { describe, it, expect, vi, afterEach } from 'vitest';
import { formatTimestamp, getTradeProfit } from './tradeHistory';

afterEach(() => vi.useRealTimers());

describe('formatTimestamp', () => {
  it('names the year only once a trade is from another year', () => {
    const trade = new Date(2026, 11, 28, 15, 4).getTime();
    vi.useFakeTimers({ now: new Date(2026, 11, 30) });
    expect(formatTimestamp(trade)).not.toMatch(/2026/);
    vi.setSystemTime(new Date(2027, 0, 2));
    expect(formatTimestamp(trade)).toMatch(/Dec 28, 2026/);
  });
});

describe('getTradeProfit', () => {
  const trade = { ticker: 'GOO', amount: 4, price: 15, costBasisAtTrade: 10 };

  it('counts a sale above cost as profit', () => {
    expect(getTradeProfit({ ...trade, action: 'sell' })).toEqual({ amount: 20, percent: 50 });
  });

  it('counts a cover below the short price as profit, dollars and percent alike', () => {
    expect(getTradeProfit({ ...trade, action: 'cover', price: 5 })).toEqual({ amount: 20, percent: 50 });
    expect(getTradeProfit({ ...trade, action: 'margin_call_cover' })).toEqual({ amount: -20, percent: -50 });
  });

  it('has no answer for an opening trade or one with no saved cost', () => {
    expect(getTradeProfit({ ...trade, action: 'buy' })).toBeNull();
    expect(getTradeProfit({ ...trade, action: 'sell', costBasisAtTrade: undefined })).toBeNull();
  });
});
