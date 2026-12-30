import { describe, it, expect } from 'vitest';
import { moneyBreakdown } from './moneyBreakdown';
import type { UserData } from '../../../types';

const user = (over: object) => over as UserData;

describe('moneyBreakdown', () => {
  it('counts a position at its average price times its shares', () => {
    const m = moneyBreakdown(user({ holdings: { GUN: 10, GOO: 0 }, costBasis: { GUN: 20, GOO: 5 } }), { GUN: 25 });
    expect(m.totalCostBasis).toBe(200);
    expect(m.unrealizedGains).toBe(50);
  });

  it('counts only the profit of a sale, not the whole sale', () => {
    const m = moneyBreakdown(
      user({
        transactionLog: [
          { type: 'SELL', timestamp: 1, totalRevenue: 150, profitPercent: 50 },
          { type: 'SELL', timestamp: 2, totalRevenue: 90, totalProfit: -10, profitPercent: -10 },
          { type: 'SELL', timestamp: 3, totalRevenue: 500 },
          { type: 'SHORT_CLOSE', timestamp: 4, totalProfit: 5 },
        ],
      }),
      {},
    );
    expect(m.tradingProfit).toBeCloseTo(45);
    expect(m.totalTrades).toBe(3);
    expect(m.profitableTrades).toBe(2);
  });

  it('nets settled bets and skips open and refunded ones', () => {
    const m = moneyBreakdown(
      user({
        bets: {
          a: { amount: 100, paid: true, payout: 250 },
          b: { amount: 40, paid: true, payout: 0 },
          c: { amount: 70 },
          d: { amount: 60, paid: true, payout: 60, refunded: true },
        },
      }),
      {},
    );
    expect(m).toMatchObject({ totalBets: 2, wonBets: 1, betProfit: 110 });
  });
});
