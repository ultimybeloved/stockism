// Limit-order matching engine. INTERNAL MODULE — not exported through
// functions/src/index.js, same pattern as tradeGuards/tradeActions.
//
// runLimitOrderCheck() is the whole order book sweep: it walks open orders, fills
// the ones whose trigger price has been crossed, moves the market price, and
// credits mission/stat progress for each fill. limitOrders.js owns the callable
// and the schedule that drive it; this file is just the engine.
//
// This file is the ORCHESTRATOR only — screening lives in limitOrderGuards.js,
// the fill math and writes in limitOrderFill.js, and the post-commit
// notification/feed/mission work in limitOrderEffects.js. Same layering as
// executeTrade. Keep the shape: read market -> loop orders -> screen -> one
// transaction per fill -> effects after it commits.
//
// npm run test:limitorders covers this — run it before and after any change.

import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { reportError } from '../shared/sentry';
import * as logger from 'firebase-functions/logger';
const db = admin.firestore();

import { ORDERS_PER_TICKER_PER_CYCLE, isWeeklyTradingHalt } from '../shared/constants';
import { isTickerPaused, evaluateCircuitBreaker, breakerCountUpdate } from '../shared/impact';
import { priceHistoryRef } from '../shared/marketData';
import {
  screenOrder,
  screenUser,
  isTickerHalted,
  triggerMet,
  assertOrderStillActive,
  assertUserEligible,
  assertWashRule,
  assertHoldPeriod,
  assertNoOppositePosition,
  assertLimitStillMet,
  assertTradeLimit,
  resolveFillShares,
  shrinkBuyToCash,
  readActionHistory,
} from './limitOrderGuards';
import { marketMoveFactor } from '../shared/marketMove';
import { computeImpact, applyBuyFill, applySellFill, markOrderFilled, buyAskPrice } from './limitOrderFill';
import { notifyCanceled, notifyExpired, publishFill } from './limitOrderEffects';
import { readOrderNetwork, networkImpactSpent, assertNetworkSlot, writeNetworkFill } from './orderNetwork';
import type { FillCtx } from './limitOrderFill';
import type { LimitOrder, PricePoint, UserData } from '../shared/types';

// A failure inside the transaction either kills the order or defers it to the
// next cycle. These are the ones the user cannot recover from by waiting;
// everything else (locked shares, price drifted back out of range, a losing
// race, too many accounts trading from the order's connection this hour) is a
// deferral, because the order is still perfectly valid.
const CANCEL_ON = [
  'User not found',
  'User is bankrupt',
  'Insufficient cash',
  'Insufficient shares',
  'Trade limit reached',
  'Cover your short',
];

const closeOrder = (orderId: string, fields: Record<string, unknown>) =>
  db
    .collection('limitOrders')
    .doc(orderId)
    .update({
      ...fields,
      updatedAt: FieldValue.serverTimestamp(),
    });

/**
 * Fill one order inside a transaction. Returns what the post-commit effects
 * need. Throws to cancel or defer — see CANCEL_ON.
 */
