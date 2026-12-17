// 12 Days of Stockism: opening a door. Rules (dates, doors, catch-up, odds)
// live in rules/holidayEvent; this pays them.
//
// users/{uid}.holiday2026: { opened: { [day]: ms }, tickets, pirateTokens }.
// Server-written only (the user-doc rules allowlist doesn't include it).
// Everything a door pays lands in ONE transaction with the opened mark, so a
// double click can't pay twice and a failure can't use the door up.
import { randomInt } from 'crypto';
import * as functions from 'firebase-functions/v1';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import { cf, requireAppCheck } from '../shared/fnConfig';
import { checkBanned, checkDiscordWall } from '../shared/accountGuards';
import { touchLastActive } from '../shared/activity';
import { COSMETIC_CATALOG } from '../shared/constants';
import { PIN_COLLECTIONS } from '../shared/crews';
import { pxe, sendDiscordMessage } from '../shared/discordApi';
import { getLadderChips } from '../shared/ladderMath';
import { grantedValueUpdate } from '../shared/equity';
import { recordLedger } from '../shared/ledger';
import { ownEntry } from '../shared/lookup';
import { applyPrize, pirateTokenGrants } from '../shared/prizes';
import { reportError } from '../shared/sentry';
import { shareGrantUpdates, type ShareGrant } from '../shared/shareGrants';
import {
  canOpenDoor,
  doorTickets,
  HOLIDAY_ART_FALLBACK_CREDIT,
  HOLIDAY_DOORS,
  HOLIDAY_PIRATE_CHANCE,
  HOLIDAY_SALE_DISCOUNT,
} from '../shared/rules/holidayEvent';
import type { GiveawayPrize } from '../shared/rules/giveaways';
import { rollDailyStock } from '../discord/dailyDropRoll';

const db = admin.firestore();
const LEDGER_TYPE = 'holiday_door';
const PIRATE_ROLL_SCALE = 1_000_000;

/** One thing a door paid, for the reveal. */
interface Paid {
  kind: string;
  label: string;
  amount?: number;
  picks?: { ticker: string; shares: number }[];
}

export const openHolidayDoor = cf().https.onCall(async (data, context) => {
  requireAppCheck(context);
  if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'Must be logged in.');
  touchLastActive(context.auth.uid, 'holiday');
  return openDoor(context.auth.uid, Number(data?.day), Date.now());
});

const rollPirate = () => randomInt(0, PIRATE_ROLL_SCALE) < HOLIDAY_PIRATE_CHANCE * PIRATE_ROLL_SCALE;

/**
 * Opens one door for one player at `now`. The callable's body; tests call it
 * with their own clock and can force the Pirate Token roll.
 */
