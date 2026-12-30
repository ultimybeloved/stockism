import * as functions from 'firebase-functions/v1';
import { cf, requireAdmin } from '../shared/fnConfig';
import * as admin from 'firebase-admin';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
const db = admin.firestore();

import { CHARACTER_MAP } from '../shared/characters';
import { MAX_PRICE_CHANGE_PERCENT, MIN_TRADE_SHARES, MIN_EXIT_SHARES } from '../shared/constants';
import { liquidityFor, calculateMarginalImpact, washRuleRemainingMs, heavySellStamps } from '../shared/impact';
import { writeNotification } from '../shared/notifications';
import { applyDueIPOJumps, appendPriceHistory } from '../shared/marketData';
import { reportError } from '../shared/sentry';
import {
  heldOnExitGrid,
  lockedShares,
  floorExitShares,
  remainingShares,
  cohortAddUpdate,
  cohortRemoveUpdate,
} from '../shared/cohorts';
import { buildTradeCreditUpdates, recordTrade } from '../shared/tradeRecords';
import { round2 } from '../shared/money';
import { spreadFor } from '../shared/roster';
import { recordHeartbeat } from '../shared/activity';
import type { PricePoint, UserData } from '../shared/types';
import type { PreMarketOrder } from './preMarket';

/** What one run did, returned to the admin trigger and logged. */
interface OpenSummary {
  trigger: string;
  ipoJumps: number;
  pmFilled: number;
  pmFailed: number;
  pmExpired: number;
  stopLossFilled: number;
  stopLossSkipped: number;
}
// Same propagation executeTrade and limit fills use, so the auction moves
// related characters and parent ETFs the same way every other lane does.
import { computePriceUpdates } from '../trading/tradePricing';
import { pruneHistoryMap, appendTradeEntries } from '../trading/tradeState';
// The stop-loss sweep that runs on the opening prices this file computes.
import { runStopLossSweep } from './marketOpenStopLoss';
import { holdForDelayedOpen } from '../market/delayedOpenState';

// Most recent Thursday 20:30 UTC — the start of the current pre-market session.
// A manual re-run later in the same week still targets that session's orders;
// anything older is expired by the cleanup pass instead of filled.
const getSessionPreMarketStart = () => {
  const d = new Date();
  const day = d.getUTCDay();
  const utcMins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (!(day === 4 && utcMins >= 1230)) {
    const daysBack = (day - 4 + 7) % 7 || 7;
    d.setUTCDate(d.getUTCDate() - daysBack);
  }
  d.setUTCHours(20, 30, 0, 0);
  return d;
};

/**
 * Pre-market opening auction + stop-loss sweep + stranded-order cleanup.
 *
 * Runs Thursday 20:56 UTC — AFTER the order lock (20:55) and BEFORE the market
 * reopens (21:00) — so opening prices settle while the market is still halted
 * and never fight with live trades.
 *
 * Shared by the cron schedule and the admin-only manual trigger
 * (triggerMarketOpenOrders) for recovery if a run fails.
 *
 * Only one run at a time. Each fill is safe on its own (the order is re-read in
 * its transaction), but the opening price is not: a second run that starts
 * after the first has written it computes the open again from the moved price,
 * so the same demand pushes the stock twice. A repeated schedule delivery or
 * the admin retry pressed during a slow run did exactly that.
 */
const auctionLockRef = () => db.collection('botState').doc('openingAuction');
/** Longer than any caller's timeout (delayedOpenTick's 540s), so a crashed run frees it. */
const AUCTION_LEASE_MS = 10 * 60 * 1000;

