// End-to-end test of the pre-market opening auction against the LOCAL
// Firebase emulator. Never touches production (FIRESTORE_EMULATOR_HOST).
//
// Run via: npm run test:premarket (seeds the market first)
//
// Scenarios covered:
//   1. Normal buy fills at the opening ask
//   2. Zero-cash "phantom" buy fails and does NOT move the opening price
//   3. Sell fills at the opening bid
//   4. Buy bigger than cash partial-fills (clamped, not failed)
//   5. Order on an unlaunched IPO ticker fails with a clear reason
//   6. Week-old stranded order gets EXPIRED
//   7. No PENDING pre-market orders remain afterward
//   8. A dust sell (under 0.01 shares) fills instead of failing

import { beforeAll, it } from 'vitest';
import { createRequire } from 'module';
import { check, seedEmulator, type Loose } from './harness';

const require = createRequire(import.meta.url);

beforeAll(seedEmulator);

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'stockism-abb28';

// Use the SAME firebase-admin instance the functions code resolves
// (functions/node_modules), or its initializeApp won't be visible there.
const admin = require('../../functions/node_modules/firebase-admin');
const { auctionWeekId } =
  require('../../functions/src/shared/rules/missions') as typeof import('../../functions/src/shared/rules/missions');
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const db = admin.firestore();

const { runMarketOpenProcessing } =
  require('../../functions/src/orders/marketOrders') as typeof import('../../functions/src/orders/marketOrders');
const { calculateMarginalImpact } =
  require('../../functions/src/shared/helpers') as typeof import('../../functions/src/shared/helpers');
const { BID_ASK_SPREAD } =
  require('../../functions/src/shared/constants') as typeof import('../../functions/src/shared/constants');

const { CHARACTERS, CHARACTER_MAP, DIVIDEND_HOLD_MS } =
  require('../../functions/src/shared/characters') as typeof import('../../functions/src/shared/characters');

const TICKER = 'GUN'; // auction ticker (in the YAMA fund)
const STOP_TICKER = 'VSCO'; // stop-loss ticker (in the ALLY fund, untouched by the auction)
// Fixture for the IPO-phase check. The flag is set HERE rather than borrowed
// from characters.ts: `ipoRequired` gets dropped once a stock actually launches
// (all five were cleared on 2026-08-07), and relying on it broke this check.
// Mutating the shared CHARACTER_MAP is enough — the auction reads the same
// module instance in-process.
const IPO_TICKER = 'EUNH';
if (!CHARACTER_MAP[IPO_TICKER]) throw new Error(`${IPO_TICKER} is not in characters.ts`);
CHARACTER_MAP[IPO_TICKER].ipoRequired = true;

// A stock with no links to others, so dumping it moves nothing the checks below price.
const DUMP_TICKER = CHARACTERS.find(
  (c) =>
    !c.isETF && !c.ipoRequired && !c.trailingFactors?.length && ![TICKER, STOP_TICKER, IPO_TICKER].includes(c.ticker),
)!.ticker;

const round2 = (n: number) => Math.round(n * 100) / 100;

