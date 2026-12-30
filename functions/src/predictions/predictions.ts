import { oppositePositionError } from '../shared/oppositePosition';
import * as functions from 'firebase-functions/v1';
import { cf, requireAppCheck } from '../shared/fnConfig';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
const db = admin.firestore();
import { CHARACTERS } from '../shared/characters';
import { isWeeklyTradingHalt, chapterReviewHaltMsg, IPO_PRICE_JUMP, IPO_SELL_LOCKUP_MS } from '../shared/constants';
import { checkBanned, checkDiscordWall } from '../shared/accountGuards';
import { sendDiscordMessage, pxe } from '../shared/discordApi';
import { getTotalInvested, predictionFlowUpdate } from '../shared/equity';
import { writeNotification } from '../shared/notifications';
import { reportError } from '../shared/sentry';
import { applyDueIPOJumps, appendPriceHistory } from '../shared/marketData';
import { touchLastActive, recordHeartbeat } from '../shared/activity';
import { recordLedger } from '../shared/ledger';
import { cohortAddUpdate, heldOnExitGrid } from '../shared/cohorts';
import { sideGameRoom } from '../shared/rules/equity';
import { getLadderWithdrawable } from '../shared/ladderMath';
import { getWeekId } from '../shared/tradeRecords';

export const placeBet = cf().https.onCall(async (data, context) => {
  requireAppCheck(context);
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Must be logged in.');
  }

  const uid = context.auth.uid;
  touchLastActive(uid, 'predictions');
  const { predictionId, option, amount } = data || {};

  if (!predictionId || !option || !amount || !Number.isFinite(amount) || amount <= 0) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid bet data.');
  }

  // Weekly bets close with the market. Event shares and IPO shares have always
  // checked this; the cash-bet lane never did, so betting stayed open all the
  // way through chapter review.
  if (isWeeklyTradingHalt()) {
    throw new functions.https.HttpsError('failed-precondition', chapterReviewHaltMsg());
  }

  const userRef = db.collection('users').doc(uid);
  const predictionsRef = db.collection('predictions').doc('current');
  const marketRef = db.collection('market').doc('current');
  const ladderRef = db.collection('ladderGameUsers').doc(uid);

  return db.runTransaction(async (transaction) => {
    const [userDoc, predictionsDoc, marketDoc, ladderDoc] = await Promise.all([
      transaction.get(userRef),
      transaction.get(predictionsRef),
      transaction.get(marketRef),
      transaction.get(ladderRef),
    ]);

    if (!userDoc.exists) throw new functions.https.HttpsError('not-found', 'User not found.');
    if (!predictionsDoc.exists) throw new functions.https.HttpsError('not-found', 'Predictions not found.');

    const userData = userDoc.data()!;
    checkBanned(userData);
    checkDiscordWall(userData);
    // Admin emergency halt, checked inside the transaction like the event
    // markets do so a halt landing mid-bet still stops it.
    if (marketDoc.exists && marketDoc.data()!.marketHalted) {
      throw new functions.https.HttpsError(
        'failed-precondition',
        marketDoc.data()!.haltReason || 'Market is currently halted.',
      );
    }
    const predictionsData = predictionsDoc.data()!;
    const predictionsList = predictionsData.list || [];

    // Find the prediction
    const predictionIndex = predictionsList.findIndex((p: { id: string }) => p.id === predictionId);
    if (predictionIndex === -1) throw new functions.https.HttpsError('not-found', 'Prediction not found.');

    const prediction = predictionsList[predictionIndex];
    // Long-term markets trade in shares (eventMarket.ts). A cash bet on one would
    // sit in a pool that never pays out.
    if (prediction.type === 'event') {
      throw new functions.https.HttpsError('failed-precondition', 'Buy shares to bet on this market.');
    }
    if (prediction.cancelled || prediction.resolved || (prediction.endsAt && prediction.endsAt < Date.now())) {
      throw new functions.https.HttpsError('failed-precondition', 'Betting has ended.');
    }

    // Only real outcomes accepted — an arbitrary string would sit in the pools
    // map as junk that skews totals and can never pay out.
    const validOptions = prediction.options || ['Yes', 'No'];
    if (!validOptions.includes(option)) {
      throw new functions.https.HttpsError('invalid-argument', 'Unknown option.');
    }

    // Check cash
    if ((userData.cash || 0) < amount) {
      throw new functions.https.HttpsError('failed-precondition', 'Insufficient funds.');
    }

    // Bet limit: everything riding on the side games (ladder, long-term
    // markets, open weekly bets, this one included) can't exceed what the
    // player's stocks would sell for (rules/equity sideGameRoom).
    if (getTotalInvested(userData) <= 0) {
      throw new functions.https.HttpsError('failed-precondition', 'Must invest in stocks before betting.');
    }

    const prices = marketDoc.exists ? marketDoc.data()!.prices : null;
    const room = sideGameRoom(userData, predictionsList, getLadderWithdrawable(ladderDoc.data()), prices);
    const betLimit = Math.min(room, userData.cash || 0);
    if (amount > betLimit) {
      throw new functions.https.HttpsError(
        'failed-precondition',
        `Bet exceeds limit. Max: $${Math.max(0, betLimit).toFixed(2)}. Bets, long-term markets, and the ladder share one limit: what your stocks would sell for right now.`,
      );
    }

    // Check existing bet on different option
    const existingBet = userData.bets?.[predictionId];
    if (existingBet && existingBet.option !== option) {
      throw new functions.https.HttpsError('failed-precondition', 'Already bet on a different option.');
    }
    // One bet per prediction unless the admin reopened it for top-ups. The card
    // hides the bet form, but a direct call could still add late money once the
    // final pool sizes were visible.
    if (existingBet && !predictionsList[predictionIndex]?.allowAdditionalBets) {
      throw new functions.https.HttpsError('failed-precondition', "You've already placed a bet on this prediction.");
    }

    // Update prediction pools
    const updatedList = [...predictionsList];
    const updatedPrediction = { ...updatedList[predictionIndex] };
    const newPools = { ...(updatedPrediction.pools || {}) };
    newPools[option] = (newPools[option] || 0) + amount;
    updatedPrediction.pools = newPools;
    updatedList[predictionIndex] = updatedPrediction;

    const newBetAmount = (existingBet?.amount || 0) + amount;

    transaction.update(predictionsRef, { list: updatedList });
    transaction.update(userRef, {
      cash: (userData.cash || 0) - amount,
      ...predictionFlowUpdate(-amount),
      [`bets.${predictionId}`]: {
        option,
        amount: newBetAmount,
        placedAt: Date.now(),
        question: prediction.question,
      },
      [`weeklyMissions.${getWeekId()}.betValue`]: FieldValue.increment(amount),
    });
    recordLedger(transaction, {
      uid,
      type: 'prediction_bet',
      amount: -amount,
      cashAfter: (userData.cash || 0) - amount,
      ref: predictionId,
      detail: { option },
    });

    return { success: true, newBetAmount };
  });
});

