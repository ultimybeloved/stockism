// End-to-end test of the price-history split against the LOCAL Firebase
// emulator. Never touches production (uses FIRESTORE_EMULATOR_HOST).
//
// Run via: npm run test:pricehistory
//
// Covers:
//   1. executeTrade writes the price to market/current and the chart point to
//      market/priceHistory — and never re-creates the old priceHistory field.
//   2. Points only ever accumulate (buy + sell append, nothing is removed).
//   3. applyDueIPOJumps launches an ended IPO and appends its jump point to
//      the new doc.
//   4. migratePriceHistoryDoc copies a legacy market/current.priceHistory
//      field into the new doc, and finalize deletes the old field only after
//      verifying every point made it.
//   5. archivePriceHistory moves (never deletes) overflow points to the
//      permanent per-ticker archive: total point count is preserved.
//   5b. A long archive starts a new part instead of growing past the limit.

import { beforeAll, it } from 'vitest';
import { createRequire } from 'module';
import { check, seedEmulator, type Loose } from './harness';

const require = createRequire(import.meta.url);

beforeAll(seedEmulator);

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'stockism-abb28';

const admin = require('../../functions/node_modules/firebase-admin');
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const db = admin.firestore();

// Modules loaded AFTER admin.initializeApp so their top-level admin.firestore() binds to the emulator.
const { executeTrade } =
  require('../../functions/src/trading/trading') as typeof import('../../functions/src/trading/trading');
// No migratePriceHistoryDoc import: that was a one-time migration off the
// legacy priceHistory field on market/current. It ran, the callable was
// deleted from adminOps.js, and the section testing it was removed here.
const { archivePriceHistory } =
  require('../../functions/src/admin/archiving') as typeof import('../../functions/src/admin/archiving');
const { applyDueIPOJumps } =
  require('../../functions/src/shared/helpers') as typeof import('../../functions/src/shared/helpers');
const { ADMIN_UID, PRICE_HISTORY_LIVE_MAX } =
  require('../../functions/src/shared/constants') as typeof import('../../functions/src/shared/constants');

// Comfortably more points than the live cap, so archiving has real overflow to move.
const SEEDED_POINTS = PRICE_HISTORY_LIVE_MAX + 945;

const { CHARACTER_MAP } =
  require('../../functions/src/shared/characters') as typeof import('../../functions/src/shared/characters');

const DAY = 24 * 60 * 60 * 1000;
const NORMAL = 'GUN';
// Gated fixture. The flag is set HERE rather than borrowed from characters.ts:
// `ipoRequired` gets dropped once a stock actually launches (all five were
// cleared on 2026-08-07), and relying on it silently disables the IPO checks.
const IPO = 'EUNH';
if (!CHARACTER_MAP[IPO]) throw new Error(`${IPO} is not in characters.ts`);
CHARACTER_MAP[IPO].ipoRequired = true;

const ctx = (uid: string) => ({ auth: { uid }, rawRequest: { ip: '203.0.113.9' } });
const ok = (fn: Loose, data: Loose, uid: string) => fn.run(data, ctx(uid));

const getMarket = async () => (await db.collection('market').doc('current').get()).data();
const getHist = async () => (await db.collection('market').doc('priceHistory').get()).data() || {};

async function seed() {
  const now = Date.now();
  await db
    .collection('market')
    .doc('current')
    .set({
      prices: { [NORMAL]: 25 },
      launchedTickers: [NORMAL],
      marketHalted: false,
      haltedTickers: {},
    });
  await db
    .collection('market')
    .doc('priceHistory')
    .set({
      [NORMAL]: [
        { timestamp: now - DAY, price: 24 },
        { timestamp: now - 1000, price: 25 },
      ],
    });
  await db
    .collection('market')
    .doc('ipos')
    .set({
      list: [
        {
          ticker: IPO,
          basePrice: 10,
          ipoStartsAt: now - 2 * DAY,
          ipoEndsAt: now - DAY, // already ended → jump due
          sharesRemaining: 100,
          totalShares: 150,
          priceJumped: false,
        },
      ],
    });
  await db
    .collection('users')
    .doc('trader1')
    .set({
      displayName: 'trader1',
      cash: 5000,
      holdings: {},
      costBasis: {},
      portfolioValue: 5000,
      totalTrades: 0,
      achievements: [],
      createdAt: Date.now() - 90 * DAY,
    });
}

