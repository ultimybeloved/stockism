// Proves the daily drop cannot move prices while the market is halted, against
// the LOCAL Firebase emulator. Never touches production.
//
// Run via: npm run test:drophalt
//
// Why this exists: the drop claim had NO halt check at all until 2026-08-21. It
// grants free shares and then applies buy-side price impact, so claiming during
// a chapter review moved prices while players were told the market was frozen.
// It did that ~15 times across ~40 stocks on 2026-08-20 and nothing said so,
// because those points carried no source tag. The fix keeps the gift and drops
// the price impact. This proves it, for both the weekly halt and a manual one.
//
// Checks:
//   1. No halt: a claim grants shares AND moves prices, tagged 'daily_drop'
//   2. Weekly halt: shares still granted, prices frozen, no new history points
//   3. Manual halt: same
//   4. The tag is present, so this mover is identifiable on a chart

import { it } from 'vitest';
import { createRequire } from 'module';
import { check, type Loose } from './harness';

const require = createRequire(import.meta.url);

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'stockism-abb28';

const crypto = require('crypto');
const admin = require('../../functions/node_modules/firebase-admin');
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const db = admin.firestore();

// A real Ed25519 keypair, so verifyKey exercises the genuine crypto path.
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
process.env.DISCORD_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'der' }).slice(-32).toString('hex');
process.env.DISCORD_BOT_TOKEN = 'test-token';

// Discord is not reachable from the emulator. Stub the transport BEFORE the
// handler is required, or every deferred reply sits waiting on a real socket.
const axios = require('../../functions/node_modules/axios');
for (const method of ['get', 'post', 'patch', 'put', 'delete', 'request']) {
  axios[method] = async () => ({ data: {}, status: 200 });
}

// isWeeklyTradingHalt reads the wall clock, and the handler destructures it at
// require time — so it has to be swapped before the require below, not after.
// The constants module's exports are read-only, so the cached module is
// replaced with a copy that carries the stub.
const constantsPath = require.resolve('../../functions/src/shared/constants');
const constants = require(constantsPath);
let weeklyHalt = false;
require.cache[constantsPath]!.exports = { ...constants, isWeeklyTradingHalt: () => weeklyHalt };

const { discordInteractions } =
  require('../../functions/src/discord/discordInteractions') as typeof import('../../functions/src/discord/discordInteractions');
const { CHARACTERS } =
  require('../../functions/src/shared/characters') as typeof import('../../functions/src/shared/characters');

const DISCORD_ID = 'drop-halt-tester';
const UID = 'drop_halt_uid';

// Discord snowflake for "now", so the 72-hour expiry check passes.
const freshMessageId = () => String(BigInt(Date.now() - 1420070400000) << 22n);

type Handler = (req: unknown, res: unknown) => unknown;
const handler = discordInteractions as unknown as Handler & { run?: Handler };

const callClaim = (messageId: string) =>
  new Promise<void>((resolve) => {
    const body = {
      type: 3,
      application_id: 'app-id',
      token: `tok-${Math.random()}`,
      data: { custom_id: 'claim_daily_stock' },
      member: { user: { id: DISCORD_ID } },
      message: { id: messageId },
    };
    const rawBody = Buffer.from(JSON.stringify(body));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = crypto.sign(null, Buffer.concat([Buffer.from(timestamp), rawBody]), privateKey).toString('hex');

    let settled = false;
    const res = {
      statusCode: 200,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      send() {
        return this;
      },
      json() {
        return this;
      },
    };
    const req = {
      method: 'POST',
      rawBody,
      body,
      headers: { 'x-signature-ed25519': signature, 'x-signature-timestamp': timestamp },
    };

    // The handler answers Discord immediately and keeps working, so wait on the
    // returned promise rather than on the response.
    const done = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    Promise.resolve(handler.run ? handler.run(req, res) : handler(req, res))
      .then(done)
      .catch((err) => {
        console.log('    (handler finished with:', err.message + ')');
        done();
      });
  });

const marketRef = db.collection('market').doc('current');
const histRef = db.collection('market').doc('priceHistory');

