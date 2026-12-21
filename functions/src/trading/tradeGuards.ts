// Pre-trade validation and anti-abuse gates for executeTrade. Every function
// here either passes silently or throws an HttpsError that aborts the trade.
// Internal module — required by trading.js, not exported through index.js.
import { oppositePositionError } from '../shared/oppositePosition';
import * as functions from 'firebase-functions/v1';
import * as admin from 'firebase-admin';
import { Timestamp } from 'firebase-admin/firestore';
const db = admin.firestore();
import { CHARACTER_MAP } from '../shared/characters';
import { ownEntry } from '../shared/lookup';
import { washRuleRemainingMs, shortAfterDumpRemainingMs, maxTradeSharesFor, stampMs } from '../shared/impact';
import type { UserData } from '../shared/types';

/** A Timestamp or epoch ms, as the throttle stamps are stored. */
type Stamp = Timestamp | number;
import {
  isWeeklyTradingHalt,
  MAX_TRADES_PER_TICKER_24H,
  MAX_ACCOUNTS_PER_IP,
  IP_ACCOUNT_CAP_ENABLED,
  ADMIN_UID,
  TICKER_COOLDOWN_MS,
  TRADE_COOLDOWN_MS,
  MAX_TRADES_PER_TICKER_HOUR,
  TRADE_BURST_LIMIT,
  TRADE_BURST_WINDOW_MS,
  TRADE_RECORD_ACTIONS,
  MIN_TRADE_SHARES,
  MIN_EXIT_SHARES,
  TRADE_SHARE_DECIMALS,
  chapterReviewHaltMsg,
} from '../shared/constants';

// Validate inputs - finite, bounded, sane share size — and reject trades during
// the weekly halt window. Entries are held to whole-cent share counts; exits are
// not, because holdings pick up fractional remainders from dividends and partial
// fills and the player has to be able to sell every last speck of them.
export function validateTradeInput(data: { ticker?: unknown; action?: unknown; amount?: unknown }) {
  const { ticker, action, amount } = (data || {}) as { ticker: string; action: string; amount: number };
  const isExit = action === 'sell' || action === 'cover';
  const maxShares = maxTradeSharesFor(ticker);

  // Unknown tickers stop here: the order-book query that runs next refuses a
  // long string with a raw error instead of a clean 'invalid-argument'.
  if (!ownEntry(CHARACTER_MAP, ticker)) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid ticker.');
  }
  if (
    !action ||
    !Number.isFinite(amount) ||
    amount > maxShares ||
    amount < (isExit ? MIN_EXIT_SHARES : MIN_TRADE_SHARES)
  ) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      isExit
        ? `Invalid trade parameters. Shares must be between ${MIN_EXIT_SHARES} and ${maxShares.toLocaleString('en-US')}.`
        : `Invalid trade parameters. Shares must be between ${MIN_TRADE_SHARES} and ${maxShares.toLocaleString('en-US')} (max ${TRADE_SHARE_DECIMALS} decimal places).`,
    );
  }

  const entryStep = 10 ** TRADE_SHARE_DECIMALS;
  if (!isExit && Math.round(amount * entryStep) / entryStep !== amount) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      `Invalid trade parameters. Shares must be between ${MIN_TRADE_SHARES} and ${maxShares.toLocaleString('en-US')} (max ${TRADE_SHARE_DECIMALS} decimal places).`,
    );
  }

  if (!['buy', 'sell', 'short', 'cover'].includes(action)) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'Invalid trade action. Must be: buy, sell, short, or cover.',
    );
  }

  if (isWeeklyTradingHalt()) {
    throw new functions.https.HttpsError('failed-precondition', chapterReviewHaltMsg());
  }

  return { ticker, action, amount };
}

// Anti-manipulation: Block shorting if user has a live SELL or STOP_LOSS limit
// order on the same ticker. PARTIALLY_FILLED orders are still live and count.
// (Type is filtered in code — a second 'in' clause isn't allowed in one query.)
export async function assertNoLiveSellOrders(uid: string, ticker: string, action: string) {
  if (action !== 'short') return;

  const liveOrders = await db
    .collection('limitOrders')
    .where('userId', '==', uid)
    .where('ticker', '==', ticker)
    .where('status', 'in', ['PENDING', 'PARTIALLY_FILLED'])
    .get();
  const hasLiveSell = liveOrders.docs.some((d) => ['SELL', 'STOP_LOSS'].includes(d.data().type));

  if (hasLiveSell) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      'Cannot short while you have a pending sell order on this stock.',
    );
  }
}

