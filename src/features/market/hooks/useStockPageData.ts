import { useMemo } from 'react';
import { doc, updateDoc, deleteField } from 'firebase/firestore';
import { db } from '../../../firebase';
import { CHARACTER_MAP, getDividendTier, CHARACTERS } from '../../../characters';
import { CREWS } from '../../../crews';
import { useSession, useMarket } from '../../../context/AppContext';
import { DIVIDEND_RATES, dividendWeightedShares, BID_ASK_SPREAD, ETF_BID_ASK_SPREAD } from '../../../constants/economy';
import { TIME_RANGES } from '../components/PriceChart';
import { usePriceHistory } from './usePriceHistory';
import { priceAt } from '../../../utils/marketStats';
import { fundsContaining } from '../../../utils/marketFilters';
import type { PricePoint } from '../../../types';
import { reportError } from '../../../monitoring';

// Everything StockPage derives about one ticker: the position, the price stats
// for the selected range, dividend estimate, and the crew/ETF it belongs to.
// Split out of StockPage.jsx, which was past the 300-line page limit.
//
// `timeRange` stays owned by the page (it is UI state); this hook just recomputes
// the stats when it changes.
export const useStockPageData = (ticker: string, timeRange: string) => {
  const { user, userData, holdings, shorts, costBasis, showNotification } = useSession();
  const { prices, rarityTiers, dividendTierOverrides } = useMarket();
  const { fullHistory } = usePriceHistory(ticker);

  const character = CHARACTER_MAP[ticker];
  const currentPrice = prices[ticker] || character?.basePrice || 0;
  const positionShares = holdings?.[ticker] || 0;
  const shortPosition = shorts?.[ticker];
  const avgCost = costBasis?.[ticker] || 0;
  const spread = character?.isETF ? ETF_BID_ASK_SPREAD : BID_ASK_SPREAD;
  const bidPrice = currentPrice * (1 - spread / 2);
  const askPrice = currentPrice * (1 + spread / 2);

  const drip = userData?.drip || {};
  const handleToggleDrip = async () => {
    if (!user) return;
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        [`drip.${ticker}`]: drip[ticker] ? deleteField() : true,
      });
    } catch (err) {
      reportError(err, { where: 'handleToggleDrip', ticker });
      showNotification('error', "Couldn't save that. Please try again.");
    }
  };

  const priceStats = useMemo(() => {
    // timeRange always comes from TIME_RANGES' own keys.
    const range = TIME_RANGES.find((r) => r.key === timeRange)!;
    const cutoff = range.hours === Infinity ? 0 : Date.now() - range.hours * 3600000;
    const filtered = fullHistory.filter((p) => p.timestamp >= cutoff);
    const ago30d = Date.now() - 30 * 86400000;
    const ago7d = Date.now() - 7 * 86400000;
    const ago52w = Date.now() - 365 * 86400000;
    const f30d = fullHistory.filter((p) => p.timestamp >= ago30d);
    const f52w = fullHistory.filter((p) => p.timestamp >= ago52w);

    const px = (arr: PricePoint[]) => arr.map((p) => p.price);
    // The price a period opened at counts too, or its high could read below its open.
    const hi = (arr: PricePoint[], open: number) => Math.max(open, currentPrice, ...px(arr));
    const lo = (arr: PricePoint[], open: number) => Math.min(open, currentPrice, ...px(arr));

    const first =
      range.hours === Infinity ? (fullHistory[0]?.price ?? currentPrice) : priceAt(fullHistory, cutoff, currentPrice);
    const change = first > 0 ? ((currentPrice - first) / first) * 100 : 0;
    const price7dAgo = priceAt(fullHistory, ago7d, currentPrice);
    const change7d = price7dAgo > 0 ? ((currentPrice - price7dAgo) / price7dAgo) * 100 : 0;
    const price30dAgo = priceAt(fullHistory, ago30d, currentPrice);
    const change30d = price30dAgo > 0 ? ((currentPrice - price30dAgo) / price30dAgo) * 100 : 0;

    const price52wAgo = priceAt(fullHistory, ago52w, currentPrice);

    return {
      first,
      change,
      change7d,
      change30d,
      high: hi(filtered, first),
      low: lo(filtered, first),
      high30d: hi(f30d, price30dAgo),
      low30d: lo(f30d, price30dAgo),
      high52w: hi(f52w, price52wAgo),
      low52w: lo(f52w, price52wAgo),
    };
  }, [fullHistory, timeRange, currentPrice]);

  const dividendTier = character ? getDividendTier(ticker, rarityTiers, dividendTierOverrides) : 'none';
  const dividendRate = DIVIDEND_RATES[dividendTier] || 0;
  const cohort = userData?.holdingCohorts?.[ticker];
  // Loyalty-weighted estimate: matured shares at the top multiplier, each
  // pending lot at its own rung (0 while inside the 10-day hold).
  const weeklyDividend = dividendWeightedShares(cohort, Date.now()) * currentPrice * dividendRate;

  const positionValue = positionShares * currentPrice;
  const positionCost = avgCost * positionShares;
  const positionPL = positionValue - positionCost;
  const positionPLPct = positionCost > 0 ? (positionPL / positionCost) * 100 : 0;

  // Every crew, not the first: a character can belong to more than one (TOM is
  // in both Fist Gang and WTJC), and showing one of them silently hid the rest.
  const crews = !character?.isETF ? Object.values(CREWS).filter((c) => c.members.includes(ticker)) : [];
  const memberOfETFs = fundsContaining(CHARACTERS, ticker, character?.isETF);

  return {
    character,
    fullHistory,
    currentPrice,
    positionShares,
    shortPosition,
    avgCost,
    spread,
    bidPrice,
    askPrice,
    drip,
    handleToggleDrip,
    priceStats,
    dividendTier,
    dividendRate,
    weeklyDividend,
    positionValue,
    positionCost,
    positionPL,
    positionPLPct,
    crews,
    memberOfETFs,
  };
};
