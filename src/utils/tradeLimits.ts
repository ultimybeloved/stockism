// Pure trade-form math: rolling 24h per-ticker limits, dynamic bid/ask under
// impact, buying power, and max-shares for each action. Mirrors the backend.

import {
  MIN_PRICE,
  MIN_EXIT_SHARES,
  SHORT_MARGIN_REQUIREMENT,
  SHORT_CONCENTRATION_CAP,
  MAX_TRADES_PER_TICKER_24H,
  MAX_DAILY_IMPACT_PER_USER,
  MAX_SHORTS_BEFORE_COOLDOWN,
} from '../constants';
import {
  washRuleRemainingMs,
  shortAfterDumpRemainingMs,
  shortCooldownRemainingMs,
  blockTimeLeft,
  type BlockState,
} from '../rules/tradeBlocks';
import {
  calculatePortfolioValue,
  calculateTraderImpactDollars,
  calculatePriceImpactDollars,
  liquidityFor,
  maxTradeSharesFor,
  getBidAskPrices,
  calculateMarginStatus,
  getAccountAgeImpactFactor,
} from './calculations';
import { exitLoyaltyDiscount } from '../characters';
import type { Character } from '../characters';
import type {
  PriceHistory,
  PriceMap,
  ShareLock,
  ShortPosition,
  Ticker,
  TradeAction,
  TradeLogEntry,
  UserData,
} from '../types';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export const pruneAndSumTradeHistory = (entries: TradeLogEntry[] | null | undefined, now: number) => {
  const cutoff = now - TWENTY_FOUR_HOURS_MS;
  const recent = (entries || []).filter((e) => e.ts > cutoff);
  const totalShares = recent.reduce((sum, e) => sum + (e.shares || 0), 0);
  const totalImpact = recent.reduce((sum, e) => sum + (e.impact || 0), 0);
  // count = real trades only. Synthetic ETF trailing entries (shares: 0) feed the
  // impact cap but must NOT count toward the 10-trades-per-ticker cap.
  const realCount = recent.reduce((n, e) => n + ((e.shares || 0) > 0 ? 1 : 0), 0);
  return { recent, totalShares, totalImpact, count: realCount };
};

// Cumulative volume for this ticker+action from rolling 24h history
export const getCumulativeVolume = (
  userData: UserData | null | undefined,
  ticker: Ticker,
  act: TradeAction,
): number => {
  const history = userData?.tickerTradeHistory?.[ticker]?.[act] || [];
  return pruneAndSumTradeHistory(history, Date.now()).totalShares;
};

// Trade count for this ticker+action from rolling 24h history
export const getTradeCount = (userData: UserData | null | undefined, ticker: Ticker, act: TradeAction): number => {
  const history = userData?.tickerTradeHistory?.[ticker]?.[act] || [];
  return pruneAndSumTradeHistory(history, Date.now()).count;
};

// Dynamic bid/ask after the marginal impact of this order.
//
// TRADER impact, not the market move. These prices are what the player is
// quoted and what the affordability search below spends against, and the server
// charges them their own (uncapped, bounded) impact — see traderMarginalImpact.
// With the market number here, an oversized order was quoted cheaper than it
// would actually fill. calculatePriceImpactDollars stays the market-move number
// and is what the pre-market indicative open uses.
export const getDynamicPrices = (
  character: Pick<Character, 'ticker' | 'isETF'>,
  price: number,
  amt: number,
  act: TradeAction,
  userData: UserData | null | undefined,
) => {
  const liquidity = liquidityFor(character.ticker);
  const cumVol = getCumulativeVolume(userData, character.ticker, act);
  // New accounts move less, and long-held lots sell against a reduced impact:
  // the same two factors estimateTradeTotal and the server apply. Without them
  // this quote disagreed with the confirm screen one click later.
  const impact = calculateTraderImpactDollars(price, amt, liquidity, cumVol) * getAccountAgeImpactFactor(userData);

  if (act === 'buy' || act === 'cover') {
    return getBidAskPrices(price + impact, character.isETF);
  }
  const loyalty =
    act === 'sell' ? exitLoyaltyDiscount(userData?.holdingCohorts?.[character.ticker], amt, Date.now()) : 0;
  return getBidAskPrices(Math.max(MIN_PRICE, price - impact * (1 - loyalty)), character.isETF);
};

