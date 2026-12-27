// 12 Days of Stockism against the Firestore emulator. Never touches production.
//
// Run: npm run test:holiday
//
// Doors pay real cash, credit, chips and shares, so the things worth proving:
// each door pays its reward once, the catch-up window is exactly 3 doors back,
// future and long-missed doors stay shut, the Discord wall and bans hold,
// everything is booked in the ledger and grantedValue, and the raffle draws by
// ticket, pays a Pirate Token, and never pays twice.

import { it } from 'vitest';
import { createRequire } from 'module';
import { check, type Loose } from './harness';

const require = createRequire(import.meta.url);

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'stockism-abb28';

const admin = require('../../functions/node_modules/firebase-admin');
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const db = admin.firestore();

const { openDoor } =
  require('../../functions/src/events/holidayDoors') as typeof import('../../functions/src/events/holidayDoors');
const { runHolidayRaffle } =
  require('../../functions/src/events/holidayRaffle') as typeof import('../../functions/src/events/holidayRaffle');
const { chargeShop } =
  require('../../functions/src/shared/shopPayment') as typeof import('../../functions/src/shared/shopPayment');
const { HOLIDAY_START, HOLIDAY_END } =
  require('../../functions/src/shared/rules/holidayEvent') as typeof import('../../functions/src/shared/rules/holidayEvent');

const DAY = 24 * 60 * 60 * 1000;
let fakeNow = 0;
const at = (day: number) => {
  fakeNow = HOLIDAY_START + (day - 1) * DAY + 12 * 60 * 60 * 1000;
};
const open = (uid: string, day: number, pirate = false) => openDoor(uid, day, fakeNow, pirate);
const user = async (uid: string) => (await db.collection('users').doc(uid).get()).data();
const refused = async (uid: string, day: number) => {
  try {
    await open(uid, day);
    return false;
  } catch {
    return true;
  }
};
const ledger = async (uid: string, type: string) =>
  (await db.collection('ledger').where('uid', '==', uid).where('type', '==', type).get()).docs.map((d: Loose) =>
    d.data(),
  );

const PRICES = { GAP: 1000, SHNG: 500, KTAE: 300, GOO: 100, SAM: 50, DOO: 10, LAND: 5 };

