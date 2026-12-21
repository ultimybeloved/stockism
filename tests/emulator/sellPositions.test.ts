// sellPositions, the portfolio's select-and-sell, against the LOCAL emulator.
// Run via: npm run test:sellpositions
//
// Each stock in a batch must be an ordinary sale (trade record, cash, holdings
// gone), the 3-second gap is skipped only between the batch's own sales, and
// one stock that can't sell never stops the others.
import { it } from 'vitest';
import { createRequire } from 'module';
import { check, type Loose } from './harness';

const require = createRequire(import.meta.url);
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'stockism-abb28';
const admin = require('../../functions/node_modules/firebase-admin');
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const db = admin.firestore();

const { sellPositions, SELL_POSITIONS_MAX } =
  require('../../functions/src/trading/sellPositions') as typeof import('../../functions/src/trading/sellPositions');
const { isWeeklyTradingHalt } =
  require('../../functions/src/shared/constants') as typeof import('../../functions/src/shared/constants');

type Result = { ticker: string; ok: boolean; shares?: number; proceeds?: number; error?: string };
let ipSeed = 0;
const ctx = (uid: string) => ({ auth: { uid }, rawRequest: { ip: `198.51.100.${++ipSeed}` } }) as never;
const sell = async (uid: string, tickers: unknown) =>
  ((await sellPositions.run({ tickers } as never, ctx(uid))) as { results: Result[] }).results;
const refusal = async (uid: string, tickers: unknown) => {
  try {
    await sellPositions.run({ tickers } as never, ctx(uid));
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};
const setUser = (uid: string, data: Record<string, unknown>) =>
  db
    .collection('users')
    .doc(uid)
    .set({ displayName: uid, ...data });
const getUser = async (uid: string) => (await db.collection('users').doc(uid).get()).data();
const tradesOf = async (uid: string) =>
  (await db.collection('trades').where('uid', '==', uid).get()).docs.map((d: { data: () => Loose }) => d.data());
const byTicker = (results: Result[], t: string) => results.find((r) => r.ticker === t);

const PRICES = { GUN: 85, GOO: 85, SAM: 60, JAY: 30, DOO: 10, LAND: 5 };
const LONG_AGO = Date.now() - 60 * 60 * 1000;

async function main() {
  if (isWeeklyTradingHalt()) throw new Error('The weekly trading halt is active. Re-run outside it.');
  await db
    .collection('market')
    .doc('current')
    .set({
      prices: PRICES,
      launchedTickers: [],
      marketHalted: false,
      haltedTickers: { LAND: { resumeAt: Date.now() + 10 * 60 * 1000, reason: 'test' } },
    });
  await db.collection('market').doc('priceHistory').set({});

  // ── A batch sells every stock, one ordinary sale each ──
  await setUser('sp_all', {
    cash: 0,
    holdings: { GUN: 1, GOO: 1, SAM: 2, JAY: 0.7 + 0.1 },
    costBasis: { GUN: 80, GOO: 80, SAM: 50, JAY: 20 },
    lastTradeTime: LONG_AGO,
  });
  const r1 = await sell('sp_all', ['GUN', 'GOO', 'SAM', 'JAY']);
  const u1 = await getUser('sp_all');
  check('every stock in the batch sells, with no cooldown between them', r1.length === 4 && r1.every((r) => r.ok), r1);
  check(
    'the positions are gone',
    ['GUN', 'GOO', 'SAM', 'JAY'].every((t) => !(u1.holdings?.[t] > 0)),
    u1.holdings,
  );
  const proceeds = r1.reduce((s, r) => s + (r.proceeds || 0), 0);
  check('the cash is what the sales report', Math.abs(u1.cash - proceeds) < 0.01, { cash: u1.cash, proceeds });
  check('a float-crumb position sells in full', byTicker(r1, 'JAY')?.shares === 0.8, byTicker(r1, 'JAY'));
  const trades1 = await tradesOf('sp_all');
  check(
    'each sale is a normal trade record, placed by hand',
    trades1.length === 4 && trades1.every((t: Loose) => t.action === 'sell' && !t.source),
    trades1.map((t: Loose) => [t.ticker, t.action, t.source]),
  );

  // ── The gap since the last trade still applies to the batch ──
  const tooSoon = await refusal('sp_all', ['GUN']);
  check('a batch right after a trade waits out the cooldown', !!tooSoon && /cooldown/i.test(tooSoon), tooSoon);

  // ── One stock that can't sell never stops the rest ──
  await setUser('sp_mixed', {
    cash: 0,
    holdings: { GUN: 3, GOO: 2, LAND: 4, DOO: 5 },
    costBasis: { GUN: 80, GOO: 80, LAND: 5, DOO: 10 },
    ipoLockup: { GUN: { shares: 1, until: Date.now() + 3600000 }, GOO: { shares: 2, until: Date.now() + 3600000 } },
    lastTradeTime: LONG_AGO,
  });
  const r2 = await sell('sp_mixed', ['GUN', 'GOO', 'LAND', 'SAM', 'DOO']);
  const u2 = await getUser('sp_mixed');
  check('locked shares stay behind', byTicker(r2, 'GUN')?.ok && u2.holdings?.GUN === 1, [
    byTicker(r2, 'GUN'),
    u2.holdings,
  ]);
  check(
    'an all-locked stock is reported, not sold',
    !byTicker(r2, 'GOO')?.ok && u2.holdings?.GOO === 2,
    byTicker(r2, 'GOO'),
  );
  check(
    'a paused stock is reported, not sold',
    !byTicker(r2, 'LAND')?.ok && /halted/i.test(byTicker(r2, 'LAND')?.error || '') && u2.holdings?.LAND === 4,
    byTicker(r2, 'LAND'),
  );
  check('a stock they never owned is reported', !byTicker(r2, 'SAM')?.ok, byTicker(r2, 'SAM'));
  check(
    'the stock after the failures still sells',
    byTicker(r2, 'DOO')?.ok && !(u2.holdings?.DOO > 0),
    byTicker(r2, 'DOO'),
  );

  // ── Refused outright ──
  await setUser('sp_banned', { cash: 0, holdings: { GUN: 1 }, isBanned: true, lastTradeTime: LONG_AGO });
  check('a banned player sells nothing', !!(await refusal('sp_banned', ['GUN'])));
  await setUser('sp_wall', { cash: 0, holdings: { GUN: 1 }, requiresDiscordLink: true, lastTradeTime: LONG_AGO });
  check('the Discord wall holds', /Discord/i.test((await refusal('sp_wall', ['GUN'])) || ''));
  check(
    'junk lists are refused',
    !!(await refusal('sp_mixed', [])) &&
      !!(await refusal('sp_mixed', 'GUN')) &&
      !!(await refusal('sp_mixed', ['GUN', 'NOPE'])) &&
      !!(await refusal('sp_mixed', Array(SELL_POSITIONS_MAX + 1).fill('GUN'))),
  );
  check(
    'signed-out callers are refused',
    await sellPositions.run({ tickers: ['GUN'] } as never, {} as never).then(
      () => false,
      () => true,
    ),
  );
}

it('sellPositions', main);