// Cash plus any available margin (margin only when includeMargin is true —
// the trade modal keeps it opt-in so Max defaults to cash)
export const getBuyingPower = (
  userCash: number,
  userData: UserData | null | undefined,
  prices: PriceMap | null | undefined,
  priceHistory?: PriceHistory,
  includeMargin = true,
): number => {
  let buyingPower = userCash;
  if (includeMargin && userData && prices) {
    const marginStatus = calculateMarginStatus(userData, prices, priceHistory);
    if (marginStatus.enabled && marginStatus.availableMargin > 0) {
      // Use the full available margin, matching what the backend allows. (This
      // was Math.min(cash, availableMargin) — a no-op under the old cash-based
      // model, but it throttled buying power once margin scaled with portfolio.)
      buyingPower += marginStatus.availableMargin;
    }
  }
  return buyingPower;
};

// Max shares available for this action, honoring trade-count caps, locks,
// buying power (buy), and short collateral limits.
//
// The order cap (maxTradeSharesFor: MAX_TRADE_SHARES x splitFactor) is applied once, here, for every action. Only the short
// branch used to carry the ceiling, so a large holder pressing Max on a sell or
// a well-funded buy handed the server an order it rejects out of hand.
export interface MaxSharesArgs {
  action: string;
  character: Pick<Character, 'ticker' | 'isETF'>;
  price: number;
  holdings?: number;
  shortPosition?: ShortPosition | null;
  userCash: number;
  userData?: UserData | null;
  prices?: PriceMap | null;
  priceHistory?: PriceHistory;
  includeMargin?: boolean;
}

export const getMaxShares = (args: MaxSharesArgs): number =>
  Math.min(maxSharesForAction(args), maxTradeSharesFor(args.character?.ticker));

