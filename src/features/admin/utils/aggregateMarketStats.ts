import { CHARACTERS } from '../../../characters';
import { getLastActiveMs } from '../../../utils/activity';
import { summarizeDayTrades, type DayTrade } from './tradeActivity';
import type { QuerySnapshot } from 'firebase/firestore';
import type { PriceMap, UserData } from '../../../types';

// Turns a raw users-collection snapshot into the numbers the admin Stats tab
// shows. Pure aggregation, no Firestore reads and no React — split out of
// useAdminStats.js, which was past the 200-line hook limit.
export const aggregateMarketStats = (snapshot: QuerySnapshot, prices: PriceMap, dayTrades: DayTrade[]) => {
  const now = Date.now();
  const oneDayAgo = now - 24 * 60 * 60 * 1000;
  const oneWeekAgo = now - 7 * 24 * 60 * 60 * 1000;

  let totalUsers = 0;
  let activeUsers24h = 0;
  let activeUsers7d = 0;
  let totalCashInSystem = 0;
  let totalPortfolioValue = 0;
  let totalSharesHeld = 0;
  let totalMarginUsed = 0;
  let usersWithMargin = 0;
  let totalBetsPlaced = 0;
  let totalTradesAllTime = 0;

  let checkins24h = 0;
  let bets24h = 0;

  // Holdings by character. Two tallies on purpose: holdingsByTicker counts
  // every account (bot shares are real and belong in market cap), while the
  // player maps below skip bots so the "most held" board reflects what players
  // own rather than what the bot trader happened to buy.
  const holdingsByTicker: Record<string, number> = {};
  const playerSharesByTicker: Record<string, number> = {};
  const playerHoldersByTicker: Record<string, number> = {};
  CHARACTERS.forEach((c) => {
    holdingsByTicker[c.ticker] = 0;
    playerSharesByTicker[c.ticker] = 0;
    playerHoldersByTicker[c.ticker] = 0;
  });

  // Crew membership counts
  const crewCounts: Record<string, number> = {};

  snapshot.forEach((doc) => {
    const data = doc.data() as UserData;
    totalUsers++;

    // Activity tracking — same definition the Discord summary uses.
    // Bots are excluded: they get a lastActive stamp when they are created,
    // which would otherwise count them as active players for two weeks.
    const lastActiveMs = data.isBot ? 0 : getLastActiveMs(data);
    if (lastActiveMs > oneDayAgo) activeUsers24h++;
    if (lastActiveMs > oneWeekAgo) activeUsers7d++;

    // Cash and portfolio
    totalCashInSystem += data.cash || 0;
    totalPortfolioValue += data.portfolioValue || 0;

    // Holdings
    const holdings = data.holdings || {};
    Object.entries(holdings).forEach(([ticker, shares]) => {
      if (shares > 0) {
        totalSharesHeld += shares;
        if (holdingsByTicker[ticker] !== undefined) {
          holdingsByTicker[ticker] += shares;
          if (!data.isBot) {
            playerSharesByTicker[ticker]! += shares;
            playerHoldersByTicker[ticker]! += 1;
          }
        }
      }
    });

    // Margin
    if (data.marginEnabled) {
      usersWithMargin++;
      totalMarginUsed += data.marginUsed || 0;
    }

    // Bets
    const bets = Object.values(data.bets || {});
    totalBetsPlaced += bets.length;
    bets24h += bets.filter((b) => (b?.placedAt || 0) > oneDayAgo).length;

    // Trades
    totalTradesAllTime += data.totalTrades || 0;

    // Crew
    if (data.crew) {
      crewCounts[data.crew] = (crewCounts[data.crew] || 0) + 1;
    }

    if (data.lastCheckin) {
      const checkinDate = new Date(data.lastCheckin as string | number).getTime();
      if (checkinDate > oneDayAgo) {
        checkins24h++;
      }
    }
  });

  // Calculate total market cap (all shares * current prices)
  let totalMarketCap = 0;
  CHARACTERS.forEach((c) => {
    const price = prices[c.ticker] || c.basePrice;
    const sharesHeld = holdingsByTicker[c.ticker] || 0;
    totalMarketCap += price * sharesHeld;
  });

  // Top 5 most held characters, players only. Ranked by share count, with the
  // number of holders alongside: "most held" can mean either, and the two give
  // different answers (one whale outweighs fifty small positions).
  const topHeld = Object.entries(playerSharesByTicker)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([ticker, shares]) => ({ ticker, shares, holders: playerHoldersByTicker[ticker]! }));

  // Top gainers/losers (comparing to base price)
  const priceChanges = CHARACTERS.map((c) => {
    const current = prices[c.ticker] || c.basePrice;
    const change = ((current - c.basePrice) / c.basePrice) * 100;
    return { ticker: c.ticker, name: c.name, price: current, basePrice: c.basePrice, change };
  }).sort((a, b) => b.change - a.change);

  const topGainers = priceChanges.slice(0, 5);
  const topLosers = priceChanges.slice(-5).reverse();

  return {
    totalUsers,
    activeUsers24h,
    activeUsers7d,
    totalCashInSystem,
    totalPortfolioValue,
    totalSharesHeld,
    totalMarketCap,
    totalMarginUsed,
    usersWithMargin,
    totalBetsPlaced,
    totalTradesAllTime,
    topHeld,
    topGainers,
    topLosers,
    crewCounts,
    // 24h activity
    checkins24h,
    bets24h,
    ...summarizeDayTrades(dayTrades),
    lastUpdated: now,
  };
};
