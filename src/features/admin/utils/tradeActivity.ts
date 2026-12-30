// The last day's trades for the admin Stats tab, counted from the trades
// collection. It has every fill (limit orders, stop losses, pre-market); the
// per-player log only has the ones placed by hand.
export interface DayTrade {
  action?: string;
  ticker?: string;
  totalValue?: number;
}

export const summarizeDayTrades = (rows: DayTrade[]) => {
  const out = { trades24h: 0, volume24h: 0, buys24h: 0, sells24h: 0, shorts24h: 0 };
  const byTicker: Record<string, number> = {};
  for (const t of rows) {
    if (t.action === 'buy') out.buys24h++;
    else if (t.action === 'sell') out.sells24h++;
    else if (t.action === 'short' || t.action === 'cover') out.shorts24h++;
    else continue; // dividends and forced closes: nobody chose those
    const value = Math.abs(t.totalValue || 0);
    out.trades24h++;
    out.volume24h += value;
    if (t.ticker) byTicker[t.ticker] = (byTicker[t.ticker] || 0) + value;
  }
  const topTraded24h = Object.entries(byTicker)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([ticker, volume]) => ({ ticker, volume }));
  return { ...out, topTraded24h };
};