export async function openDoor(uid: string, day: number, now: number, pirate: boolean = rollPirate()) {
  const door = HOLIDAY_DOORS.find((d) => d.day === day);
  if (!door) throw new functions.https.HttpsError('invalid-argument', 'That door does not exist.');

  const userRef = db.collection('users').doc(uid);
  const ladderRef = db.collection('ladderGameUsers').doc(uid);
  const needsLadder = door.rewards.some((r) => r.kind === 'ladderChips');
  const needsMarket = pirate || door.rewards.some((r) => r.kind === 'drop');

  const result = await db.runTransaction(async (tx) => {
    // Reads first.
    const [userSnap, ladderSnap, marketSnap] = await Promise.all([
      tx.get(userRef),
      needsLadder ? tx.get(ladderRef) : Promise.resolve(null),
      needsMarket ? tx.get(db.collection('market').doc('current')) : Promise.resolve(null),
    ]);
    if (!userSnap.exists) throw new functions.https.HttpsError('not-found', 'Account not found.');
    const user: Record<string, any> = { ...userSnap.data() }; // eslint-disable-line @typescript-eslint/no-explicit-any
    checkBanned(user);
    checkDiscordWall(user);
    const opened = user.holiday2026?.opened || {};
    if (!canOpenDoor(day, opened, now)) {
      throw new functions.https.HttpsError('failed-precondition', 'This door can’t be opened right now.');
    }

    const prices: Record<string, number> = marketSnap?.data()?.prices || {};
    const launched: string[] = marketSnap?.data()?.launchedTickers || [];
    const entry = { type: LEDGER_TYPE, ref: `day${day}`, detail: { day } };
    const updates: Record<string, unknown> = {};
    const paid: Paid[] = [];
    const grants: ShareGrant[] = [];
    let cashGranted = 0;
    const prize = (p: GiveawayPrize) => {
      if (p.kind === 'cash') cashGranted += p.amount;
      const r = applyPrize(tx, uid, user, p, entry);
      Object.assign(updates, r.updates);
      return r.said;
    };

    for (const reward of door.rewards) {
      if (reward.kind === 'cash' || reward.kind === 'credit') {
        paid.push({ kind: reward.kind, amount: reward.amount, label: prize(reward) });
      } else if (reward.kind === 'ladderChips') {
        // House chips: playable, never cashed out (same as the check-in top-up).
        const ladder = ladderSnap?.exists ? ladderSnap.data()! : null;
        if (ladder) {
          tx.update(ladderRef, {
            balance: (ladder.balance || 0) + reward.amount,
            nonWithdrawable: getLadderChips(ladder) + reward.amount,
            chipsMigrated: true,
          });
        } else {
          tx.set(ladderRef, {
            uid,
            displayName: user.displayName || 'Anonymous',
            balance: reward.amount,
            nonWithdrawable: reward.amount,
            chipsMigrated: true,
            totalDeposited: 0,
            totalWon: 0,
            totalLost: 0,
            gamesPlayed: 0,
            wins: 0,
            losses: 0,
            currentStreak: 0,
            bestStreak: 0,
            lastPlayed: null,
            createdAt: FieldValue.serverTimestamp(),
          });
          updates.ladderGameInitialized = true;
        }
        recordLedger(tx, { uid, type: LEDGER_TYPE, account: 'ladder', amount: reward.amount, ref: entry.ref });
        paid.push({
          kind: 'ladderChips',
          amount: reward.amount,
          label: `$${reward.amount.toLocaleString()} in ladder chips`,
        });
      } else if (reward.kind === 'drop') {
        const { picks } = rollDailyStock(prices, launched, reward.jackpot);
        grants.push(...picks.map((p) => ({ ticker: p.ticker, shares: p.shares, price: p.currentPrice })));
        paid.push({
          kind: reward.jackpot ? 'jackpot' : 'drop',
          label: reward.jackpot ? 'A jackpot drop' : 'A bonus daily drop',
          picks: picks.map((p) => ({ ticker: p.ticker, shares: p.shares })),
        });
      } else if (reward.kind === 'pin') {
        const ready = (ownEntry(PIN_COLLECTIONS, reward.collection)?.pins || []).length > 0;
        const p: GiveawayPrize = ready ? reward : { kind: 'credit', amount: HOLIDAY_ART_FALLBACK_CREDIT };
        paid.push({ kind: p.kind, label: prize(p) });
      } else if (reward.kind === 'cosmetic') {
        const ready = !!COSMETIC_CATALOG[reward.cosmeticId];
        const p: GiveawayPrize = ready ? reward : { kind: 'credit', amount: HOLIDAY_ART_FALLBACK_CREDIT };
        paid.push({ kind: p.kind, label: prize(p) });
      } else if (reward.kind === 'sale') {
        paid.push({ kind: 'sale', label: `${Math.round(HOLIDAY_SALE_DISCOUNT * 100)}% off the shop for 24 hours` });
      }
      // 'tickets' rewards are counted by doorTickets below.
    }

    if (pirate) {
      const token = pirateTokenGrants(prices, launched);
      grants.push(...token);
      paid.push({ kind: 'pirate', label: `A Pirate Token: 1 share of all ${token.length} stocks` });
    }
    // Every share in one grant, so a drop pick and the Pirate Token on the same
    // ticker stack instead of one overwriting the other.
    if (grants.length) {
      const grant = shareGrantUpdates(user, grants);
      // Cash and shares each book grantedValue as an increment on the same
      // field, so the second would replace the first: book the sum once.
      Object.assign(updates, grant.updates, grantedValueUpdate(cashGranted + grant.grantedMarketValue, now));
      recordLedger(tx, {
        uid,
        type: LEDGER_TYPE,
        account: 'shares',
        amount: grant.grantedMarketValue,
        ref: entry.ref,
        detail: { day, pirateToken: pirate, picks: grants.map((g) => ({ ticker: g.ticker, shares: g.shares })) },
      });
    }

    const tickets = doorTickets(door);
    Object.assign(updates, {
      [`holiday2026.opened.${day}`]: now,
      'holiday2026.tickets': FieldValue.increment(tickets),
      ...(pirate ? { 'holiday2026.pirateTokens': FieldValue.increment(1) } : {}),
    });
    tx.update(userRef, updates);
    return { day, paid, tickets, pirate, name: (user.displayName as string) || 'Someone' };
  });

  if (result.pirate) {
    try {
      await sendDiscordMessage(null, [
        {
          title: `${pxe('star')} Pirate Token found!`,
          description: `**${result.name}** opened door ${day} of the 12 Days of Stockism and found a Pirate Token: 1 share of every stock!`,
          color: 0xd4af37,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      reportError(err, { where: 'openHolidayDoor.pirateCallout', uid });
    }
    logger.info(`holiday: ${uid} found a Pirate Token on door ${day}`);
  }
  return result;
}