export const runMarketOpenProcessing = async (trigger: string) => {
  const token = `${trigger}:${Date.now()}:${Math.random()}`;
  const got = await db.runTransaction(async (tx) => {
    const held = (await tx.get(auctionLockRef())).data();
    if (held && Date.now() - (held.at || 0) < AUCTION_LEASE_MS) return false;
    tx.set(auctionLockRef(), { token, at: Date.now() });
    return true;
  });
  if (!got) {
    logger.warn(`runMarketOpenProcessing(${trigger}): another run is in progress, skipped`);
    return { ...emptySummary(trigger), skipped: true };
  }
  try {
    return await openingRun(trigger);
  } finally {
    await db
      .runTransaction(async (tx) => {
        if ((await tx.get(auctionLockRef())).data()?.token === token) tx.delete(auctionLockRef());
      })
      .catch((err) => reportError(err, { where: 'runMarketOpenProcessing: release' }));
  }
};

const emptySummary = (trigger: string): OpenSummary => ({
  trigger,
  ipoJumps: 0,
  pmFilled: 0,
  pmFailed: 0,
  pmExpired: 0,
  stopLossFilled: 0,
  stopLossSkipped: 0,
});

const openingRun = async (trigger: string) => {
  const summary = emptySummary(trigger);
  const marketRef = db.collection('market').doc('current');

  // ── 1. Apply IPO jumps deferred by the halt ──────────────────────────────
  // The +15% jump must land before opening prices are computed, otherwise the
  // jump and the auction overwrite each other's prices.
  try {
    const jumped = await applyDueIPOJumps();
    summary.ipoJumps = jumped.length;
  } catch (err) {
    reportError(err, { where: 'runMarketOpenProcessing: IPO jumps' });
  }

  let marketSnap = await marketRef.get();
  if (!marketSnap.exists) return summary;

  const sessionStart = getSessionPreMarketStart();
  const currentPrices: Record<string, number> = marketSnap.data()!.prices || {};
  const launchedTickers: string[] = marketSnap.data()!.launchedTickers || [];

  // ── 2. Collect this session's pending pre-market orders ──────────────────
  const preMarketSnap = await db
    .collection('preMarketOrders')
    .where('status', '==', 'PENDING')
    .where('createdAt', '>=', Timestamp.fromDate(sessionStart))
    .get();

  logger.info(`runMarketOpenProcessing(${trigger}): ${preMarketSnap.size} pre-market orders in opening auction`);

  // The only reasons an order is genuinely unfillable. Anything else thrown out
  // of the fill transaction is infrastructure (contention, a dropped
  // connection), and burning a valid order on one of those is wrong: it leaves
  // the order PENDING instead, where triggerMarketOpenOrders can retry it.
  const FILL_REFUSALS = new Set([
    'User not found',
    'Account is banned',
    'Discord verification required',
    'Account is bankrupt or in debt',
    'Insufficient cash',
    'Insufficient shares',
    'Wash rule cooldown active on this ticker',
    'Short position open on this ticker',
  ]);

  const failOrder = async (doc: admin.firestore.QueryDocumentSnapshot, order: PreMarketOrder, reason: string) => {
    await doc.ref.update({
      status: 'FAILED',
      failReason: reason,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await writeNotification(order.userId, {
      type: 'trade',
      title: 'Market Open Order Failed',
      message: `Your ${order.action} of ${order.shares} $${order.ticker} could not be filled: ${reason}`,
      data: { ticker: order.ticker, orderId: doc.id },
    });
    summary.pmFailed++;
  };

  if (!preMarketSnap.empty) {
    // ── 3. Pass 1: pre-validate orders and compute fillable shares ─────────
    // Opening prices must only move on demand that can actually execute.
    // Orders that can't fill (no cash, banned, unlaunched IPO ticker) are
    // failed here and contribute nothing — no more phantom demand pumping
    // the open, and no free manipulation by queueing unaffordable buys.
    const orders = preMarketSnap.docs
      .map((doc) => ({ doc, order: doc.data() as PreMarketOrder & { createdAt?: Timestamp } }))
      .sort((a, b) => (a.order.createdAt?.toMillis?.() || 0) - (b.order.createdAt?.toMillis?.() || 0));

    const userCache = new Map<string, UserData | null>();
    for (const { order } of orders) {
      if (!userCache.has(order.userId)) {
        const snap = await db.collection('users').doc(order.userId).get();
        userCache.set(order.userId, snap.exists ? (snap.data() as UserData) : null);
      }
    }

    const cashAvail = new Map<string, number>(); // userId -> uncommitted cash across their buy orders
    const sharesAvail = new Map<string, number>(); // userId_ticker -> uncommitted shares across their sell orders
    const executable: { doc: admin.firestore.QueryDocumentSnapshot; order: PreMarketOrder; fillableShares: number }[] =
      [];

    for (const { doc, order } of orders) {
      const ud = userCache.get(order.userId);
      let failReason: string | null = null;
      if (!ud) failReason = 'User not found';
      else if (ud.isBanned) failReason = 'Account is banned';
      else if (ud.requiresDiscordLink && !ud.discordId) failReason = 'Discord verification required';
      else if (ud.isBankrupt || (ud.cash || 0) < 0) failReason = 'Account is bankrupt or in debt';
      else if (CHARACTER_MAP[order.ticker]?.ipoRequired && !launchedTickers.includes(order.ticker))
        failReason = 'Stock is still in IPO phase';
      // The two buys the fill below always refuses. Caught here as well, or their
      // demand still pushed the opening price.
      else if (order.action === 'buy' && washRuleRemainingMs(ud, order.ticker) > 0)
        failReason = 'Wash rule cooldown active on this ticker';
      else if (order.action === 'buy' && (ud.shorts?.[order.ticker]?.shares || 0) > 0)
        failReason = 'Short position open on this ticker';
      if (failReason) {
        await failOrder(doc, order, failReason);
        continue;
      }

      const basePrice = currentPrices[order.ticker] || CHARACTER_MAP[order.ticker]?.basePrice;
      if (!basePrice) {
        await failOrder(doc, order, 'No market price');
        continue;
      }

      // Buys sit on whole-cent share counts; sells go to six decimals, because a
      // position built out of dividends and partial fills has to be closable in
      // full. This used to round BOTH sides to cents and reject anything under
      // 0.01 shares, so a dust sell queued fine at 20:30 and came back
      // "Insufficient shares" at the auction, every time.
      const isSell = order.action === 'sell';
      const minFill = isSell ? MIN_EXIT_SHARES : MIN_TRADE_SHARES;
      let fillable = 0;
      if (!isSell) {
        if (!cashAvail.has(order.userId)) cashAvail.set(order.userId, ud!.cash || 0);
        const estAsk = basePrice * (1 + spreadFor(order.ticker) / 2);
        fillable = round2(Math.min(order.shares, Math.floor((cashAvail.get(order.userId)! / estAsk) * 100) / 100));
        if (fillable >= minFill) cashAvail.set(order.userId, cashAvail.get(order.userId)! - estAsk * fillable);
      } else {
        const key = `${order.userId}_${order.ticker}`;
        // Locked shares can't fill, so they can't push the price either.
        if (!sharesAvail.has(key))
          sharesAvail.set(key, (ud!.holdings?.[order.ticker] || 0) - lockedShares(ud!, order.ticker).total);
        fillable = floorExitShares(Math.max(0, Math.min(order.shares, sharesAvail.get(key)!)));
        if (fillable >= minFill) sharesAvail.set(key, sharesAvail.get(key)! - fillable);
      }
      if (fillable < minFill) {
        await failOrder(doc, order, order.action === 'buy' ? 'Insufficient cash' : 'Insufficient shares');
        continue;
      }
      executable.push({ doc, order, fillableShares: fillable });
    }

    // ── 4. Pass 2: one opening price per ticker from fillable demand ───────
    const byTicker: Record<string, { buys: number; sells: number }> = {};
    for (const e of executable) {
      if (!byTicker[e.order.ticker]) byTicker[e.order.ticker] = { buys: 0, sells: 0 };
      byTicker[e.order.ticker]![e.order.action === 'buy' ? 'buys' : 'sells'] += e.fillableShares;
    }

    // `pushSide` is the side whose demand moved the open, `pushShares` that
    // side's total and `movePct` how far it moved: each fill on that side books
    // its share of the move (see auctionHistory below).
    const auctionPrices: Record<
      string,
      {
        openingPrice: number;
        openingAsk: number;
        openingBid: number;
        pushSide: 'buy' | 'sell';
        pushShares: number;
        movePct: number;
      }
    > = {};
    const priceWrites: Record<string, number> = {};
    const auctionHistoryPoints: Record<string, PricePoint> = {};
    for (const [ticker, { buys, sells }] of Object.entries(byTicker)) {
      const basePrice = (currentPrices[ticker] || CHARACTER_MAP[ticker]?.basePrice)!;
      const netDemand = buys - sells;

      let openingPrice = basePrice;
      if (Math.abs(netDemand) >= 0.01) {
        const impact = calculateMarginalImpact(basePrice, Math.abs(netDemand), 0, liquidityFor(ticker));
        openingPrice =
          netDemand > 0
            ? Math.min(basePrice + impact, basePrice * (1 + MAX_PRICE_CHANGE_PERCENT))
            : Math.max(0.01, Math.max(basePrice - impact, basePrice * (1 - MAX_PRICE_CHANGE_PERCENT)));
      }
      openingPrice = round2(openingPrice);

      const spread = spreadFor(ticker);
      auctionPrices[ticker] = {
        openingPrice,
        openingAsk: round2(openingPrice * (1 + spread / 2)),
        openingBid: round2(openingPrice * (1 - spread / 2)),
        pushSide: netDemand > 0 ? 'buy' : 'sell',
        pushShares: netDemand > 0 ? buys : sells,
        movePct: Math.abs(openingPrice - basePrice) / basePrice,
      };

      if (openingPrice !== basePrice) {
        priceWrites[`prices.${ticker}`] = openingPrice;
        auctionHistoryPoints[ticker] = {
          timestamp: Date.now(),
          price: openingPrice,
          source: 'pre_market_auction',
        };
      }
    }
    // Trailing effects + parent-ETF propagation from each ticker the auction
    // moved. A ticker the auction priced itself keeps that price: the auction
    // IS its price discovery, and letting a sibling's trailing overwrite it
    // would undo the opening cross. So propagation only writes tickers the
    // auction did not price.
    const auctionTickers = new Set(Object.keys(byTicker));
    const working = { ...currentPrices };
    for (const t of auctionTickers) working[t] = auctionPrices[t]!.openingPrice;

    for (const t of auctionTickers) {
      const basePrice = currentPrices[t] || CHARACTER_MAP[t]?.basePrice;
      const { openingPrice } = auctionPrices[t]!;
      if (!basePrice || openingPrice === basePrice) continue;

      const moved = computePriceUpdates({
        ticker: t,
        currentPrice: basePrice,
        newPrice: openingPrice,
        prices: working,
      });
      for (const [movedTicker, price] of Object.entries(moved)) {
        if (auctionTickers.has(movedTicker)) continue;
        working[movedTicker] = price;
        priceWrites[`prices.${movedTicker}`] = price;
        auctionHistoryPoints[movedTicker] = {
          timestamp: Date.now(),
          price,
          source: 'pre_market_auction',
        };
      }
    }

    if (Object.keys(priceWrites).length > 0) {
      await marketRef.update(priceWrites);
      await appendPriceHistory(null, auctionHistoryPoints);
    }

    // ── 5. Execute fills at the opening price ──────────────────────────────
    // Fills always clamp to what the user can afford/holds (an auction has no
    // meaningful "all or nothing at an unknown price"); the notification says
    // how much filled. The transaction re-checks everything fresh.
    for (const { doc, order } of executable) {
      const prices = auctionPrices[order.ticker]!;
      const executionPrice = order.action === 'buy' ? prices.openingAsk : prices.openingBid;
      const userRef = db.collection('users').doc(order.userId);
      let fillShares = order.shares; // overwritten by the committed transaction result

      try {
        await db.runTransaction(async (transaction) => {
          // Re-read the order doc inside the transaction so we can mark it FILLED
          // atomically — prevents double-fills if the cron event delivers twice.
          const freshOrderSnap = await transaction.get(doc.ref);
          if (!freshOrderSnap.exists || freshOrderSnap.data()!.status !== 'PENDING') {
            throw new Error('Order already processed');
          }

          const userSnap = await transaction.get(userRef);
          if (!userSnap.exists) throw new Error('User not found');
          const ud = userSnap.data() as UserData;
          if (ud.isBanned) throw new Error('Account is banned');
          if (ud.requiresDiscordLink && !ud.discordId) throw new Error('Discord verification required');
          if (ud.isBankrupt || (ud.cash || 0) < 0) throw new Error('Account is bankrupt or in debt');
          // Wash rule, the same gate executeTrade and the limit sweep apply.
          // Reachable since the window went to 48h: a Wednesday dump is still
          // armed at Thursday's auction.
          if (order.action === 'buy' && washRuleRemainingMs(ud, order.ticker) > 0) {
            throw new Error('Wash rule cooldown active on this ticker');
          }

          // Long and short never mix: a short opened after the order was queued.
          if (order.action === 'buy' && (ud.shorts?.[order.ticker]?.shares || 0) > 0) {
            throw new Error('Short position open on this ticker');
          }

          // Local variable resets correctly on each transaction retry.
          let localFillShares = order.shares;

          // The player's 24h history with this fill on it, as every other lane
          // keeps: the fill's share of the opening move counts against the
          // daily allowance, and a heavy sell arms the wash rule. The auction
          // wrote none of it, so a dump at the open could be bought straight
          // back at 21:00.
          const auctionHistory = (shares: number) =>
            appendTradeEntries(
              pruneHistoryMap(ud.tickerTradeHistory || {}, Date.now()),
              order.ticker,
              order.action,
              {
                ts: Date.now(),
                shares,
                impact:
                  prices.pushSide === order.action && prices.pushShares > 0
                    ? prices.movePct * Math.min(1, shares / prices.pushShares)
                    : 0,
              },
              {},
            );

          if (order.action === 'buy') {
            const affordable = Math.floor(((ud.cash || 0) / executionPrice) * 100) / 100;
            localFillShares = round2(Math.min(localFillShares, affordable));
            if (localFillShares < MIN_TRADE_SHARES) throw new Error('Insufficient cash');

            const currentHoldings = ud.holdings?.[order.ticker] || 0;
            const currentCostBasis = ud.costBasis?.[order.ticker] || 0;
            const newHoldings = heldOnExitGrid(currentHoldings + localFillShares);
            const newCostBasis =
              currentHoldings > 0
                ? round2((currentCostBasis * currentHoldings + executionPrice * localFillShares) / newHoldings)
                : executionPrice;
            // Mission/stat credit — same fields executeTrade writes, so
            // pre-market fills count toward missions like regular trades.
            const { updates: creditUpdates } = buildTradeCreditUpdates({
              userData: ud,
              ticker: order.ticker,
              action: 'buy',
              shares: localFillShares,
              totalValue: executionPrice * localFillShares,
              executionPrice,
              marketPrice: prices.openingPrice,
              viaAuction: true,
            });
            transaction.update(userRef, {
              cash: FieldValue.increment(-executionPrice * localFillShares),
              [`holdings.${order.ticker}`]: newHoldings,
              [`costBasis.${order.ticker}`]: newCostBasis,
              [`lastBuyTime.${order.ticker}`]: Timestamp.now(),
              lastTradeTime: FieldValue.serverTimestamp(),
              tickerTradeHistory: auctionHistory(localFillShares),
              // Dividend/exit-loyalty lot ledger — same write executeTrade
              // makes. Without it these shares had no lot, and the next
              // dividend run restarted their 10-day clock from scratch.
              ...cohortAddUpdate(ud, order.ticker, localFillShares, Date.now(), !!CHARACTER_MAP[order.ticker]?.isETF),
              ...creditUpdates,
            });

            // Same trade record executeTrade writes, so the fill shows up in
            // the player's trade history and the market reports.
            const buyTotal = executionPrice * localFillShares;
            recordTrade(transaction, {
              uid: order.userId,
              ticker: order.ticker,
              action: 'buy',
              amount: localFillShares,
              price: executionPrice,
              totalValue: buyTotal,
              orderId: doc.id,
              cashBefore: ud.cash || 0,
              cashAfter: round2((ud.cash || 0) - buyTotal),
              source: 'premarket',
            });
          } else {
            // Clamp to sellable (holdings minus IPO/margin locks) — locks placed
            // after the order was queued must not be sellable at the auction.
            const userShares = ud.holdings?.[order.ticker] || 0;
            const lockedNow = lockedShares(ud, order.ticker).total;
            const sellableShares = Math.max(0, floorExitShares(userShares - lockedNow));
            localFillShares = floorExitShares(Math.min(localFillShares, sellableShares));
            if (localFillShares < MIN_EXIT_SHARES) throw new Error('Insufficient shares');

            const newHoldings = remainingShares(userShares, localFillShares);
            // Mission/stat credit — same fields executeTrade writes, so
            // pre-market fills count toward missions like regular trades.
            const { updates: creditUpdates } = buildTradeCreditUpdates({
              userData: ud,
              ticker: order.ticker,
              action: 'sell',
              shares: localFillShares,
              totalValue: executionPrice * localFillShares,
              executionPrice,
              marketPrice: prices.openingPrice,
              viaAuction: true,
            });
            const history = auctionHistory(localFillShares);
            const updates: Record<string, unknown> = {
              cash: FieldValue.increment(executionPrice * localFillShares),
              lastTradeTime: FieldValue.serverTimestamp(),
              tickerTradeHistory: history,
              ...heavySellStamps(history, order.ticker, 'sell', Date.now(), FieldValue.serverTimestamp()),
              // Dividend/exit-loyalty lot ledger — same write executeTrade makes.
              ...cohortRemoveUpdate(ud, order.ticker, localFillShares),
              ...creditUpdates,
            };
            if (!newHoldings) {
              updates[`holdings.${order.ticker}`] = FieldValue.delete();
              updates[`costBasis.${order.ticker}`] = FieldValue.delete();
              updates[`lowestWhileHolding.${order.ticker}`] = FieldValue.delete();
            } else {
              updates[`holdings.${order.ticker}`] = newHoldings;
            }
            transaction.update(userRef, updates);

            // Same trade record executeTrade writes, so the fill shows up in
            // the player's trade history and the market reports.
            const sellTotal = executionPrice * localFillShares;
            recordTrade(transaction, {
              uid: order.userId,
              ticker: order.ticker,
              action: 'sell',
              amount: localFillShares,
              price: executionPrice,
              totalValue: sellTotal,
              orderId: doc.id,
              cashBefore: ud.cash || 0,
              cashAfter: round2((ud.cash || 0) + sellTotal),
              source: 'premarket',
              before: ud,
            });
          }

          // Mark the order done atomically with the balance change.
          transaction.update(doc.ref, {
            status: localFillShares < order.shares ? 'PARTIALLY_FILLED' : 'FILLED',
            filledShares: localFillShares,
            executedPrice: executionPrice,
            executedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          fillShares = localFillShares;
        });

        const partialNote = fillShares < order.shares ? ` (filled ${fillShares} of ${order.shares})` : '';
        await writeNotification(order.userId, {
          type: 'trade',
          title: 'Market Open Order Filled',
          message: `Your ${order.action} of ${fillShares} $${order.ticker} executed at $${executionPrice.toFixed(2)} in the opening auction${partialNote}`,
          data: { ticker: order.ticker, orderId: doc.id, price: executionPrice },
        });
        summary.pmFilled++;
      } catch (err) {
        const message = (err as Error).message;
        if (FILL_REFUSALS.has(message)) {
          await failOrder(doc, order, message);
        } else if (message !== 'Order already processed') {
          // Left PENDING on purpose — see FILL_REFUSALS above.
          logger.error(`Opening auction: order ${doc.id} left pending — ${message}`);
          reportError(err, { where: 'runMarketOpenProcessing: fill', orderId: doc.id });
        }
      }
    }

    logger.info(`Opening auction complete: ${summary.pmFilled} filled, ${summary.pmFailed} failed`);

    // Re-fetch market snapshot so stop-loss checks use post-auction prices
    marketSnap = await marketRef.get();
  }

  // ── 6. Stop-loss sweep at opening prices ──────────────────────────────────
  // Its own module (marketOpenStopLoss.js) — a per-order liquidation is a
  // different mechanism from the batch auction above.
  await runStopLossSweep({
    marketRef,
    openingPrices: marketSnap.data()!.prices || {},
    summary,
  });

  // ── 7. Stranded-order cleanup ─────────────────────────────────────────────
  // Any PENDING pre-market order from a previous session can never fill —
  // expire it and tell the owner, so nothing sits in the queue forever.
  const staleSnap = await db
    .collection('preMarketOrders')
    .where('status', '==', 'PENDING')
    .where('createdAt', '<', Timestamp.fromDate(sessionStart))
    .get();
  for (const doc of staleSnap.docs) {
    const order = doc.data() as PreMarketOrder;
    await doc.ref.update({
      status: 'EXPIRED',
      failReason: 'Order missed its opening auction',
      updatedAt: FieldValue.serverTimestamp(),
    });
    await writeNotification(order.userId, {
      type: 'trade',
      title: 'Pre-Market Order Expired',
      message: `Your ${order.action} of ${order.shares} $${order.ticker} missed its opening auction and was canceled. No cash or shares were taken.`,
      data: { ticker: order.ticker, orderId: doc.id },
    });
    summary.pmExpired++;
  }

  logger.info('runMarketOpenProcessing complete:', JSON.stringify(summary));
  return summary;
};

export const processMarketOpenOrders = cf()
  .pubsub.schedule('56 20 * * 4')
  .timeZone('UTC')
  .onRun(async () => {
    try {
      if (await holdForDelayedOpen('processMarketOpenOrders')) return null;
      const summary = await runMarketOpenProcessing('schedule');
      // Stood down for a run that already holds the lock: that run did the work.
      if (!('skipped' in summary)) await recordHeartbeat('processMarketOpenOrders');
    } catch (err) {
      reportError(err, { where: 'processMarketOpenOrders' });
    }
    return null;
  });

// runMarketOpenProcessing is exported for the emulator end-to-end test
// (tests/emulator/preMarket.test.ts).

// Admin-only recovery: re-runs the same processing (idempotent — filled orders
// are skipped) if the scheduled run failed or was missed.
export const triggerMarketOpenOrders = cf().https.onCall(async (_data: unknown, context) => {
  requireAdmin(context, 'Admin only.');
  try {
    const summary = await runMarketOpenProcessing('manual');
    return { success: true, ...summary };
  } catch (err) {
    reportError(err, { where: 'triggerMarketOpenOrders' });
    throw new functions.https.HttpsError('internal', (err as Error).message);
  }
});