const readState = async () => {
  const prices = (await marketRef.get()).data().prices || {};
  const hist = (await histRef.get()).data() || {};
  const user: Loose = (await db.collection('users').doc(UID).get()).data() || {};
  const dropPoints = Object.values(hist)
    .filter(Array.isArray)
    .flat()
    .filter((p) => p && p.source === 'daily_drop');
  const shares = Object.values(user.holdings || {}).reduce((a: number, b: Loose) => a + b, 0);
  // Dividend/exit-loyalty lots across every ticker, and the claim ledger that
  // is pruned to the 72-hour window.
  const lotShares = Object.values(user.holdingCohorts || {}).reduce(
    (a: number, c: Loose) =>
      a + (c.eligible || 0) + (c.pending || []).reduce((s: Loose, p: Loose) => s + (p.shares || 0), 0),
    0,
  );
  const claimed = (user.claimedDailyStockMessages || []).length;
  return { prices, dropPoints, shares, lotShares, claimed };
};

async function seed() {
  // Whole roster priced, so the drop's rarity tiers behave like production.
  const prices: Record<string, number> = {};
  for (const c of CHARACTERS) if (!c.ipoRequired) prices[c.ticker] = c.basePrice;
  await marketRef.set({ prices, launchedTickers: [], marketHalted: false });
  await histRef.set({});
  await db
    .collection('users')
    .doc(UID)
    .set({
      discordId: DISCORD_ID,
      displayName: 'Drop Halt Tester',
      cash: 10000,
      holdings: {},
      claimedDailyStockMessages: [],
      createdAt: admin.firestore.Timestamp.fromMillis(Date.now() - 30 * 86400000),
    });
}

async function claimUnder(label: string, { weekly = false, manual = false }) {
  weeklyHalt = weekly;
  await marketRef.update({ marketHalted: manual });
  const before = await readState();
  await callClaim(freshMessageId());
  const after = await readState();

  const moved = Object.keys(after.prices).filter((t) => after.prices[t] !== before.prices[t]);
  return {
    label,
    moved,
    granted: after.shares - before.shares,
    lotGranted: after.lotShares - before.lotShares,
    claimed: after.claimed,
    newDropPoints: after.dropPoints.length - before.dropPoints.length,
  };
}