// Market-level gates: unlaunched IPO tickers, emergency admin halt, and
// per-ticker circuit breakers.
export function assertMarketTradable(marketData: admin.firestore.DocumentData, ticker: string) {
  const launchedTickers: string[] = marketData.launchedTickers || [];
  const charMeta = CHARACTER_MAP[ticker];
  if (charMeta?.ipoRequired && !launchedTickers.includes(ticker)) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      `${ticker} is in IPO phase. Use the IPO panel to purchase shares.`,
    );
  }

  if (marketData.marketHalted) {
    throw new functions.https.HttpsError('failed-precondition', marketData.haltReason || 'Market is currently halted.');
  }

  const haltedTickers = marketData.haltedTickers || {};
  if (haltedTickers[ticker]) {
    const halt = haltedTickers[ticker];
    if (halt.resumeAt && Date.now() < halt.resumeAt) {
      const resumeIn = Math.ceil((halt.resumeAt - Date.now()) / 60000);
      throw new functions.https.HttpsError(
        'failed-precondition',
        `$${ticker} trading is halted (circuit breaker). Resumes in ~${resumeIn} min. ${halt.reason || ''}`,
      );
    }
  }
}

// Bankrupt users may sell/cover to exit positions, but can't open new ones.
export function assertUserCanTrade(userData: UserData, action: string) {
  if (userData.isBankrupt || (userData.cash || 0) < 0) {
    if (action === 'buy' || action === 'short') {
      throw new functions.https.HttpsError('failed-precondition', 'Account is bankrupt. Use bailout to reset.');
    }
  }
}

// No long and short in the same stock.
export function assertNoOppositePosition(userData: UserData, ticker: string, action: string) {
  const error = oppositePositionError(userData, ticker, action);
  if (error) throw new functions.https.HttpsError('failed-precondition', error);
}

// Hard per-IP cap: at most MAX_ACCOUNTS_PER_IP distinct accounts may buy/short from
// one IP per hour (admin exempt; sell/cover always allowed so users can exit).
export function assertIpAccountCap({
  ip,
  uid,
  action,
  ipRecentTraders,
  now,
}: {
  ip: string;
  uid: string;
  action: string;
  ipRecentTraders: Record<string, unknown>;
  now: number;
}) {
  if (IP_ACCOUNT_CAP_ENABLED && ip !== 'unknown' && uid !== ADMIN_UID && (action === 'buy' || action === 'short')) {
    const ONE_HOUR_MS = 60 * 60 * 1000;
    const recentTraderUids = new Set(
      Object.entries(ipRecentTraders)
        .filter(([, ts]) => now - (typeof ts === 'number' ? ts : 0) < ONE_HOUR_MS)
        .map(([u]) => u),
    );
    recentTraderUids.add(uid);
    if (recentTraderUids.size > MAX_ACCOUNTS_PER_IP) {
      throw new functions.https.HttpsError(
        'permission-denied',
        'Too many accounts trading from this network. Trading is limited per network.',
      );
    }
  }
}

