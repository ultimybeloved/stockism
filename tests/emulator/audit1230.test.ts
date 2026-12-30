// The 2026-12-30 audit's smaller server fixes, against the LOCAL emulator. Never
// touches production. Run: npm run test:audit1230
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

const { ADMIN_UID } =
  require('../../functions/src/shared/constants') as typeof import('../../functions/src/shared/constants');
const { cancelEventMarket } =
  require('../../functions/src/predictions/eventMarket') as typeof import('../../functions/src/predictions/eventMarket');
const { adminSetMargin, adminSetHolding } =
  require('../../functions/src/admin/adminUserEdit') as typeof import('../../functions/src/admin/adminUserEdit');
const { addWatchedIP, trackWatchedIpTrade } =
  require('../../functions/src/moderation/watchlist') as typeof import('../../functions/src/moderation/watchlist');
const { closesAt, dailyClosesRef } =
  require('../../functions/src/shared/marketData') as typeof import('../../functions/src/shared/marketData');
const { checkPriceAlerts } =
  require('../../functions/src/market/alerts') as typeof import('../../functions/src/market/alerts');
const { executeTrade } =
  require('../../functions/src/trading/trading') as typeof import('../../functions/src/trading/trading');

const T = 'JAY';
const HOUR = 3600000;
const ctx = (uid: string) => ({ auth: { uid }, rawRequest: { ip: '203.0.113.50' } }) as never;
const run = (fn: unknown, data: unknown, uid = ADMIN_UID) =>
  (fn as { run: (d: unknown, c: never) => Promise<Loose> }).run(data, ctx(uid));
const user = (uid: string) => db.collection('users').doc(uid);
const read = async (uid: string) => (await user(uid).get()).data();
const seedMarket = () =>
  db
    .collection('market')
    .doc('current')
    .set({ prices: { [T]: 100 }, launchedTickers: [], marketHalted: false, haltedTickers: {} });

it('a long-term market whose refunds stopped part way can be finished', async () => {
  // Canceled, one holder refunded, then the run died before the other.
  const market = {
    id: 'evt_x',
    type: 'event',
    question: 'Q',
    options: ['Yes', 'No'],
    q: [5, 5],
    b: 100,
    cancelled: true,
  };
  await db
    .collection('predictions')
    .doc('current')
    .set({ list: [market] });
  await user('ev_done').set({ cash: 50, eventPositions: { evt_x: { shares: {}, costBasis: 0, settled: true } } });
  await user('ev_left').set({ cash: 10, eventPositions: { evt_x: { shares: { Yes: 5 }, costBasis: 30 } } });

  const r = await run(cancelEventMarket, { marketId: 'evt_x' });
  check('only the missed holder is refunded', r.refunded === 1 && (await read('ev_left')).cash === 40, r);
  check('the refunded one is left alone', (await read('ev_done')).cash === 50);
  const again = await run(cancelEventMarket, { marketId: 'evt_x' }).catch((e: Error) => e.message);
  check('a finished one says so', /already canceled/i.test(String(again)), again);
});

it('forgiven margin debt counts as free money', async () => {
  await user('mg').set({ displayName: 'mg', cash: 5, marginEnabled: true, marginUsed: 400, grantedValue: 0 });
  await run(adminSetMargin, { userId: 'mg', enabled: false, clearDebt: true });
  const u = await read('mg');
  check('debt gone, booked as granted', u.marginUsed === 0 && u.grantedValue === 400, u);
});

it('clearing a holding clears the records that go with it', async () => {
  await seedMarket();
  await user('hd').set({
    displayName: 'hd',
    cash: 5,
    holdings: { [T]: 4 },
    costBasis: { [T]: 90 },
    lowestWhileHolding: { [T]: 80 },
    ipoLockup: { [T]: { shares: 4, until: Date.now() + HOUR } },
  });
  await run(adminSetHolding, { userId: 'hd', ticker: T, shares: 0 });
  const u = await read('hd');
  check(
    'nothing left for the stock',
    [u.holdings, u.costBasis, u.lowestWhileHolding, u.ipoLockup].every((m) => m?.[T] === undefined),
    u,
  );
});

it('a watched IPv6 connection matches whichever address it trades from', async () => {
  await db
    .collection('watchedUsers')
    .doc('w1')
    .set({ displayName: 'w1', isActive: true, linkedAccounts: [], knownIPs: {} });
  await run(addWatchedIP, { userId: 'w1', ip: '2001:db8:85a3:12:aaaa:bbbb:cccc:1' });
  await trackWatchedIpTrade('alt1', 'Alt', '2001:db8:85a3:12:1111:2222:3333:4');
  const linked = (await db.collection('watchedUsers').doc('w1').get()).data().linkedAccounts;
  check('the other account is linked', linked.length === 1 && linked[0].uid === 'alt1', linked);
});

it('the price at a past moment comes from the last close by then', async () => {
  await dailyClosesRef('2026-12').set({ closes: { '2026-12-28': { [T]: 90 }, '2026-12-29': { [T]: 95 } } });
  const at = (iso: string) => closesAt(Date.parse(iso)).then((c) => c[T]);
  check('from 21:00 it is that day', (await at('2026-12-29T21:00:02Z')) === 95);
  check('before 21:00 it is the day before', (await at('2026-12-29T12:00:00Z')) === 90);
  check('a day with no record gives nothing', (await at('2026-12-20T22:00:00Z')) === undefined);
});

it('one broken price alert does not stop the ones after it', async () => {
  await seedMarket();
  await db.collection('market').doc('priceHistory').set({});
  const alert = { ticker: T, direction: 'above', triggered: false, createdAt: admin.firestore.Timestamp.now() };
  await user('al_a')
    .collection('priceAlerts')
    .doc('1')
    .set({ ...alert }); // no target price
  await user('al_a')
    .collection('priceAlerts')
    .doc('2')
    .set({ ...alert, targetPrice: 'x' });
  await user('al_b').set({ displayName: 'b' });
  await user('al_b')
    .collection('priceAlerts')
    .doc('1')
    .set({ ...alert, targetPrice: 50 });
  await (checkPriceAlerts as unknown as { run: (d: unknown, c: unknown) => Promise<unknown> }).run({}, {});
  const b = (await user('al_b').collection('priceAlerts').doc('1').get()).data();
  check('the good alert fired', b.triggered === true, b);
});

it('a sale saves what the shares cost', async () => {
  await seedMarket();
  await db.collection('market').doc('priceHistory').set({});
  await user('sl').set({
    displayName: 'sl',
    cash: 1000,
    createdAt: Date.now() - 60 * 24 * HOUR,
    holdings: { [T]: 10 },
    costBasis: { [T]: 80 },
    shorts: {},
  });
  await run(executeTrade, { ticker: T, action: 'sell', amount: 2 }, 'sl');
  const t = (await db.collection('trades').where('uid', '==', 'sl').get()).docs[0].data();
  check('the trade record has it', t.costBasisAtTrade === 80, t);
  const log = (await read('sl')).transactionLog.at(-1);
  check('the admin log has the profit', Math.abs(log.totalProfit - (t.price - 80) * 2) < 0.011, log);
});