const maxSharesForAction = ({
  action,
  character,
  price,
  holdings,
  shortPosition,
  userCash,
  userData,
  prices,
  priceHistory,
  includeMargin = true,
}: MaxSharesArgs): number => {
  const ticker = character.ticker;
  if (action === 'buy') {
    // Check trade count limit first
    if (getTradeCount(userData, ticker, 'buy') >= MAX_TRADES_PER_TICKER_24H) return 0;

    const buyingPower = getBuyingPower(userCash, userData, prices, priceHistory, includeMargin);
    if (buyingPower <= 0) return 0;
    // Binary search; the /0.5 just over-estimates the upper bound, which is safe.
    let low = 1,
      high = Math.floor(buyingPower / (price * 0.5)),
      maxAffordable = 0;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const { ask } = getDynamicPrices(character, price, mid, 'buy', userData);
      if (ask * mid <= buyingPower) {
        maxAffordable = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    // Fine-tune fractional: check if 0.1 increments beyond integer max fit
    let fractionalBonus = 0;
    for (let f = 1; f <= 9; f++) {
      const candidate = maxAffordable + f * 0.1;
      const { ask } = getDynamicPrices(character, price, candidate, 'buy', userData);
      if (ask * candidate <= buyingPower) fractionalBonus = f * 0.1;
      else break;
    }

    return Math.max(0, Math.round((maxAffordable + fractionalBonus) * 100) / 100);
  }
  if (action === 'sell') {
    if (getTradeCount(userData, ticker, 'sell') >= MAX_TRADES_PER_TICKER_24H) return 0;
    // Locked shares (IPO / margin holds) aren't sellable; mirror the server.
    return sellableShares(userData, ticker, holdings);
  }
  if (action === 'short') {
    if (getTradeCount(userData, ticker, 'short') >= MAX_TRADES_PER_TICKER_24H) return 0;

    // Max short is capped by portfolio equity (prevents leverage spiral)
    // Net worth: margin debt comes off, same as the server's computeShort.
    const portfolioEquity =
      userData && prices ? calculatePortfolioValue(userData, prices) - (userData.marginUsed || 0) : userCash;
    if (portfolioEquity <= 0) return 0;

    // Total short margin (existing + new) can't exceed portfolio equity
    const shorts = userData?.shorts || {};
    const existingShortMargin = Object.values(shorts).reduce(
      (sum, pos) => sum + (pos && pos.shares > 0 ? pos.margin || 0 : 0),
      0,
    );
    const availableForShorts = Math.max(0, portfolioEquity - existingShortMargin);
    if (availableForShorts <= 0) return 0;

    const marginPerShare = price * SHORT_MARGIN_REQUIREMENT;
    const maxByEquity = marginPerShare > 0 ? Math.floor((availableForShorts / marginPerShare) * 100) / 100 : 0;
    // v2: must also have enough cash for the margin deposit
    const maxByCash = marginPerShare > 0 ? Math.floor((userCash / marginPerShare) * 100) / 100 : 0;
    // Per-stock cap, same check as the server's computeShort.
    const existingTickerShares = shortPosition && shortPosition.shares > 0 ? shortPosition.shares : 0;
    const maxByConcentration =
      price > 0
        ? Math.floor(((portfolioEquity * SHORT_CONCENTRATION_CAP) / price - existingTickerShares) * 100) / 100
        : 0;
    return Math.max(0, Math.min(maxByEquity, maxByCash, maxByConcentration));
  }
  if (action === 'cover') {
    if (getTradeCount(userData, ticker, 'cover') >= MAX_TRADES_PER_TICKER_24H) return 0;
    return shortPosition?.shares || 0;
  }
  return 1;
};

// ── Blocks the server would throw, shown before the button is pressed ───────

const IMPACT_DIRECTION: Record<TradeAction, 'up' | 'down'> = { buy: 'up', cover: 'up', sell: 'down', short: 'down' };

/**
 * What's left of today's 10% move limit on this stock, in this action's
 * direction, as a fraction. Own trades only: the server also counts other
 * accounts on the same network, so it can be lower there, never higher.
 */
export const dailyImpactLeft = (
  userData: UserData | null | undefined,
  ticker: Ticker,
  act: TradeAction,
  now = Date.now(),
) => {
  const dir = IMPACT_DIRECTION[act];
  const history = userData?.tickerTradeHistory?.[ticker] || {};
  const used = (Object.keys(IMPACT_DIRECTION) as TradeAction[])
    .filter((a) => IMPACT_DIRECTION[a] === dir)
    .reduce((sum, a) => sum + pruneAndSumTradeHistory(history[a], now).totalImpact, 0);
  return Math.max(0, MAX_DAILY_IMPACT_PER_USER - used);
};

/** How far this one order moves the price, as a fraction: what the daily limit counts. */
const orderImpactPct = (
  userData: UserData | null | undefined,
  ticker: Ticker,
  price: number,
  amt: number,
  act: TradeAction,
) =>
  price > 0
    ? (calculatePriceImpactDollars(price, amt, liquidityFor(ticker), getCumulativeVolume(userData, ticker, act)) *
        getAccountAgeImpactFactor(userData)) /
      price
    : 0;

/**
 * The biggest buy or short (to the cent) that still fits in today's move limit.
 * Sells and covers are exits and are never limited.
 */
export const maxSharesInDailyLimit = (
  userData: UserData | null | undefined,
  ticker: Ticker,
  price: number,
  act: TradeAction,
  now = Date.now(),
) => {
  if (act !== 'buy' && act !== 'short') return Infinity;
  const left = dailyImpactLeft(userData, ticker, act, now) * 0.999; // stay clear of rounding at the edge
  let lo = 0;
  let hi = Math.round(maxTradeSharesFor(ticker) * 100);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (orderImpactPct(userData, ticker, price, mid / 100, act) <= left) lo = mid;
    else hi = mid - 1;
  }
  return lo / 100;
};