async function testTradeAppends() {
  console.log('\n1+2 — executeTrade appends to the new doc, old field never returns');
  const histBefore = (await getHist())[NORMAL].length;

  await ok(executeTrade, { ticker: NORMAL, action: 'buy', amount: 10 }, 'trader1');
  let market = await getMarket();
  let hist = await getHist();
  check('buy moved the price on market/current', market.prices[NORMAL] > 25, `price=${market.prices[NORMAL]}`);
  check(
    'buy appended a chart point to market/priceHistory',
    hist[NORMAL].length === histBefore + 1,
    `len=${hist[NORMAL].length}`,
  );
  check(
    'market/current has NO priceHistory field',
    market.priceHistory === undefined,
    JSON.stringify(Object.keys(market)),
  );

  await new Promise((r) => setTimeout(r, 3500)); // per-user trade cooldown
  // Backdate the buy so the 45s hold period doesn't block the sell
  await db
    .collection('users')
    .doc('trader1')
    .update({ [`lastBuyTime.${NORMAL}`]: Date.now() - 60000 });
  await ok(executeTrade, { ticker: NORMAL, action: 'sell', amount: 5 }, 'trader1');
  hist = await getHist();
  market = await getMarket();
  check(
    'sell appended another point (nothing removed)',
    hist[NORMAL].length === histBefore + 2,
    `len=${hist[NORMAL].length}`,
  );
  check(
    'points are the permanent record (monotonic growth)',
    hist[NORMAL].every((p: Loose, i: Loose, a: Loose) => i === 0 || a[i - 1].timestamp <= p.timestamp),
    'out of order',
  );
  check('old field still absent after sell', market.priceHistory === undefined);
}

async function testIPOJump() {
  console.log('\n3 — applyDueIPOJumps writes the jump point to the new doc');
  await applyDueIPOJumps();
  const market = await getMarket();
  const hist = await getHist();
  check('IPO launched', (market.launchedTickers || []).includes(IPO), JSON.stringify(market.launchedTickers));
  check('IPO price set on market/current', market.prices[IPO] === 11.5, `price=${market.prices[IPO]}`);
  check(
    'IPO jump point in market/priceHistory',
    (hist[IPO] || []).length === 1 && hist[IPO][0].price === 11.5,
    JSON.stringify(hist[IPO]),
  );
  check('old field still absent', market.priceHistory === undefined);
}

// REMOVED: the migratePriceHistoryDoc section. That was a one-time migration
// off the legacy priceHistory field on market/current; it ran, and the callable
// was deleted from adminOps.js afterwards. The test kept calling it, which
// crashed the run and took sections 4 and 5 down with it.
async function testArchivePreservesEverything() {
  console.log('\n5 — archiving moves overflow points, total count preserved');
  const now = Date.now();
  const many = [];
  for (let i = 0; i < SEEDED_POINTS; i++)
    many.push({ timestamp: now - (SEEDED_POINTS - i) * 60000, price: 20 + (i % 10) });
  await db.collection('market').doc('priceHistory').update({ BIGT: many });

  await ok(archivePriceHistory, {}, ADMIN_UID);

  const hist = await getHist();
  const archive =
    (await db.collection('market').doc('current').collection('price_history').doc('BIGT').get()).data() || {};
  const liveCount = (hist.BIGT || []).length;
  const archCount = (archive.history || []).length;
  // Read the cap from constants rather than hardcoding it: it was 1000 until
  // the doc hit Firestore's 40k index-entry limit and took trading down on
  // 2026-07-22, and this check still expected 1000 long after it became 60.
  const overflow = SEEDED_POINTS - PRICE_HISTORY_LIVE_MAX;
  check(
    `live doc trimmed to the cap (${PRICE_HISTORY_LIVE_MAX})`,
    liveCount === PRICE_HISTORY_LIVE_MAX,
    `live=${liveCount}`,
  );
  check(`overflow moved to permanent archive (${overflow} points)`, archCount === overflow, `arch=${archCount}`);
  check(
    'TOTAL points preserved (nothing deleted)',
    liveCount + archCount === SEEDED_POINTS,
    `${liveCount}+${archCount}`,
  );
}

