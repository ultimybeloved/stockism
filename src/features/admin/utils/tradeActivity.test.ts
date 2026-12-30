import { it, expect } from 'vitest';
import { summarizeDayTrades } from './tradeActivity';

it('counts every chosen trade once and leaves dividends out', () => {
  const s = summarizeDayTrades([
    { action: 'buy', ticker: 'GUN', totalValue: 100 },
    { action: 'sell', ticker: 'GOO', totalValue: 300 },
    { action: 'short', ticker: 'GUN', totalValue: 50 },
    { action: 'cover', ticker: 'GUN', totalValue: -20 },
    { action: 'dividend', totalValue: 999 },
    { action: 'margin_call_cover', ticker: 'GUN', totalValue: 999 },
  ]);
  expect(s).toEqual({
    trades24h: 4,
    volume24h: 470,
    buys24h: 1,
    sells24h: 1,
    shorts24h: 2,
    topTraded24h: [
      { ticker: 'GOO', volume: 300 },
      { ticker: 'GUN', volume: 170 },
    ],
  });
});
