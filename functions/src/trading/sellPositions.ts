// Sell several whole positions in one call: the portfolio's select mode. A
// Pirate Token leaves a player one share of every stock, and selling ~320 of
// those one trade at a time, 3 seconds apart, took a quarter of an hour.
//
// Each stock is an ordinary sale through runTrade (trading.ts): the same
// transaction, price impact, caps, locks, circuit breaker, ledger, missions and
// achievements as a sale placed by hand. The one difference is the 3-second gap
// between a player's trades. The batch waits it out before its first sale, as
// any trade does, and skips it between its own sales. Sells only: the gap's
// other job, slowing down buy and short spam, does not apply to exits.
import * as functions from 'firebase-functions/v1';
import * as admin from 'firebase-admin';
import { cf, requireAppCheck } from '../shared/fnConfig';
import { CHARACTER_MAP } from '../shared/characters';
import { ownEntry } from '../shared/lookup';
import { clientIp } from '../shared/clientIp';
import { checkBanned, checkDiscordWall } from '../shared/accountGuards';
import { heldOnExitGrid, floorExitShares, lockedShares } from '../shared/cohorts';
import { maxTradeSharesFor, stampMs } from '../shared/impact';
import { marketMoveFactor } from '../shared/marketMove';
import { MIN_EXIT_SHARES, TRADE_COOLDOWN_MS, isWeeklyTradingHalt, chapterReviewHaltMsg } from '../shared/constants';
import type { UserData } from '../shared/types';
import { runTrade } from './trading';

const db = admin.firestore();

/** Stocks per call. The page sends a bigger selection in batches of this size. */
export const SELL_POSITIONS_MAX = 50;

export interface SellPositionResult {
  ticker: string;
  ok: boolean;
  shares?: number;
  proceeds?: number;
  error?: string;
}

/** How much of a position one sale can take: all of it, less locked shares, up to the per-trade size cap. */
export const sellableAmount = (user: UserData, ticker: string, now = Date.now()) =>
  Math.min(
    floorExitShares(heldOnExitGrid(user.holdings?.[ticker]) - lockedShares(user, ticker, now).total),
    maxTradeSharesFor(ticker),
  );

export const sellPositions = cf({ timeoutSeconds: 300 }).https.onCall(
  async (data: { tickers?: unknown } | null, context) => {
    requireAppCheck(context);
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Must be logged in to trade.');
    }
    const uid = context.auth.uid;

    const raw = data?.tickers;
    if (
      !Array.isArray(raw) ||
      raw.length === 0 ||
      raw.length > SELL_POSITIONS_MAX ||
      !raw.every((t) => typeof t === 'string' && ownEntry(CHARACTER_MAP, t))
    ) {
      throw new functions.https.HttpsError(
        'invalid-argument',
        `Pick between 1 and ${SELL_POSITIONS_MAX} stocks to sell.`,
      );
    }
    const tickers = [...new Set(raw as string[])];

    if (isWeeklyTradingHalt()) {
      throw new functions.https.HttpsError('failed-precondition', chapterReviewHaltMsg());
    }

    const userSnap = await db.collection('users').doc(uid).get();
    if (!userSnap.exists) throw new functions.https.HttpsError('not-found', 'User not found.');
    const user = userSnap.data() as UserData;
    // Refusals that would fail every sale: say so once. Each sale checks them again.
    checkBanned(user);
    checkDiscordWall(user);

    // The usual gap since the player's last trade, once, before anything sells.
    // The first sale checks it again inside its transaction.
    const sinceLast = Date.now() - stampMs(user.lastTradeTime as never);
    if (sinceLast < TRADE_COOLDOWN_MS) {
      throw new functions.https.HttpsError(
        'failed-precondition',
        `Trade cooldown: ${Math.ceil((TRADE_COOLDOWN_MS - sinceLast) / 1000)}s remaining`,
      );
    }

    const tradeIp = clientIp(context) || 'unknown';
    const moveFactor = await marketMoveFactor(uid);
    const results: SellPositionResult[] = [];
    let soldOne = false;

    for (const ticker of tickers) {
      const amount = sellableAmount(user, ticker);
      if (!(amount >= MIN_EXIT_SHARES)) {
        const held = heldOnExitGrid(user.holdings?.[ticker]) >= MIN_EXIT_SHARES;
        results.push({ ticker, ok: false, error: held ? 'All shares are locked right now.' : "You don't own this." });
        continue;
      }
      try {
        const sale = await runTrade({
          uid,
          ticker,
          action: 'sell',
          amount,
          tradeIp,
          moveFactor,
          skipTradeCooldown: soldOne,
        });
        soldOne = true;
        results.push({ ticker, ok: true, shares: amount, proceeds: sale.totalCost });
      } catch (err) {
        // runTrade turns every failure into a message fit for the player, and
        // reports the unexpected ones itself.
        const message = err instanceof functions.https.HttpsError ? err.message : 'Sell failed. Please try again.';
        results.push({ ticker, ok: false, error: message });
        // Nothing else in the batch can sell either: stop instead of failing each one.
        if (err instanceof functions.https.HttpsError && ['permission-denied', 'unauthenticated'].includes(err.code))
          break;
      }
    }

    return { results };
  },
);