const fillOrder = async (
  transaction: admin.firestore.Transaction,
  {
    order,
    orderId,
    marketRef,
    now,
    currentPrice,
    priceHistory,
    marketMove,
  }: {
    order: LimitOrder;
    orderId: string;
    marketRef: admin.firestore.DocumentReference;
    now: number;
    currentPrice: number;
    priceHistory: Record<string, PricePoint[] | undefined>;
    marketMove: number;
  },
) => {
  const orderRef = db.collection('limitOrders').doc(orderId);
  const userRef = db.collection('users').doc(order.userId);

  // All reads first.
  const freshOrderSnap = await transaction.get(orderRef);
  const userSnap = await transaction.get(userRef);
  const freshMarketSnap = await transaction.get(marketRef);
  // The connection that placed the order: its shared allowance and account slots.
  const net = await readOrderNetwork(transaction, orderId);

  const totalShares = order.shares;
  const { freshFilled, fillShares: requestedShares } = assertOrderStillActive(freshOrderSnap, totalShares);
  if (!userSnap.exists) throw new Error('User not found');
  if (!freshMarketSnap.exists) throw new Error('Market data not found');

  const userData = userSnap.data() as UserData;
  // The whole map, not just this ticker: the fill propagates into related
  // characters and parent ETFs, and needs their prices to do it.
  const freshPrices: Record<string, number> = freshMarketSnap.data()!.prices || {};
  const freshPrice = freshPrices[order.ticker] || currentPrice;

  // Re-checked per fill: a sweep takes a while, and a halt, the 13:00 Thursday
  // close or a breaker pause that starts during it used to be ignored for the
  // rest of the sweep. Not in CANCEL_ON, so the order waits for the next one.
  const freshMarket = freshMarketSnap.data()!;
  if (
    freshMarket.marketHalted ||
    isWeeklyTradingHalt() ||
    isTickerPaused(freshMarket.haltedTickers, order.ticker, now)
  ) {
    throw new Error('Market halted, order deferred');
  }

  assertLimitStillMet(order, freshPrice);
  assertUserEligible(userData);

  // STOP_LOSS executes as a sell — normalize for validation and execution.
  const effectiveType = order.type === 'STOP_LOSS' ? 'SELL' : order.type;
  // Tags the trade record so the player can see why it happened.
  const fillSource = order.type === 'STOP_LOSS' ? 'stop_loss' : 'limit';
  const action = effectiveType.toLowerCase();
  assertWashRule(userData, order.ticker, action, now);
  assertHoldPeriod(userData, order.ticker, action, now);
  assertNoOppositePosition(userData, order.ticker, action);
  assertNetworkSlot(net, order.userId, action, now);

  let fillShares = resolveFillShares({ effectiveType, order, userData, freshPrice, fillShares: requestedShares });

  const { totalShares: cumVolume, count: tradeCount } = readActionHistory(
    userData.tickerTradeHistory || {},
    order.ticker,
    action,
    now,
  );
  assertTradeLimit(tradeCount, action, order.ticker);

  const impactFor = (shares: number) =>
    computeImpact({
      userData,
      ticker: order.ticker,
      action,
      freshPrice,
      fillShares: shares,
      cumVolume,
      now,
      networkSpent: networkImpactSpent(net, order.ticker, action, now),
    });
  if (effectiveType === 'BUY' && order.allowPartialFills) {
    fillShares = shrinkBuyToCash(userData.cash || 0, fillShares, (shares) =>
      buyAskPrice(freshPrice, impactFor(shares).traderImpact, order.ticker),
    );
  }
  const { effectiveImpact, traderImpact, impactPercent } = impactFor(fillShares);

  const ctx: FillCtx = {
    order,
    orderId,
    userRef,
    marketRef,
    userData,
    freshPrice,
    freshPrices,
    fillShares,
    now,
    effectiveImpact,
    traderImpact,
    impactPercent,
    fillSource,
    marketMove,
  };
  const { executedPrice, tradeValue, historyEntry, trailingEntries, priceUpdates } =
    effectiveType === 'BUY' ? applyBuyFill(transaction, ctx) : applySellFill(transaction, ctx);

  // Circuit breaker, same check executeTrade runs on every price it moves. Only
  // the player-trade lane used to trip it, so a run of limit fills could take a
  // stock down more than 10% with no pause. The fill itself still completes.
  const breakerCounts = freshMarket.breakerCounts || {};
  const breakerUpdates: Record<string, unknown> = {};
  for (const [movedTicker, movedPrice] of Object.entries(priceUpdates)) {
    const halt = evaluateCircuitBreaker({
      priceHistory,
      ticker: movedTicker,
      newPrice: movedPrice,
      breakerCounts,
      now,
    });
    if (!halt) continue;
    breakerUpdates[`haltedTickers.${movedTicker}`] = halt;
    breakerUpdates[`breakerCounts.${movedTicker}`] = breakerCountUpdate(breakerCounts, movedTicker, now);
    logger.warn(`Circuit breaker tripped on ${movedTicker} by a limit fill: ${halt.reason}`);
  }
  if (Object.keys(breakerUpdates).length) transaction.update(marketRef, breakerUpdates);

  writeNetworkFill(transaction, net, {
    ticker: order.ticker,
    action,
    entry: historyEntry,
    trailingEntries,
    uid: order.userId,
    now,
  });

  markOrderFilled(transaction, orderRef, {
    freshFilled,
    fillShares,
    totalShares,
    allowPartialFills: order.allowPartialFills,
    executedPrice,
  });

  return {
    fillShares,
    executedPrice,
    tradeValue,
  };
};

/**
 * Check and Execute Limit Orders
 * Runs every 15 minutes to check if any pending limit orders should execute
 */