/**
 * Claim prediction payout (winning or losing)
 */
export const claimPredictionPayout = cf().https.onCall(async (data, context) => {
  requireAppCheck(context);
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Must be logged in.');
  }

  const uid = context.auth.uid;
  touchLastActive(uid, 'predictions');
  const { predictionId } = data || {};

  if (!predictionId) {
    throw new functions.https.HttpsError('invalid-argument', 'Missing prediction ID.');
  }

  const userRef = db.collection('users').doc(uid);
  const predictionsRef = db.collection('predictions').doc('current');

  let predictionLabel = 'your prediction';
  const result = await db.runTransaction(async (transaction) => {
    const [userDoc, predictionsDoc] = await Promise.all([transaction.get(userRef), transaction.get(predictionsRef)]);

    if (!userDoc.exists) throw new functions.https.HttpsError('not-found', 'User not found.');
    if (!predictionsDoc.exists) throw new functions.https.HttpsError('not-found', 'Predictions not found.');

    const userData = userDoc.data()!;
    checkBanned(userData);
    checkDiscordWall(userData);
    const predictionsData = predictionsDoc.data()!;
    const predictionsList = predictionsData.list || [];

    const prediction = predictionsList.find((p: { id: string }) => p.id === predictionId);
    if (!prediction) throw new functions.https.HttpsError('not-found', 'Prediction not found.');
    if (prediction.cancelled)
      throw new functions.https.HttpsError('failed-precondition', 'This prediction was canceled.');
    if (!prediction.resolved) throw new functions.https.HttpsError('failed-precondition', 'Not resolved yet.');
    predictionLabel = prediction.question || prediction.title || predictionLabel;

    const userBet = userData.bets?.[predictionId];
    if (!userBet) throw new functions.https.HttpsError('not-found', 'No bet found.');
    if (userBet.paid) throw new functions.https.HttpsError('already-exists', 'Already paid out.');

    const updates: Record<string, unknown> = {};

    const winningOutcomes = prediction.outcomes || (prediction.outcome ? [prediction.outcome] : []);
    if (winningOutcomes.includes(userBet.option)) {
      // Winner - calculate payout
      const options = prediction.options || ['Yes', 'No'];
      const pools = prediction.pools || {};
      const winningPool = winningOutcomes.reduce((sum: number, opt: string) => sum + (pools[opt] || 0), 0);
      const totalPool = options.reduce((sum: number, opt: string) => sum + (pools[opt] || 0), 0);

      let payout = userBet.amount;
      if (winningPool > 0 && totalPool > 0) {
        const userShare = userBet.amount / winningPool;
        payout = userShare * totalPool;
      }

      const newPredictionWins = (userData.predictionWins || 0) + 1;
      updates.cash = (userData.cash || 0) + payout;
      Object.assign(updates, predictionFlowUpdate(payout));
      updates[`bets.${predictionId}.paid`] = true;
      updates[`bets.${predictionId}.payout`] = payout;
      updates.predictionWins = newPredictionWins;

      // Check achievements
      const achievements = userData.achievements || [];
      const predictionAchievements = [];
      if (newPredictionWins >= 10 && !achievements.includes('PROPHET')) predictionAchievements.push('PROPHET');
      else if (newPredictionWins >= 3 && !achievements.includes('ORACLE')) predictionAchievements.push('ORACLE');

      // Underdog: win when <20% of the pool backed the winning side. Players'
      // money only: the house seed props up every side equally, so it is left out.
      const seedPerOption = prediction.seedPerOption || 0;
      const playerWinningPool = winningPool - seedPerOption * winningOutcomes.length;
      const playerTotalPool = totalPool - seedPerOption * options.length;
      if (
        playerWinningPool > 0 &&
        playerTotalPool > 0 &&
        playerWinningPool / playerTotalPool < 0.2 &&
        !achievements.includes('UNDERDOG')
      ) {
        predictionAchievements.push('UNDERDOG');
      }

      if (predictionAchievements.length > 0) {
        updates.achievements = FieldValue.arrayUnion(...predictionAchievements);
        for (const achId of predictionAchievements) {
          updates[`achievementDates.${achId}`] = Date.now();
        }
      }

      transaction.update(userRef, updates);
      recordLedger(transaction, {
        uid,
        type: 'prediction_payout',
        amount: payout,
        cashAfter: (userData.cash || 0) + payout,
        ref: predictionId,
      });
      return { success: true, won: true, payout, newPredictionWins };
    } else {
      // Loser - mark as processed
      transaction.update(userRef, {
        [`bets.${predictionId}.paid`]: true,
        [`bets.${predictionId}.payout`]: 0,
      });
      return { success: true, won: false, payout: 0 };
    }
  });

  // Persistent bell notification for winners (stays until manually cleared)
  if (result.won) {
    await writeNotification(uid, {
      type: 'system',
      title: 'Prediction Payout',
      message: `You won $${Math.round(result.payout).toLocaleString()} on "${predictionLabel}".`,
      data: { predictionId },
    });
  }

  return result;
});