/**
 * Why the server would refuse a market buy or short right now, in its words,
 * or null. A limit buy inside the wash rule just waits, so `limit` says so.
 */
export const tradeBlockMessage = (
  userData: UserData | null | undefined,
  ticker: Ticker,
  act: TradeAction,
  price: number,
  { limit = false, now = Date.now() } = {},
): string | null => {
  const u = userData as BlockState | null | undefined;
  if (act === 'buy') {
    const ms = washRuleRemainingMs(u, ticker, now);
    if (ms > 0)
      return `Wash rule: you pushed $${ticker} down recently, so you can't buy it back for ${blockTimeLeft(ms)}.${
        limit ? ' A limit order will wait until then.' : ''
      }`;
  }
  if (act === 'short') {
    const dump = shortAfterDumpRemainingMs(u, ticker, now);
    if (dump > 0) return `You sold a lot of $${ticker} recently, so you can't short it for ${blockTimeLeft(dump)}.`;
    const wait = shortCooldownRemainingMs(u, ticker, now);
    if (wait > 0)
      return `You've opened ${MAX_SHORTS_BEFORE_COOLDOWN} shorts on $${ticker} in 8 hours. You can short it again in ${blockTimeLeft(wait)}.`;
  }
  if (!limit && (act === 'buy' || act === 'short') && maxSharesInDailyLimit(userData, ticker, price, act, now) < 0.01)
    return `You've used today's limit on how far you can move $${ticker} ${act === 'buy' ? 'up' : 'down'}. It frees up as your trades pass 24 hours old.`;
  return null;
};

// Snap a sell/cover size to the exit grid. Entries stay on whole cents; exits go
// to six decimals so a position built from dividends and partial fills can be
// closed in full. Mirror of MIN_EXIT_SHARES / EXIT_SHARE_DECIMALS in
// functions/src/shared/constants/ — the server rejects anything finer.
const EXIT_SHARE_STEP = 1 / MIN_EXIT_SHARES;
export const roundShares = (n: number, isExit?: boolean): number =>
  isExit ? Math.round(n * EXIT_SHARE_STEP) / EXIT_SHARE_STEP : Math.round(n * 100) / 100;

export const formatShares = (n: number | null | undefined): string => {
  if (!n) return '0';
  // Dust (dividend remainders, partial fills) all renders as "0.00" at two
  // decimals, which reads as owning nothing. Show what is actually there.
  if (Math.abs(n) < 0.01) return String(Math.round(n * 1e6) / 1e6);
  const rounded = Math.round(n * 100) / 100;
  const decimals = Number.isInteger(rounded) ? 0 : 2;
  return rounded.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
};

/**
 * Shares of `ticker` the player can't sell right now (IPO and margin holds).
 * Client mirror of the server's lockedShares (functions/src/shared/cohorts.ts).
 * A lock record stays on the user doc after it expires, so the `until` check
 * is what makes it count; reading `shares` alone shows long-dead locks.
 */
export const lockedSharesOf = (
  userData: Pick<UserData, 'ipoLockup' | 'marginLockup'> | null | undefined,
  ticker: string,
  now = Date.now(),
): number => {
  const active = (lock: ShareLock | undefined) => (lock && now < (lock.until || 0) ? lock.shares || 0 : 0);
  return active(userData?.ipoLockup?.[ticker]) + active(userData?.marginLockup?.[ticker]);
};

/** What can be sold now: the holding less any locked shares, on the exit grid as the server reads it. */
export const sellableShares = (
  userData: Pick<UserData, 'ipoLockup' | 'marginLockup'> | null | undefined,
  ticker: string,
  held: number | null | undefined,
  now = Date.now(),
): number => Math.max(0, roundShares((held || 0) - lockedSharesOf(userData, ticker, now), true));