// A busy stock's archive would hit Firestore's per-document limit at around
// 20,000 points, and then every later archive run would fail for it.
async function testLongArchiveStartsANewPart() {
  console.log('\n5b — a long archive rolls its oldest points into a new part');
  const now = Date.now();
  const point = (i: number) => ({ timestamp: now - (20000 - i) * 60000, price: 10 + (i % 9) });
  const col = db.collection('market').doc('current').collection('price_history');
  const old = Array.from({ length: 11900 }, (_, i) => point(i));
  const live = Array.from({ length: PRICE_HISTORY_LIVE_MAX + 200 }, (_, i) => point(11900 + i));
  await col.doc('LONGT').set({ history: old, renamedFrom: 'KEEPME' });
  await db.collection('market').doc('priceHistory').update({ LONGT: live });

  await ok(archivePriceHistory, {}, ADMIN_UID);

  const main = (await col.doc('LONGT').get()).data();
  const part = (await col.doc('LONGT.1').get()).data();
  check('the oldest 10,000 points moved to part 1', part?.history?.length === 10000, `part=${part?.history?.length}`);
  check(
    'the main document counts its parts',
    main.parts === 1 && main.renamedFrom === 'KEEPME',
    JSON.stringify(main.parts),
  );
  const all = [...(part?.history || []), ...main.history, ...((await getHist()).LONGT || [])];
  check(
    'no point lost, still in order',
    all.length === old.length + live.length && all.every((p: Loose, i: number) => p.timestamp === point(i).timestamp),
    `${all.length} of ${old.length + live.length}`,
  );
}

// The archive run reads the live doc, then spends a while writing per-ticker
// archive docs. Every trade appends to that same live doc the whole time, so a
// trim that wrote back the array it wanted to KEEP silently discarded anything
// that landed in between — and those points were not in the archive either,
// because the archive only received the old ones. Removing the archived points
// instead commutes with the appends.
//
// The interleave is deterministic enough: the archiver's first await is its
// read of the live doc, so an append issued after that call is already past it.
async function testArchiveKeepsConcurrentAppends() {
  console.log('\n6 — a point written DURING an archive run survives it');
  const now = Date.now();
  const many = [];
  for (let i = 0; i < SEEDED_POINTS; i++)
    many.push({ timestamp: now - (SEEDED_POINTS - i) * 60000, price: 30 + (i % 7) });
  await db.collection('market').doc('priceHistory').update({ RACET: many });

  const midRunPoint = { timestamp: now + 5000, price: 999.99 };
  const archiving = ok(archivePriceHistory, {}, ADMIN_UID);
  await db
    .collection('market')
    .doc('priceHistory')
    .set({ RACET: admin.firestore.FieldValue.arrayUnion(midRunPoint) }, { merge: true });
  await archiving;

  const live = (await getHist()).RACET || [];
  const survived = live.some((p: Loose) => p.timestamp === midRunPoint.timestamp && p.price === midRunPoint.price);
  check(
    'point appended mid-archive is still in the live doc',
    survived,
    `live has ${live.length} points, newest ts ${Math.max(...live.map((p: Loose) => p.timestamp))}`,
  );
}

async function main() {
  await seed();
  await testTradeAppends();
  await testIPOJump();
  await testArchivePreservesEverything();
  await testLongArchiveStartsANewPart();
  await testArchiveKeepsConcurrentAppends();
}

it('price history split', main);