async function main() {
  const marketSnap = await db.collection('market').doc('current').get();
  if (!marketSnap.exists) throw new Error('Market doc missing — run npm run seed:emulator first');
  const basePrice = marketSnap.data().prices?.[TICKER];
  if (!basePrice) throw new Error(`No price for ${TICKER} — re-seed the emulator`);
  console.log(`Base price for ${TICKER}: $${basePrice}`);

  // ── Seed users ─────────────────────────────────────────────────────────
  const users = {
    pm_richBuyer: { cash: 100000, holdings: {} },
    pm_phantom: { cash: 0, holdings: {} },
    // Seeded with a lot ledger so "the lot went with the shares" is a real
    // check. Brand new lot, so it earns no exit-loyalty discount and the
    // opening-bid math below is unaffected.
    pm_seller: {
      cash: 0,
      holdings: { [TICKER]: 30 },
      holdingCohorts: {
        [TICKER]: { eligible: 0, pending: [{ shares: 30, availableAt: Date.now() + DIVIDEND_HOLD_MS }] },
      },
    },
    pm_partialBuyer: { cash: round2(10 * basePrice), holdings: {} },
    pm_staleUser: { cash: 1000, holdings: {} },
    pm_ipoUser: { cash: 5000, holdings: {} },
    // Stop-loss sweep runs on the opening prices, right after the auction.
    pm_stopper: {
      cash: 0,
      holdings: { [STOP_TICKER]: 20 },
      holdingCohorts: {
        [STOP_TICKER]: { eligible: 0, pending: [{ shares: 20, availableAt: Date.now() + DIVIDEND_HOLD_MS }] },
      },
    },
    // Dividend/partial-fill dust. createPreMarketOrder accepts a sell this small,
    // and the auction used to round it to cents and fail it as "Insufficient
    // shares" — so the position could be queued but never actually closed.
    pm_dust: { cash: 0, holdings: { [TICKER]: 0.004 } },
    // Three orders the fill always refuses, so none may move the opening price:
    // a buy inside the wash rule, a buy while short, and a sell of locked shares.
    pm_washed: { cash: 1e7, holdings: {}, lastHeavySell: { [TICKER]: Date.now() } },
    pm_shorter: { cash: 1e7, holdings: {}, shorts: { [TICKER]: { shares: 5, costBasis: basePrice, margin: 100 } } },
    pm_locked: {
      cash: 0,
      holdings: { [TICKER]: 3000 },
      ipoLockup: { [TICKER]: { shares: 3000, until: Date.now() + 3600000 } },
    },
    // Dumps enough at the open to move the stock past the wash-rule trigger.
    pm_dumper: { cash: 0, holdings: { [DUMP_TICKER]: 1500 } },
  };
  for (const [uid, data] of Object.entries(users)) {
    await db
      .collection('users')
      .doc(uid)
      .set({ displayName: uid, ...data });
  }

  // ── Seed pre-market orders ─────────────────────────────────────────────
  const now = admin.firestore.Timestamp.now();
  const eightDaysAgo = admin.firestore.Timestamp.fromMillis(Date.now() - 8 * 24 * 60 * 60 * 1000);
  const orders = [
    { id: 'pm_t1', userId: 'pm_richBuyer', ticker: TICKER, action: 'buy', shares: 50, createdAt: now },
    { id: 'pm_t2', userId: 'pm_phantom', ticker: TICKER, action: 'buy', shares: 5000, createdAt: now },
    { id: 'pm_t3', userId: 'pm_seller', ticker: TICKER, action: 'sell', shares: 30, createdAt: now },
    { id: 'pm_t4', userId: 'pm_partialBuyer', ticker: TICKER, action: 'buy', shares: 100, createdAt: now },
    { id: 'pm_t5', userId: 'pm_staleUser', ticker: TICKER, action: 'buy', shares: 5, createdAt: eightDaysAgo },
    { id: 'pm_t6', userId: 'pm_ipoUser', ticker: IPO_TICKER, action: 'buy', shares: 5, createdAt: now },
    { id: 'pm_t7', userId: 'pm_dust', ticker: TICKER, action: 'sell', shares: 0.004, createdAt: now },
    { id: 'pm_t9', userId: 'pm_washed', ticker: TICKER, action: 'buy', shares: 5000, createdAt: now },
    { id: 'pm_t10', userId: 'pm_shorter', ticker: TICKER, action: 'buy', shares: 5000, createdAt: now },
    { id: 'pm_t11', userId: 'pm_locked', ticker: TICKER, action: 'sell', shares: 3000, createdAt: now },
    { id: 'pm_t8', userId: 'pm_dumper', ticker: DUMP_TICKER, action: 'sell', shares: 1500, createdAt: now },
  ];
  for (const o of orders) {
    const { id, ...rest } = o;
    await db
      .collection('preMarketOrders')
      .doc(id)
      .set({
        ...rest,
        status: 'PENDING',
        allowPartialFills: false,
        executedAt: null,
        executedPrice: null,
        filledShares: null,
      });
  }

  // A stop loss triggered by the open. Deliberately on a ticker the auction is
  // NOT pricing, and in a different fund from TICKER, so its price move and the
  // auction's stay independent and each trailing check stays exact.
  const stopBase = marketSnap.data().prices?.[STOP_TICKER];
  if (!stopBase) throw new Error(`No price for ${STOP_TICKER} — re-seed the emulator`);
  await db
    .collection('limitOrders')
    .doc('pm_stop1')
    .set({
      userId: 'pm_stopper',
      ticker: STOP_TICKER,
      type: 'STOP_LOSS',
      shares: 10,
      limitPrice: round2(stopBase * 1.2), // above spot -> triggers at open
      status: 'PENDING',
      filledShares: 0,
      allowPartialFills: false,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  const stopEtf = CHARACTERS.find((c) => c.isETF && c.trailingFactors?.some((tf) => tf.ticker === STOP_TICKER));
  if (!stopEtf) throw new Error(`${STOP_TICKER} is not in any ETF — pick a constituent`);
  const stopEtfCoefficient = stopEtf.trailingFactors!.find((tf) => tf.ticker === STOP_TICKER)!.coefficient;
  const stopEtfBefore = marketSnap.data().prices[stopEtf.ticker];

  // Parent fund of TICKER, captured before the auction so the trailing check
  // below has a baseline.
  const parentEtf = CHARACTERS.find((c) => c.isETF && c.trailingFactors?.some((tf) => tf.ticker === TICKER));
  if (!parentEtf) throw new Error(`${TICKER} is not in any ETF — pick a constituent`);
  const etfCoefficient = parentEtf.trailingFactors!.find((tf) => tf.ticker === TICKER)!.coefficient;
  const etfPriceBefore = (await db.collection('market').doc('current').get()).data().prices[parentEtf.ticker];

  // ── Run the auction ────────────────────────────────────────────────────
  console.log('\nRunning runMarketOpenProcessing...\n');
  // A run that starts while another holds the lock must stand down. The lock
  // is planted by hand: two real runs only overlap if the timing lines up,
  // which on a slow CI box it often doesn't.
  const lockRef = db.collection('botState').doc('openingAuction');
  await lockRef.set({ token: 'held-by-test', at: Date.now() });
  const blocked = await runMarketOpenProcessing('test-blocked');
  check('a run stands down while another holds the lock', 'skipped' in blocked, JSON.stringify(blocked));
  check("the stood-down run left the other run's lock alone", (await lockRef.get()).data()?.token === 'held-by-test');
  await lockRef.delete();

  // Two runs at once (a repeated schedule delivery, or the admin retry during
  // a slow run). Whichever gets the lock does the work; the other either stands
  // down or, if it only starts after the first finished, finds nothing left.
  // The opening-price check below catches a double push either way.
  const runs = await Promise.all([runMarketOpenProcessing('test'), runMarketOpenProcessing('test-duplicate')]);
  console.log('Summary:', JSON.stringify(runs), '\n');
  const didWork = (r: (typeof runs)[number]) =>
    !('skipped' in r) && r.pmFilled + r.pmFailed + r.pmExpired + r.stopLossFilled + r.stopLossSkipped > 0;
  const workers = runs.filter(didWork);
  check('only one of two simultaneous runs does the work', workers.length === 1, JSON.stringify(runs));
  const summary = workers[0] ?? runs[0]!;

  // ── Expected opening price: only fillable demand moves it ──────────────
  // richBuyer 50 + partialBuyer ~10 fillable - seller 30 ≈ net +30. The
  // phantom 5000-share order must contribute nothing.
  const estAsk = basePrice * (1 + BID_ASK_SPREAD / 2);
  const partialFillable = Math.floor((users.pm_partialBuyer.cash / estAsk) * 100) / 100;
  const netDemand = 50 + partialFillable - 30;
  const expectedOpen = round2(Math.min(basePrice + calculateMarginalImpact(basePrice, netDemand, 0), basePrice * 1.05));
  const phantomCapOpen = round2(basePrice * 1.05); // where the price would land if the 5000-share phantom counted

  const post = await db.collection('market').doc('current').get();
  const openPrice = post.data().prices[TICKER];
  check(
    `opening price excludes phantom demand (got $${openPrice}, expected $${expectedOpen}, phantom would force $${phantomCapOpen})`,
    Math.abs(openPrice - expectedOpen) < 0.011 && openPrice < phantomCapOpen,
    `open=${openPrice}`,
  );

  for (const [id, reason] of [
    ['pm_t9', 'Wash rule cooldown active on this ticker'],
    ['pm_t10', 'Short position open on this ticker'],
    ['pm_t11', 'Insufficient shares'],
  ] as const) {
    const o = (await db.collection('preMarketOrders').doc(id).get()).data();
    check(
      `${id} is refused before it can move the open`,
      o.status === 'FAILED' && o.failReason === reason,
      o.failReason,
    );
  }

  // Until 2026-08-07 the auction moved only the traded ticker, so a fund whose
  // members all opened higher still opened flat.
  const etfPriceAfter = post.data().prices[parentEtf.ticker];
  const openChange = (openPrice - basePrice) / basePrice;
  const expectedEtf = round2(etfPriceBefore * (1 + openChange * etfCoefficient));
  check(
    `parent ETF ${parentEtf.ticker} trailed the opening cross`,
    Math.abs(etfPriceAfter - expectedEtf) < 0.011 && etfPriceAfter !== etfPriceBefore,
    `${etfPriceBefore} -> ${etfPriceAfter}, expected ~${expectedEtf}`,
  );

  // ── Stop-loss sweep (runs on the opening prices, after the auction) ────
  check(
    'stop loss triggered by the open filled',
    summary.stopLossFilled === 1 && summary.stopLossSkipped === 0,
    JSON.stringify(summary),
  );
  const stopOrder = (await db.collection('limitOrders').doc('pm_stop1').get()).data();
  check(
    'stop-loss order marked FILLED',
    stopOrder.status === 'FILLED' && stopOrder.filledShares === 10,
    JSON.stringify(stopOrder),
  );
  const stopUser = (await db.collection('users').doc('pm_stopper').get()).data();
  check(
    'stop-loss seller left with 10 shares and cash credited',
    stopUser.holdings[STOP_TICKER] === 10 && stopUser.cash > 0,
    `holdings=${stopUser.holdings[STOP_TICKER]} cash=${stopUser.cash}`,
  );
  check(
    'stop-loss fill tagged source=stop_loss',
    (await db.collection('trades').where('uid', '==', 'pm_stopper').get()).docs[0]?.data().source === 'stop_loss',
  );
  // Partial exit: 10 of 20 sold, so the lot ledger has to come down to match
  // rather than keep describing the whole original position.
  const stopLot = stopUser.holdingCohorts?.[STOP_TICKER];
  check(
    'stop-loss sweep decremented the dividend lot to the remaining shares',
    !!stopLot && (stopLot.pending || []).reduce((s: Loose, p: Loose) => s + p.shares, 0) === 10,
    JSON.stringify(stopLot),
  );

  // The sweep is a third fill lane and was not propagating to funds until
  // 2026-08-07 — the member dropped, its fund did not.
  const stopAfter = post.data().prices[STOP_TICKER];
  const stopEtfAfter = post.data().prices[stopEtf.ticker];
  const stopChange = (stopAfter - stopBase) / stopBase;
  const expectedStopEtf = round2(stopEtfBefore * (1 + stopChange * stopEtfCoefficient));
  check(`stop-loss sell pushed ${STOP_TICKER} down`, stopAfter < stopBase, `${stopBase} -> ${stopAfter}`);
  check(
    `parent ETF ${stopEtf.ticker} trailed the stop-loss fill`,
    Math.abs(stopEtfAfter - expectedStopEtf) < 0.011 && stopEtfAfter < stopEtfBefore,
    `${stopEtfBefore} -> ${stopEtfAfter}, expected ~${expectedStopEtf}`,
  );

  const get = async (id: string) => (await db.collection('preMarketOrders').doc(id).get()).data();

  const t1 = await get('pm_t1');
  const askPrice = round2(openPrice * (1 + BID_ASK_SPREAD / 2));
  check(
    `rich buyer FILLED at opening ask ($${askPrice})`,
    t1.status === 'FILLED' && Math.abs(t1.executedPrice - askPrice) < 0.011,
    JSON.stringify(t1),
  );
  const richUser = (await db.collection('users').doc('pm_richBuyer').get()).data();
  check(
    'rich buyer holdings = 50 and cash deducted',
    richUser.holdings[TICKER] === 50 && Math.abs(richUser.cash - (100000 - t1.executedPrice * 50)) < 0.02,
    `cash=${richUser.cash}`,
  );
  check(
    'rich buyer lastBuyTime set (45s hold applies at open)',
    !!richUser.lastBuyTime?.[TICKER],
    JSON.stringify(richUser.lastBuyTime || {}),
  );
  // Auction fills have to keep the same lot ledger a manual trade keeps, or the
  // next dividend run opens a fresh lot and restarts the buyer's 10-day clock.
  const richLot = richUser.holdingCohorts?.[TICKER];
  check(
    'auction buy opened a dividend lot for the filled shares',
    !!richLot && (richLot.pending || []).reduce((s: Loose, p: Loose) => s + p.shares, 0) === 50,
    JSON.stringify(richLot),
  );
  // Opening Bell: the fill counts in the week the reopen starts.
  const bellWeek = richUser.weeklyMissions?.[auctionWeekId()];
  check(
    'auction buy counts toward Opening Bell',
    bellWeek?.auctionBuys?.[TICKER]?.shares === 50,
    JSON.stringify(richUser.weeklyMissions),
  );

  const t2 = await get('pm_t2');
  check(
    'phantom zero-cash buy FAILED with Insufficient cash',
    t2.status === 'FAILED' && /Insufficient cash/.test(t2.failReason || ''),
    JSON.stringify(t2),
  );

  const t3 = await get('pm_t3');
  check('sell FILLED at opening bid', t3.status === 'FILLED' && t3.filledShares === 30, JSON.stringify(t3));
  const sellerUser = (await db.collection('users').doc('pm_seller').get()).data();
  check(
    'seller holdings cleared and cash credited',
    !sellerUser.holdings?.[TICKER] && sellerUser.cash > 0,
    `cash=${sellerUser.cash}`,
  );
  check(
    'auction sell dropped the dividend lot with the position',
    sellerUser.holdingCohorts?.[TICKER] === undefined,
    JSON.stringify(sellerUser.holdingCohorts?.[TICKER] ?? null),
  );

  const t4 = await get('pm_t4');
  check(
    'oversized buy PARTIALLY_FILLED (clamped to cash, not failed)',
    t4.status === 'PARTIALLY_FILLED' && t4.filledShares > 0 && t4.filledShares < 100,
    JSON.stringify(t4),
  );

  const t5 = await get('pm_t5');
  check('week-old stranded order EXPIRED', t5.status === 'EXPIRED', JSON.stringify(t5));

  const t6 = await get('pm_t6');
  check(
    'unlaunched IPO ticker order FAILED with IPO reason',
    t6.status === 'FAILED' && /IPO/.test(t6.failReason || ''),
    JSON.stringify(t6),
  );

  const t7 = await get('pm_t7');
  check(
    'dust sell FILLED rather than rejected as too small',
    t7.status === 'FILLED' && Math.abs(t7.filledShares - 0.004) < 1e-9,
    JSON.stringify(t7),
  );
  const dustUser = (await db.collection('users').doc('pm_dust').get()).data();
  check(
    'dust position fully closed, not left as an unsellable speck',
    !dustUser.holdings?.[TICKER] && dustUser.cash > 0,
    JSON.stringify(dustUser.holdings || {}),
  );

  // ── The auction keeps the 24h history and arms the wash rule ───────────
  // It wrote neither until 2026-11-12, so a dump at the open could be bought
  // straight back at 21:00 and never touched the daily allowance.
  const dumper = (await db.collection('users').doc('pm_dumper').get()).data();
  const dumpEntry = dumper.tickerTradeHistory?.[DUMP_TICKER]?.sell?.[0];
  check(
    'auction dump booked its share of the opening move',
    dumpEntry?.shares === 1500 && dumpEntry?.impact >= 0.04,
    JSON.stringify(dumpEntry),
  );
  check(
    'auction dump armed the wash rule and the short-after-dump block',
    !!dumper.lastHeavySell?.[DUMP_TICKER] && !!dumper.lastHeavyExit?.[DUMP_TICKER],
    JSON.stringify({ sell: dumper.lastHeavySell, exit: dumper.lastHeavyExit }),
  );
  const buyEntry = (await db.collection('users').doc('pm_richBuyer').get()).data().tickerTradeHistory?.[TICKER]
    ?.buy?.[0];
  check('auction buy on the side that moved the open booked impact', buyEntry?.impact > 0, JSON.stringify(buyEntry));
  const outvoted = sellerUser.tickerTradeHistory?.[TICKER]?.sell?.[0];
  check(
    'auction sell against the move booked no impact and armed nothing',
    outvoted?.shares === 30 && outvoted?.impact === 0 && !sellerUser.lastHeavySell?.[TICKER],
    JSON.stringify(outvoted),
  );

  const leftover = await db.collection('preMarketOrders').where('status', '==', 'PENDING').get();
  check('no PENDING pre-market orders remain', leftover.empty, `${leftover.size} left`);
}

it('pre-market auction', main);