/**
 * Buy IPO shares
 */
export const buyIPOShares = cf().https.onCall(async (data, context) => {
  requireAppCheck(context);
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Must be logged in.');
  }

  // Block during weekly halt
  if (isWeeklyTradingHalt()) {
    throw new functions.https.HttpsError('failed-precondition', chapterReviewHaltMsg());
  }

  const uid = context.auth.uid;
  touchLastActive(uid, 'ipo');
  const { ticker, quantity } = data || {};

  if (
    !ticker ||
    !quantity ||
    !Number.isFinite(quantity) ||
    quantity < 0.01 ||
    Math.round(quantity * 100) / 100 !== quantity
  ) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid IPO purchase data.');
  }

  const validTicker = CHARACTERS.some((c) => c.ticker === ticker);
  if (!validTicker) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid ticker.');
  }

  const userRef = db.collection('users').doc(uid);
  const ipoRef = db.collection('market').doc('ipos');
  const marketRef = db.collection('market').doc('current');

  const result = await db.runTransaction(async (transaction) => {
    const [userDoc, ipoDoc, marketDoc] = await Promise.all([
      transaction.get(userRef),
      transaction.get(ipoRef),
      transaction.get(marketRef),
    ]);

    if (!userDoc.exists) throw new functions.https.HttpsError('not-found', 'User not found.');
    if (!ipoDoc.exists) throw new functions.https.HttpsError('not-found', 'IPO data not found.');

    const userData = userDoc.data()!;
    checkBanned(userData);
    checkDiscordWall(userData);
    // The admin emergency halt, which the weekly-halt check above can't see. A
    // sell-out applies the launch jump straight away, so without this an IPO
    // could move a price while everything else was frozen.
    if (marketDoc.exists && marketDoc.data()!.marketHalted) {
      throw new functions.https.HttpsError(
        'failed-precondition',
        marketDoc.data()!.haltReason || 'Market is currently halted.',
      );
    }
    const ipoData = ipoDoc.data()!;
    const ipoList = ipoData.list || [];

    const ipo = ipoList.find((i: { ticker: string }) => i.ticker === ticker);
    if (!ipo) throw new functions.https.HttpsError('not-found', 'IPO not found.');

    const maxPerUser = ipo.maxPerUser || 10;

    // Validate quantity against per-IPO limit
    if (quantity > maxPerUser) {
      throw new functions.https.HttpsError('invalid-argument', `Max ${maxPerUser} shares per user.`);
    }

    // Validate IPO is active
    const now = Date.now();
    if (!ipo.ipoStartsAt || now < ipo.ipoStartsAt || now > ipo.ipoEndsAt) {
      throw new functions.https.HttpsError('failed-precondition', 'IPO is not active.');
    }

    // Check shares remaining
    const sharesRemaining = ipo.sharesRemaining || 0;
    if (quantity > sharesRemaining) {
      throw new functions.https.HttpsError('failed-precondition', 'Not enough shares available.');
    }

    // Check per-user limit
    const userIPOPurchases = userData.ipoPurchases?.[ticker] || 0;
    if (userIPOPurchases + quantity > maxPerUser) {
      throw new functions.https.HttpsError('failed-precondition', `Exceeds per-user IPO limit (${maxPerUser}).`);
    }

    const opposite = oppositePositionError(userData, ticker, 'buy');
    if (opposite) throw new functions.https.HttpsError('failed-precondition', opposite);

    // Check cash
    const totalCost = ipo.basePrice * quantity;
    if ((userData.cash || 0) < totalCost) {
      throw new functions.https.HttpsError('failed-precondition', 'Insufficient funds.');
    }

    // Calculate new cost basis
    const currentHoldings = userData.holdings?.[ticker] || 0;
    const currentCostBasis = userData.costBasis?.[ticker] || ipo.basePrice;
    const newHoldings = heldOnExitGrid(currentHoldings + quantity);
    const newCostBasis =
      currentHoldings > 0
        ? newHoldings > 0
          ? (currentCostBasis * currentHoldings + ipo.basePrice * quantity) / newHoldings
          : ipo.basePrice
        : ipo.basePrice;

    // IPO sell lockup: lock these shares from selling until the IPO ends plus a
    // buffer, so the guaranteed launch pop can't be flipped risk-free. Accumulate
    // across multiple IPO buys; reset the locked count if a prior lockup expired.
    const existingLock = userData.ipoLockup?.[ticker];
    const lockStillActive = existingLock && now < (existingLock.until || 0);
    const lockedShares = Math.round(((lockStillActive ? existingLock.shares : 0) + quantity) * 100) / 100;
    const lockUntil = Math.max(existingLock?.until || 0, ipo.ipoEndsAt + IPO_SELL_LOCKUP_MS);

    // Update user
    transaction.update(userRef, {
      cash: (userData.cash || 0) - totalCost,
      [`holdings.${ticker}`]: newHoldings,
      [`costBasis.${ticker}`]: Math.round(newCostBasis * 100) / 100,
      [`ipoPurchases.${ticker}`]: userIPOPurchases + quantity,
      [`ipoLockup.${ticker}`]: { shares: lockedShares, until: lockUntil },
      [`lastBuyTime.${ticker}`]: now,
      totalTrades: (userData.totalTrades || 0) + 1,
      // Dividend / exit-loyalty lot, as every lane that adds shares must. Without
      // it the first dividend run opened the lot instead, restarting the clock.
      ...cohortAddUpdate(userData, ticker, quantity, now),
    });
    recordLedger(transaction, {
      uid,
      type: 'ipo_buy',
      amount: -totalCost,
      cashAfter: (userData.cash || 0) - totalCost,
      ref: ticker,
      detail: { shares: quantity },
    });

    // Update IPO shares remaining
    const newSharesRemaining = sharesRemaining - quantity;
    const soldOut = newSharesRemaining <= 0;

    const updatedList = ipoList.map((i: { ticker: string }) =>
      i.ticker === ticker
        ? { ...i, sharesRemaining: newSharesRemaining, ...(soldOut ? { priceJumped: true } : {}) }
        : i,
    );
    transaction.update(ipoRef, { list: updatedList });

    // If sold out, immediately apply price jump and launch into normal trading
    if (soldOut) {
      const newPrice = Math.round(ipo.basePrice * (1 + IPO_PRICE_JUMP) * 100) / 100;
      transaction.update(marketRef, {
        [`prices.${ticker}`]: newPrice,
        launchedTickers: FieldValue.arrayUnion(ticker),
      });
      // Tagged like the timed launch, so the halt audit and the Review tab
      // don't read the launch jump as trading.
      appendPriceHistory(transaction, {
        [ticker]: { timestamp: now, price: newPrice, source: 'ipo_launch' },
      });
    } else if (marketDoc.exists) {
      // Initialize price if not set
      const marketData = marketDoc.data()!;
      if (!marketData.prices?.[ticker]) {
        transaction.update(marketRef, {
          [`prices.${ticker}`]: ipo.basePrice,
          [`volumes.${ticker}`]: quantity,
        });
      }
    }

    return {
      success: true,
      totalCost,
      newHoldings,
      soldOut,
      ticker: ipo.ticker,
      basePrice: ipo.basePrice,
      ipoTotalShares: ipo.totalShares || 150,
    };
  });

  // Send Discord alert after transaction if sold out
  if (result.soldOut) {
    try {
      const newPrice = Math.round(result.basePrice * (1 + IPO_PRICE_JUMP) * 100) / 100;
      await sendDiscordMessage(null, [
        {
          title: `${pxe('party')} IPO Sold Out!`,
          description: `**${result.ticker}** IPO sold out! Price jumped to $${newPrice.toFixed(2)}. Now trading normally.`,
          color: 0x00ff00,
          fields: [
            { name: 'Shares Sold', value: `${result.ipoTotalShares}/${result.ipoTotalShares}`, inline: true },
            { name: 'New Price', value: `$${newPrice.toFixed(2)}`, inline: true },
          ],
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (e) {
      reportError(e, { where: 'IPO sold-out alert' });
    }
  }

  return result;
});

/**
 * Process IPO Price Jumps - Scheduled every 30 minutes
 * Checks for ended IPOs that haven't had their price jump applied
 */
export const processIPOPriceJumps = cf()
  .pubsub.schedule('every 30 minutes')
  .timeZone('UTC')
  .onRun(async (_context) => {
    if (isWeeklyTradingHalt()) {
      logger.info('Skipping IPO price jumps — weekly trading halt active');
      return null;
    }

    try {
      // Check emergency halt
      const marketSnap = await db.collection('market').doc('current').get();
      if (marketSnap.exists && marketSnap.data()!.marketHalted) {
        logger.info('Skipping IPO price jumps — emergency halt active');
        return null;
      }

      // Shared jump logic (helpers.applyDueIPOJumps) — also run by the
      // pre-market auction at 20:56 Thursday so jumps land before opening prices.
      const discordNotifications = await applyDueIPOJumps();
      if (discordNotifications.length > 0) {
        logger.info(`Processed ${discordNotifications.length} IPO price jumps`);
      }

      // Send Discord notifications outside transaction (non-critical)
      for (const n of discordNotifications) {
        try {
          await sendDiscordMessage(null, [
            {
              title: `${pxe('party')} IPO Closed`,
              description: `**${n.ticker}** IPO has ended! Price jumped to $${n.newPrice.toFixed(2)}`,
              color: 0x00ff00,
              fields: [
                { name: 'Shares Sold', value: `${n.sharesSold}/${n.ipoTotalShares}`, inline: true },
                { name: 'New Price', value: `$${n.newPrice.toFixed(2)}`, inline: true },
              ],
              timestamp: new Date().toISOString(),
            },
          ]);
        } catch (e) {
          reportError(e, { where: 'IPO closed alert' });
        }
      }

      await recordHeartbeat('processIPOPriceJumps');
      return { processed: discordNotifications.length };
    } catch (error) {
      reportError(error, { where: 'processIPOPriceJumps' });
      return null;
    }
  });

/**
 * Remove an achievement from a user (admin only)
 * Used to clean up achievements awarded due to glitches
 */