export const runLimitOrderCheck = async () => {
  try {
    logger.info('Checking limit orders...');
    const startTime = Date.now();

    const marketRef = db.collection('market').doc('current');
    const marketSnap = await marketRef.get();
    if (!marketSnap.exists) {
      logger.error('Market data not found');
      return { success: false, error: 'Market data missing' };
    }

    const marketData = marketSnap.data()!;
    if (marketData.marketHalted) {
      logger.info('Skipping limit order check — emergency halt active');
      return { success: true, skipped: true, reason: 'emergency_halt' };
    }

    const prices: Record<string, number> = marketData.prices || {};
    const haltedTickersMap = marketData.haltedTickers || {};
    // Read once per sweep for the circuit-breaker check. The breaker compares
    // against the last price before its 5-minute window, which this sweep's own
    // fills don't change.
    const histSnap = await priceHistoryRef().get();
    const priceHistory = histSnap.exists ? histSnap.data() || {} : {};
    const launchedTickers = marketData.launchedTickers || [];

    const ordersSnapshot = await db
      .collection('limitOrders')
      .where('status', 'in', ['PENDING', 'PARTIALLY_FILLED'])
      .get();
    logger.info(`Found ${ordersSnapshot.size} pending limit orders`);

    let executed = 0;
    let canceled = 0;
    let expired = 0;
    const now = Date.now();
    const tickerExecutionCount: Record<string, number> = {};
    // Order owners read this sweep, for the pre-fill screen only (a fill
    // re-reads its player inside the transaction).
    const sweepUsers = new Map<string, UserData | null>();

    for (const orderDoc of ordersSnapshot.docs) {
      try {
        const order = orderDoc.data() as LimitOrder;
        const orderId = orderDoc.id;

        const orderVerdict = screenOrder(order, { now, launchedTickers });
        if (orderVerdict) {
          await closeOrder(
            orderId,
            orderVerdict.status === 'EXPIRED'
              ? { status: 'EXPIRED' }
              : { status: 'CANCELED', cancelReason: orderVerdict.reason },
          );
          if (orderVerdict.status === 'EXPIRED') {
            logger.info(`Expired order ${orderId}`);
            await notifyExpired(order, orderId);
            expired++;
          } else {
            await notifyCanceled(order, orderId, orderVerdict.reason!);
            canceled++;
          }
          continue;
        }

        const currentPrice = prices[order.ticker];
        if (!currentPrice) {
          logger.info(`No price data for ${order.ticker}, skipping order ${orderId}`);
          continue;
        }
        if (isTickerHalted(haltedTickersMap, order.ticker)) continue;
        if (!triggerMet(order, currentPrice)) continue;

        // The owner is only looked at once their order could fill, and once per
        // sweep. This read used to come first, so every open order cost an
        // account read every 15 minutes however far its price was. An order
        // from a banned or bankrupt account still never fills: it is canceled
        // here the moment its price is reached.
        if (!sweepUsers.has(order.userId)) {
          const orderUserDoc = await db.collection('users').doc(order.userId).get();
          sweepUsers.set(order.userId, orderUserDoc.exists ? (orderUserDoc.data() as UserData) : null);
        }
        const orderUser = sweepUsers.get(order.userId);
        const userVerdict = orderUser ? screenUser(orderUser) : null;
        if (userVerdict) {
          await closeOrder(orderId, { status: 'CANCELED', cancelReason: userVerdict.reason });
          logger.info(`Cancelled order ${orderId}: ${userVerdict.log}`);
          await notifyCanceled(order, orderId, userVerdict.reason!);
          canceled++;
          continue;
        }

        const tickerCount = tickerExecutionCount[order.ticker] || 0;
        if (tickerCount >= ORDERS_PER_TICKER_PER_CYCLE) {
          logger.info(`Throttled order ${orderId}: ${order.ticker} already had ${tickerCount} executions this cycle`);
          continue; // Will be picked up in the next sweep (every 15 minutes)
        }

        logger.info(
          `Order ${orderId} should execute: ${order.type} ${order.shares} ${order.ticker} @ $${order.limitPrice} (current: $${currentPrice})`,
        );

        let fill;
        try {
          // Read before the transaction, never inside it (cached; shared/marketMove.ts).
          const marketMove = await marketMoveFactor(order.userId);
          fill = await db.runTransaction((transaction) =>
            fillOrder(transaction, { order, orderId, marketRef, now, currentPrice, priceHistory, marketMove }),
          );
        } catch (transactionError) {
          const msg = (transactionError as Error).message || '';
          if (CANCEL_ON.some((reason) => msg.includes(reason))) {
            logger.info(`Canceling order ${orderId}: ${msg}`);
            await closeOrder(orderId, { status: 'CANCELED', cancelReason: msg });
            await notifyCanceled(order, orderId, msg);
            canceled++;
          } else {
            logger.info(`Order ${orderId} deferred (will retry): ${msg}`);
          }
          continue;
        }

        tickerExecutionCount[order.ticker] = tickerCount + 1;
        await publishFill(order, orderId, fill);
        executed++;
      } catch (error) {
        logger.error(`Error processing order ${orderDoc.id}:`, error);
      }
    }

    const result = {
      success: true,
      totalOrders: ordersSnapshot.size,
      executed,
      canceled,
      expired,
      elapsedSeconds: ((Date.now() - startTime) / 1000).toFixed(2),
    };
    logger.info('Limit order check complete:', result);
    return result;
  } catch (error) {
    reportError(error, { where: 'runLimitOrderCheck' });
    return { success: false, error: (error as Error).message };
  }
};