async function main() {
  await db.collection('market').doc('current').set({ prices: PRICES, launchedTickers: [] });
  await db.collection('users').doc('h1').set({ displayName: 'h1', cash: 1000 });
  await db.collection('users').doc('h_wall').set({ displayName: 'hw', cash: 1000, requiresDiscordLink: true });
  await db.collection('users').doc('h_banned').set({ displayName: 'hb', cash: 1000, isBanned: true });

  // ── Before the start ──
  fakeNow = HOLIDAY_START - 1000;
  check('no door opens before the event', await refused('h1', 1));

  // ── Day 1 ──
  at(1);
  const r1 = (await open('h1', 1)) as Loose;
  let u = await user('h1');
  check('door 1 pays $5,000 cash', u.cash === 6000, u.cash);
  check('door 1 books it as granted value', u.grantedValue === 5000, u.grantedValue);
  check('door 1 pays 1 raffle ticket', u.holiday2026.tickets === 1, u.holiday2026);
  check(
    'the reveal says what was paid',
    r1.paid.some((p: Loose) => p.kind === 'cash'),
    r1.paid,
  );
  check(
    'the cash is in the ledger',
    (await ledger('h1', 'holiday_door')).some((e: Loose) => e.amount === 5000),
  );
  // A cash door that also finds a Pirate Token books both as granted value.
  await db.collection('users').doc('h_pirate').set({ displayName: 'hp', cash: 1000 });
  await open('h_pirate', 1, true);
  const hp = await user('h_pirate');
  const tokenValue = Object.values(PRICES).reduce((s, p) => s + p, 0);
  check('a Pirate Token on a cash door pays the shares', hp.holdings?.GAP === 1, hp.holdings);
  check('cash and Pirate Token both count as granted value', hp.grantedValue === 5000 + tokenValue, hp.grantedValue);
  await db.collection('users').doc('h_pirate').delete(); // keep the raffle pool below as it was
  check('door 1 can’t be opened twice', await refused('h1', 1));
  check('a future door stays shut', await refused('h1', 2));
  check('the Discord wall holds', await refused('h_wall', 1));
  check('banned players get nothing', await refused('h_banned', 1));
  check('junk door numbers are refused', (await refused('h1', 0)) && (await refused('h1', 99)));

  // ── Day 7: catch up on 4, 6, 7 ──
  at(7);
  check('door 3 is too far back on day 7', await refused('h1', 3));
  await open('h1', 4);
  const ladder = (await db.collection('ladderGameUsers').doc('h1').get()).data();
  check('door 4 pays $2,500 of house chips', ladder?.balance === 2500 && ladder?.nonWithdrawable === 2500, ladder);
  await open('h1', 6);
  u = await user('h1');
  const xmasPins = (u.ownedShopPins || []).filter((p: string) => p.startsWith('xm26_'));
  check('door 6 pays one Christmas pin', xmasPins.length === 1 && !u.shopCredit, u.ownedShopPins);
  await open('h1', 7);
  u = await user('h1');
  check('door 7 pays $10,000 cash', u.cash === 16000, u.cash);

  // ── Day 8: door 5 is still in reach, door 4 already opened ──
  at(8);
  await open('h1', 5);
  await open('h1', 8);
  u = await user('h1');
  check('door 5 pays 1 + 3 tickets', u.holiday2026.tickets === 1 + 1 + 1 + 1 + 4 + 1, u.holiday2026.tickets);
  check('door 8 pays $10,000 credit', u.shopCredit === 10000, u.shopCredit);
  // The sale is only for players who opened door 8 (a dry charge, rolled back).
  const charged = async (uid: string) => {
    let paid = 0;
    await db
      .runTransaction(async (tx: Loose) => {
        const doc = (await tx.get(db.collection('users').doc(uid))).data();
        // chargeShop reads the real clock; give it the event's, or this fails once the sale is over.
        const realNow = Date.now;
        Date.now = () => fakeNow;
        try {
          const r = chargeShop(tx, uid, { ...doc, cash: 1e6 }, 10000, { type: 'pin_purchase', ref: 'xm26_present' });
          paid = r.paid.cash + r.paid.credit;
        } finally {
          Date.now = realNow;
        }
        throw new Error('rollback');
      })
      .catch(() => {});
    return paid;
  };
  check('door 8 opens 35% off the shop for its opener', (await charged('h1')) === 6500);
  check('players who didn’t open door 8 pay full price', (await charged('h_banned')) === 10000);

  // ── Day 9: jackpot drop ──
  at(9);
  const before = Object.values((await user('h1')).holdings || {}).reduce((s: number, n: Loose) => s + n, 0);
  const r9 = (await open('h1', 9)) as Loose;
  u = await user('h1');
  const after = Object.values(u.holdings || {}).reduce((s: number, n: Loose) => s + n, 0);
  check('door 9 pays jackpot shares', (after as number) > (before as number), r9.paid);
  check('the drop opens a free dividend lot', Object.keys(u.holdingCohorts || {}).length > 0);
  check('opened doors are recorded', Object.keys(u.holiday2026.opened).sort().join(',') === '1,4,5,6,7,8,9');

  // ── Day 11: the Christmas Eve backdrop ──
  at(11);
  await open('h1', 11);
  u = await user('h1');
  check('door 11 pays the Christmas Eve backdrop', (u.ownedCosmetics || []).includes('backdrop_christmas_2026'));

  // ── The raffle ──
  fakeNow = HOLIDAY_END - 1000;
  check('the raffle doesn’t draw early', (await runHolidayRaffle(fakeNow)) === null);
  fakeNow = HOLIDAY_END + 1000;
  const holdingsBefore = { ...(await user('h1')).holdings };
  const cashBefore = (await user('h1')).cash;
  await runHolidayRaffle(fakeNow);
  u = await user('h1');
  const raffle = (await db.collection('events').doc('holiday2026Raffle').get()).data();
  check('only eligible players enter', raffle.eligible === 1, raffle.eligible);
  check('the raffle ends', raffle.status === 'ended', raffle.status);
  check(
    'the Pirate Token pays 1 share of every stock',
    Object.keys(PRICES).every((t) => (u.holdings[t] || 0) === (holdingsBefore[t] || 0) + 1),
    u.holdings,
  );
  check('the only entrant also wins the draw 2 cash', u.cash === cashBefore + 75000, u.cash - cashBefore);
  await runHolidayRaffle(fakeNow);
  check('running the raffle again pays nothing more', (await user('h1')).cash === u.cash);
}

it('12 Days of Stockism', main);
