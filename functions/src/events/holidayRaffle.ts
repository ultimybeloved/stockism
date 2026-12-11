// 12 Days of Stockism raffle: drawn once the event ends, weighted by the
// tickets players earned from doors (holiday2026.tickets). Same draw and
// prize payer as Discord giveaways (rules/giveaways drawWinners, shared/prizes),
// but entry is every account with a ticket, Discord or not.
//
// events/holiday2026Raffle: { status drawing | ended, winners, eligible, tickets }
// events/holiday2026Raffle/payouts/{uid}_{tier}: written with each prize, so a
//   run that repeats or resumes never pays twice.
import { randomInt } from 'crypto';
import * as admin from 'firebase-admin';
import * as logger from 'firebase-functions/logger';
import { cf } from '../shared/fnConfig';
import { pxe, sendDiscordDM, sendDiscordMessage } from '../shared/discordApi';
import { writeNotification } from '../shared/notifications';
import { payPrize, prizeWords } from '../shared/prizes';
import { recordHeartbeat } from '../shared/activity';
import { reportError } from '../shared/sentry';
import { drawWinners, type GiveawayPrize } from '../shared/rules/giveaways';
import { COSMETIC_CATALOG } from '../shared/constants';
import { HOLIDAY_ART_FALLBACK_CREDIT, HOLIDAY_RAFFLE_AT, HOLIDAY_RAFFLE_TIERS } from '../shared/rules/holidayEvent';
import { leaderboardRanks } from '../admin/giveawayCore';

const db = admin.firestore();
const raffleRef = () => db.collection('events').doc('holiday2026Raffle');

/** A tier's prize, or credit if its seasonal cosmetic was never made. */
const prizeOf = (tier: number): GiveawayPrize => {
  const prize = HOLIDAY_RAFFLE_TIERS[tier]!.prize;
  return prize.kind === 'cosmetic' && !COSMETIC_CATALOG[prize.cosmeticId]
    ? { kind: 'credit', amount: HOLIDAY_ART_FALLBACK_CREDIT }
    : prize;
};

interface Entrant {
  uid: string;
  name: string;
  discordId: string | null;
  tickets: number;
}
interface Winner extends Entrant {
  tier: number;
}

/** Every account holding a ticket that may still win: not banned, not a bot, past the Discord wall. */
async function rafflePool(): Promise<Entrant[]> {
  const snap = await db.collection('users').where('holiday2026.tickets', '>', 0).get();
  return snap.docs
    .map((d) => ({ id: d.id, u: d.data() }))
    .filter(({ u }) => !u.isBanned && !u.isBot && !(u.requiresDiscordLink && !u.discordId))
    .map(({ id, u }) => ({
      uid: id,
      name: u.displayName || id,
      discordId: u.discordId || null,
      tickets: Math.floor(u.holiday2026.tickets) || 0,
    }));
}

/** Draws (once) and pays the raffle. Safe to run again: it resumes where it stopped. */
export async function runHolidayRaffle(now = Date.now()) {
  if (now < HOLIDAY_RAFFLE_AT) return null;
  const ref = raffleRef();
  let state = (await ref.get()).data();
  if (state?.status === 'ended') return state;

  if (!state?.winners) {
    const pool = await rafflePool();
    const ranks = HOLIDAY_RAFFLE_TIERS.some((t) => t.skipTop) ? await leaderboardRanks() : new Map<string, number>();
    const winners: Winner[] = drawWinners(
      pool,
      HOLIDAY_RAFFLE_TIERS,
      () => randomInt(0, 1_000_000_000) / 1_000_000_000,
      (e) => ranks.get(e.uid) ?? null,
      (e) => e.tickets,
    ).map(({ tier, entrant }) => ({ tier, ...entrant }));
    await db.runTransaction(async (tx) => {
      const cur = (await tx.get(ref)).data();
      if (cur?.winners) return;
      tx.set(
        ref,
        {
          status: 'drawing',
          winners,
          eligible: pool.length,
          tickets: pool.reduce((s, e) => s + e.tickets, 0),
          drawnAt: Date.now(),
        },
        { merge: true },
      );
    });
    state = (await ref.get()).data()!;
  }

  // Pay person by person, so a winner of several prizes gets one message.
  const winners = (state.winners || []) as Winner[];
  const byUid = new Map<string, Winner[]>();
  for (const w of winners) byUid.set(w.uid, [...(byUid.get(w.uid) || []), w]);
  let failed = false;
  for (const [uid, wins] of byUid) {
    const said: string[] = [];
    for (const w of wins) {
      try {
        const paid = await payPrize(uid, prizeOf(w.tier), ref.collection('payouts').doc(`${uid}_${w.tier}`), {
          type: 'holiday_raffle',
          ref: 'holiday2026',
          detail: { tier: w.tier },
        });
        if (paid) said.push(paid);
      } catch (err) {
        failed = true; // the next scheduled run retries it
        reportError(err, { where: 'runHolidayRaffle.pay', uid, tier: w.tier });
      }
    }
    if (!said.length) continue;
    const text = `You won ${said.join(' and ')} in the 12 Days of Stockism raffle! It's in your account now.`;
    try {
      await writeNotification(uid, { type: 'system', title: 'You won the holiday raffle', message: text });
      if (wins[0]!.discordId) await sendDiscordDM(wins[0]!.discordId, `${pxe('party')} ${text}`);
    } catch (err) {
      reportError(err, { where: 'runHolidayRaffle.notify', uid });
    }
  }
  if (failed) return state;

  const announce = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data();
    if (cur?.status === 'ended') return false;
    tx.update(ref, { status: 'ended', endedAt: Date.now() });
    return true;
  });
  if (announce) {
    const lines = HOLIDAY_RAFFLE_TIERS.map((t, i) => {
      const won = winners.filter((w) => w.tier === i);
      return won.length ? `**${prizeWords(prizeOf(i))}:** ${won.map((w) => w.name).join(', ')}` : null;
    }).filter(Boolean);
    try {
      await sendDiscordMessage(null, [
        {
          title: `${pxe('party')} 12 Days of Stockism raffle winners`,
          description: lines.length
            ? `${lines.join('\n')}\n\nPrizes are in your accounts. Merry Christmas!`
            : 'The raffle ended with no eligible tickets.',
          color: 0xd4af37,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      reportError(err, { where: 'runHolidayRaffle.announce' });
    }
    logger.info(`holiday raffle: ${winners.length} prizes drawn from ${state.eligible} players`);
  }
  return state;
}

// Every 10 minutes for the first four hours of 2026-12-26 UTC: the first run
// draws and pays, later runs finish anything a failure left unpaid.
export const holidayRaffleDraw = cf()
  .pubsub.schedule('*/10 0-3 26 12 *')
  .timeZone('UTC')
  .onRun(async () => {
    try {
      await runHolidayRaffle();
      await recordHeartbeat('holidayRaffleDraw');
    } catch (err) {
      reportError(err, { where: 'holidayRaffleDraw' });
    }
    return null;
  });
