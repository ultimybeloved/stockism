import { sharesOf } from '../../../utils/holdings';
import type { PriceMap, UserData } from '../../../types';

type LogEntry = NonNullable<UserData['transactionLog']>[number];

/**
 * What a sale made. The log saves it since 2026-12-30; before that it only saved
 * the percent, which gives the cost back. Null when neither is there.
 */
const saleProfit = (tx: LogEntry): number | null => {
  if (typeof tx.totalProfit === 'number') return tx.totalProfit;
  const pct = tx.profitPercent;
  if (typeof pct !== 'number' || pct <= -100) return null;
  const revenue = tx.totalRevenue || 0;
  return revenue - revenue / (1 + pct / 100);
};

/** The Money Breakdown card on the admin user page. Trading covers the last 100 actions, all the log keeps. */
export const moneyBreakdown = (user: UserData, prices: PriceMap) => {
  let tradingProfit = 0;
  let betProfit = 0;
  let checkinBonus = 0;
  let totalTrades = 0;
  let profitableTrades = 0;
  let totalBets = 0;
  let wonBets = 0;

  for (const tx of user.transactionLog || []) {
    if (tx.type === 'CHECKIN') checkinBonus += tx.bonus || 0;
    const profit = tx.type === 'SELL' ? saleProfit(tx) : tx.type === 'SHORT_CLOSE' ? tx.totalProfit || 0 : null;
    if (profit === null) continue;
    totalTrades++;
    tradingProfit += profit;
    if (profit > 0) profitableTrades++;
  }

  // Settled bets only: an open one hasn't won or lost, and a canceled one was refunded.
  for (const bet of Object.values(user.bets || {})) {
    if (!bet?.paid || bet.refunded) continue;
    totalBets++;
    betProfit += (bet.payout || 0) - bet.amount;
    if ((bet.payout || 0) > 0) wonBets++;
  }

  let holdingsValue = 0;
  let totalCostBasis = 0;
  for (const [ticker, held] of Object.entries(user.holdings || {})) {
    const shares = sharesOf(held);
    if (!(shares > 0)) continue;
    holdingsValue += (prices[ticker] || 0) * shares;
    // costBasis is the average price per share, not what the position cost.
    totalCostBasis += (Number(user.costBasis?.[ticker]) || 0) * shares;
  }

  return {
    tradingProfit,
    betProfit,
    checkinBonus,
    totalTrades,
    profitableTrades,
    totalBets,
    wonBets,
    holdingsValue,
    totalCostBasis,
    unrealizedGains: holdingsValue - totalCostBasis,
  };
};