async function main() {
  await seed();

  console.log('\n--- No halt: the drop should behave normally ---');
  const open = await claimUnder('open market', {});
  check('shares were granted', open.granted > 0, `granted ${open.granted}`);
  // A drop is the sixth way to acquire shares, and it was not opening dividend
  // lots for them — so the next dividend run found them unaccounted and opened
  // a FRESH lot, restarting the holder's 10-day clock from that run.
  check(
    'drop shares opened matching dividend lots',
    Math.abs(open.lotGranted - open.granted) < 1e-6,
    `granted ${open.granted} shares but ${open.lotGranted} in lots`,
  );
  check('prices moved', open.moved.length > 0, `moved ${open.moved.length} tickers`);
  check('the points are tagged daily_drop', open.newDropPoints > 0, `${open.newDropPoints} tagged points`);
  check(
    // >= not ===: a nudge that rounds to the same cent (often a crew ETF
    // following one member) still writes a point, at an unchanged price.
    'a point for every moved ticker',
    open.newDropPoints >= open.moved.length,
    `${open.newDropPoints} points vs ${open.moved.length} moved`,
  );

  console.log('\n--- Weekly chapter-review halt ---');
  const weekly = await claimUnder('weekly halt', { weekly: true });
  check('shares are STILL granted (a drop is a gift)', weekly.granted > 0, `granted ${weekly.granted}`);
  check('NO price moved', weekly.moved.length === 0, `moved: ${weekly.moved.join(', ')}`);
  check('no price-history points written', weekly.newDropPoints === 0, `${weekly.newDropPoints} points`);

  console.log('\n--- Manual admin halt ---');
  const manual = await claimUnder('manual halt', { manual: true });
  check('shares are still granted', manual.granted > 0, `granted ${manual.granted}`);
  check('NO price moved', manual.moved.length === 0, `moved: ${manual.moved.join(', ')}`);
  check('no price-history points written', manual.newDropPoints === 0, `${manual.newDropPoints} points`);

  console.log('\n--- Back to open, to prove the gate released ---');
  const reopened = await claimUnder('reopened', {});
  check('prices move again once the halt lifts', reopened.moved.length > 0, `moved ${reopened.moved.length} tickers`);

  console.log('\n--- Short on every stock: the whole claim pays cash ---');
  const userRef = db.collection('users').doc(UID);
  const shorts = Object.fromEntries(CHARACTERS.map((c) => [c.ticker, { shares: 1, costBasis: 1, margin: 1 }]));
  await userRef.update({ shorts, cash: 10000, grantedValue: 0 });
  const allShort = await claimUnder('all shorted', {});
  const paidUser: Loose = (await userRef.get()).data();
  const paid = paidUser.cash - 10000;
  check('no shares were granted', allShort.granted === 0, `granted ${allShort.granted}`);
  check('cash was paid', paid > 0, `paid ${paid}`);
  check(
    'the cash is booked as granted, once',
    Math.abs(paidUser.grantedValue - paid) < 0.01,
    `${paidUser.grantedValue}`,
  );
  check('no price moved for a cash payout', allShort.moved.length === 0, `moved: ${allShort.moved.join(', ')}`);
  const cashRows = (await db.collection('ledger').where('uid', '==', UID).get()).docs
    .map((d: Loose) => d.data())
    .filter((e: Loose) => e.type === 'daily_drop' && e.account === 'cash');
  check(
    'one cash ledger entry matches the balance',
    cashRows.length === 1 && Math.abs(cashRows[0].amount - paid) < 0.01 && cashRows[0].cashAfter === paidUser.cash,
    JSON.stringify(cashRows),
  );

  console.log('\n--- Short on all but the cheapest: shares and cash in one claim ---');
  // Everything shorted but one cheap stock, which swaps in for one pull of
  // each claim at most; the rest pays cash.
  const cheapest = [...CHARACTERS].filter((c) => !c.ipoRequired).sort((a, b) => a.basePrice - b.basePrice)[0]!;
  const { [cheapest.ticker]: _, ...allButOne } = shorts;
  await userRef.update({ shorts: allButOne, cash: 10000, grantedValue: 0 });
  const mixed = await claimUnder('mixed', {});
  const mixedUser: Loose = (await userRef.get()).data();
  const sharesValue = mixedUser.lastDailyStockResult.picks.reduce(
    (s: number, p: Loose) => s + p.shares * p.currentPrice,
    0,
  );
  check('shares were granted too', mixed.granted > 0, `granted ${mixed.granted}`);
  check(
    'granted value covers the shares and the cash',
    Math.abs(mixedUser.grantedValue - (sharesValue + mixedUser.cash - 10000)) < 0.02,
    `${mixedUser.grantedValue} vs ${sharesValue} + ${mixedUser.cash - 10000}`,
  );
  await userRef.update({ shorts: {} });

  console.log('\n--- The claim ledger stays bounded ---');
  // claimedDailyStockMessages only exists to stop a drop being claimed twice,
  // and a drop older than the 72-hour window is refused by the expiry check
  // anyway. It used to arrayUnion forever, so it grew by one entry per claim
  // for the life of the account. Anything past the window is now pruned.
  const ancient = String(BigInt(Date.now() - 1420070400000 - 40 * 86400000) << 22n);
  await db
    .collection('users')
    .doc(UID)
    .update({ claimedDailyStockMessages: [ancient] });
  const recent = freshMessageId();
  await callClaim(recent);
  const ledger = ((await db.collection('users').doc(UID).get()).data() || {}).claimedDailyStockMessages || [];
  check('a 40-day-old claim entry is pruned', !ledger.includes(ancient), `ledger: ${ledger.length} entries`);
  check('the claim just made is still recorded', ledger.includes(recent), `ledger: ${ledger.length} entries`);
}

it('daily drop during a halt', main);