// Global 3-second cooldown between trades, plus the 10-second same-ticker
// cooldown on position-opening actions.
export function assertCooldowns(
  userData: UserData,
  ticker: string,
  action: string,
  now: number,
  { skipTradeCooldown = false }: { skipTradeCooldown?: boolean } = {},
) {
  const lastTradeTime = userData.lastTradeTime as Stamp | undefined;
  if (lastTradeTime && !skipTradeCooldown) {
    const lastTradeMs = stampMs(lastTradeTime);
    const timeSinceLastTrade = now - lastTradeMs;

    if (timeSinceLastTrade < TRADE_COOLDOWN_MS) {
      const remainingMs = TRADE_COOLDOWN_MS - timeSinceLastTrade;
      throw new functions.https.HttpsError(
        'failed-precondition',
        `Trade cooldown: ${Math.ceil(remainingMs / 1000)}s remaining`,
      );
    }
  }

  // Wash rule: no buying back a stock you just pushed down. Armed by the sell
  // or short that took your 24h down-impact past the trigger (see tradeState),
  // and it only ever blocks BUYS — covering is an exit, and an exit is never
  // blocked. See WASH_RULE_* in constants.js for why this exists.
  if (action === 'buy') {
    const remainingMs = washRuleRemainingMs(userData, ticker, now);
    if (remainingMs > 0) {
      const hrs = Math.floor(remainingMs / 3600000);
      const mins = Math.ceil((remainingMs % 3600000) / 60000);
      throw new functions.https.HttpsError(
        'failed-precondition',
        `Wash rule: you pushed $${ticker} down recently, so you can't buy it back yet. ` +
          `${hrs > 0 ? `${hrs}h ` : ''}${mins}m remaining.`,
      );
    }
  }

  // No shorting a stock you just dumped: the other half of a raid. Armed by a
  // heavy sell (or a tight downward cluster you were in); see
  // shortAfterDumpRemainingMs in helpers.js.
  if (action === 'short') {
    const remainingMs = shortAfterDumpRemainingMs(userData, ticker, now);
    if (remainingMs > 0) {
      const hrs = Math.floor(remainingMs / 3600000);
      const mins = Math.ceil((remainingMs % 3600000) / 60000);
      throw new functions.https.HttpsError(
        'failed-precondition',
        `You sold a lot of $${ticker} recently, so you can't short it yet. ` +
          `${hrs > 0 ? `${hrs}h ` : ''}${mins}m remaining.`,
      );
    }
  }

  if (action === 'buy' || action === 'short') {
    const lastTickerTradeTime = (userData.lastTickerTradeTime as Record<string, Stamp> | undefined)?.[ticker];
    if (lastTickerTradeTime) {
      const lastTickerMs = stampMs(lastTickerTradeTime);
      const timeSinceTickerTrade = now - lastTickerMs;
      if (timeSinceTickerTrade < TICKER_COOLDOWN_MS) {
        const remainingMs = TICKER_COOLDOWN_MS - timeSinceTickerTrade;
        throw new functions.https.HttpsError(
          'failed-precondition',
          `Same-stock cooldown: ${Math.ceil(remainingMs / 1000)}s remaining`,
        );
      }
    }
  }
}

// Counts only trades the player placed by hand.
//
// The trades collection also holds automated fills (limit orders, stop losses,
// the pre-market auction — all tagged with `source`), dividend payouts and
// forced margin closes. None of those are someone hammering the buy button, and
// counting them would lock a player out of a ticker because their own stop loss
// fired. Fills are still bounded by the 24h per-ticker cap and the daily
// price-impact cap, which they check for themselves at fill time.
function countManualTrades(
  snap: admin.firestore.QuerySnapshot,
  action: string | null = null,
  sinceMs: number | null = null,
) {
  return snap.docs.filter((d) => {
    const t = d.data();
    if (t.source) return false;
    if (!TRADE_RECORD_ACTIONS.has(t.action)) return false;
    if (sinceMs !== null && !(stampMs(t.timestamp) > sinceMs)) return false;
    return action ? t.action === action : true;
  }).length;
}

// Trade velocity: hourly cap and 5-minute burst limit per ticker. Only
// rate-limits position-opening actions (buy/short) — closing positions
// (sell/cover) should never be blocked. Plain (non-transactional) queries.
export async function assertVelocityLimits(uid: string, ticker: string, action: string, now: number) {
  if (action !== 'buy' && action !== 'short') return;

  const ONE_HOUR_MS = 60 * 60 * 1000;
  const oneHourAgo = new Date(now - ONE_HOUR_MS);
  const recentTickerTradesSnap = await db
    .collection('trades')
    .where('uid', '==', uid)
    .where('ticker', '==', ticker)
    .where('timestamp', '>', oneHourAgo)
    .get();

  const tradesInLastHour = countManualTrades(recentTickerTradesSnap);

  if (tradesInLastHour >= MAX_TRADES_PER_TICKER_HOUR) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      `Trade velocity limit: You've traded ${ticker} ${tradesInLastHour} times in the last hour.`,
    );
  }

  // The burst window sits inside the hour just read, so it is counted from the
  // same results instead of a second query.
  const burstCount = countManualTrades(recentTickerTradesSnap, action, now - TRADE_BURST_WINDOW_MS);

  if (burstCount >= TRADE_BURST_LIMIT) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      `Slow down: Max ${TRADE_BURST_LIMIT} ${action === 'buy' ? 'buys' : 'shorts'} per ticker every 5 minutes.`,
    );
  }
}

// Rolling 24h cap on trades per ticker per action.
export function assertTradeCapNotHit(tradeCount: number, action: string, ticker: string) {
  if (tradeCount >= MAX_TRADES_PER_TICKER_24H) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      `You've hit the limit of ${MAX_TRADES_PER_TICKER_24H} ${action}s on ${ticker}. This resets on a rolling 24h basis.`,
    );
  }
}
