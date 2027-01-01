// Verifies firestore.rules against the LOCAL emulator (never production).
// Seeds a user doc with the Admin SDK (bypasses rules), then acts AS that
// signed-in user through the client SDK (rules enforced) and checks that:
//   - the cash-printing / impersonation exploits are now blocked, and
//   - every legitimate preference write the app makes still succeeds.
//
// Run via: npm run test:rules

import { it } from 'vitest';
import admin from 'firebase-admin';
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
} from 'firebase/auth';
import {
  collection,
  getFirestore,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteField,
  serverTimestamp,
} from 'firebase/firestore';
import { check as record, type Loose } from './harness';

const PROJECT_ID = 'stockism-abb28';

// emulators:exec injects FIRESTORE_EMULATOR_HOST / FIREBASE_AUTH_EMULATOR_HOST
// into this process. Fall back to defaults when run against a manual emulator.
const [FIRESTORE_HOST, FIRESTORE_PORT] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const [AUTH_HOST, AUTH_PORT] = (process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099').split(':');

process.env.FIRESTORE_EMULATOR_HOST = `${FIRESTORE_HOST}:${FIRESTORE_PORT}`;
process.env.FIREBASE_AUTH_EMULATOR_HOST = `${AUTH_HOST}:${AUTH_PORT}`;
process.env.GCLOUD_PROJECT = PROJECT_ID;

admin.initializeApp({ projectId: PROJECT_ID });
const adminDb = admin.firestore();

const clientApp = initializeApp({ projectId: PROJECT_ID, apiKey: 'fake-emulator-key' });
const clientAuth = getAuth(clientApp);
connectAuthEmulator(clientAuth, `http://${AUTH_HOST}:${AUTH_PORT}`, { disableWarnings: true });
console.log(`firestore=${FIRESTORE_HOST}:${FIRESTORE_PORT} auth=${AUTH_HOST}:${AUTH_PORT}`);
const clientDb = getFirestore(clientApp);
connectFirestoreEmulator(clientDb, FIRESTORE_HOST, Number(FIRESTORE_PORT));

const EMAIL = 'rulestest@example.com';
const PASSWORD = 'password123';

// expectAllowed: the write must succeed. expectBlocked: it must be rejected.
async function check(label: string, mode: string, fields: Loose) {
  const ref = doc(clientDb, 'users', uid);
  try {
    await updateDoc(ref, fields);
    record(`${label} (${mode})`, mode === 'allowed', 'write was ALLOWED but should be blocked');
  } catch (err) {
    const denied = err.code === 'permission-denied' || /PERMISSION_DENIED/.test(err.message);
    record(
      `${label} (${mode})`,
      mode === 'blocked' && denied,
      `expected ${mode === 'blocked' ? 'permission-denied' : 'success'}, got: ${err.code || err.message}`,
    );
  }
}

let uid: string;

// Same idea for reads and writes on other collections.
async function checkAccess(label: string, mode: string, op: () => Promise<unknown>) {
  try {
    await op();
    record(`${label} (${mode})`, mode === 'allowed', 'access was ALLOWED but should be blocked');
  } catch (err) {
    const denied = err.code === 'permission-denied' || /PERMISSION_DENIED/.test(err.message);
    record(`${label} (${mode})`, mode === 'blocked' && denied, `got: ${err.code || err.message}`);
  }
}

async function main() {
  // Create + sign in the test user.
  let cred;
  try {
    cred = await createUserWithEmailAndPassword(clientAuth, EMAIL, PASSWORD);
  } catch {
    cred = await signInWithEmailAndPassword(clientAuth, EMAIL, PASSWORD);
  }
  uid = cred.user.uid;

  // Seed the user doc as admin (bypasses rules), mirroring a real account.
  await adminDb
    .collection('users')
    .doc(uid)
    .set({
      displayName: 'RulesTester',
      displayNameLower: 'rulestester',
      cash: 10000,
      holdings: {},
      shorts: {},
      marginUsed: 0,
      marginEnabled: false,
      eventPositions: {},
      checkinStreak: 0,
      darkMode: true,
      drip: {},
      activeCosmetics: {},
      watchlist: [],
      // Season titles: one granted, so the "equip what you own" rule has both a
      // legal and an illegal case to test against.
      ownedTitles: ['season_1_gold'],
      titleMeta: { season_1_gold: 'Season 1 Gold' },
      createdAt: admin.firestore.Timestamp.now(),
    });

  console.log('\n── Exploits that MUST now be blocked ─────────────────────────');
  await check('forge prediction winnings (eventPositions)', 'blocked', {
    eventPositions: { rigged: { shares: { YES: 999999 }, costBasis: 0, settled: false } },
  });
  await check('reset daily check-in cooldown (lastCheckin)', 'blocked', {
    lastCheckin: Date.now() - 86400000,
  });
  await check('forge check-in streak (checkinStreak)', 'blocked', { checkinStreak: 9999 });
  await check('grant self cash', 'blocked', { cash: 1000000 });
  await check('enable margin (bypass $2k gate)', 'blocked', { marginEnabled: true });
  await check('change display name (bypass uniqueness)', 'blocked', { displayName: 'admin' });
  await check('grant self holdings', 'blocked', { holdings: { JAY: 100000 } });
  await check('clear short collateral', 'blocked', { shorts: {}, marginUsed: -5000 });
  await check('mixed legit + illegit in one write', 'blocked', { darkMode: false, cash: 50000 });
  // activeTitle is on the preference allowlist, which only says the key may
  // change — it never said what could go in it, so any string at all was
  // accepted for a field rendered next to the player's name.
  await check('equip a title never earned', 'blocked', { activeTitle: 'season_9_diamond' });
  await check('equip a junk title string', 'blocked', { activeTitle: 'Actual Site Admin' });
  await check('grant self a title', 'blocked', { ownedTitles: ['season_9_diamond'] });
  await check('stuff a junk flair crew', 'blocked', { flairCrew: 'x'.repeat(500) });
  await check('flair crew that is not a string', 'blocked', { flairCrew: { id: 'BURN_KNUCKLES' } });
  await check('write own title label', 'blocked', { 'titleMeta.season_1_gold': 'Site Owner' });

  await check('stuff the user doc with watchlists', 'blocked', {
    watchlists: Array.from({ length: 11 }, (_, i) => ({ id: `l${i}`, name: 'x', tickers: [] })),
  });
  // Shapes (2026-10-28): the allowlist only named the keys, so any value fit.
  await check('stuff a setting with a huge string', 'blocked', { darkMode: 'x'.repeat(100000) });
  await check('public flag that is not true/false', 'blocked', { isPublic: 'yes' });
  await check('crew pin flag that is not true/false', 'blocked', { displayCrewPin: { a: 1 } });
  await check('stuff the flat watchlist', 'blocked', { watchlist: Array.from({ length: 301 }, (_, i) => `T${i}`) });
  await check('stuff DRIP toggles', 'blocked', {
    drip: Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`T${i}`, true])),
  });
  await check('DRIP that is not a map', 'blocked', { drip: 'x' });
  await check('stuff displayed pins', 'blocked', { displayedShopPins: Array.from({ length: 21 }, (_, i) => `p${i}`) });
  await check('stuff equipped cosmetics', 'blocked', {
    activeCosmetics: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`s${i}`, 'x'])),
  });
  await check('stuff one named watchlist', 'blocked', {
    watchlists: [{ id: 'main', name: 'Watchlist', tickers: Array.from({ length: 301 }, (_, i) => `T${i}`) }],
  });
  await check('named watchlist with a huge name', 'blocked', {
    watchlists: [{ id: 'main', name: 'x'.repeat(5000), tickers: [] }],
  });
  await check('named watchlist with extra fields', 'blocked', {
    watchlists: [{ id: 'main', name: 'Watchlist', tickers: [], junk: 'x'.repeat(5000) }],
  });
  await check('tenth named watchlist stuffed', 'blocked', {
    watchlists: Array.from({ length: 10 }, (_, i) => ({
      id: `l${i}`,
      name: 'x',
      tickers: i === 9 ? ['x'.repeat(10)].concat(Array(300).fill('T')) : [],
    })),
  });
  // Entry sizes (2026-11-16): the counts were capped, the entries were not.
  const page = 'x'.repeat(20000);
  await check('flat watchlist of huge strings', 'blocked', { watchlist: [page, page] });
  await check('flat watchlist holding a map', 'blocked', { watchlist: [{ junk: page }] });
  await check('named watchlist of huge tickers', 'blocked', {
    watchlists: [{ id: 'main', name: 'Watchlist', tickers: [page] }],
  });
  await check('named watchlist tickers that are not a list', 'blocked', {
    watchlists: [{ id: 'main', name: 'Watchlist', tickers: page }],
  });
  await check('DRIP toggle holding a huge string', 'blocked', { 'drip.JAY': page });
  await check('displayed pin that is a huge string', 'blocked', { displayedShopPins: [page] });
  await check('displayed achievement pin holding a map', 'blocked', { displayedAchievementPins: [{ junk: page }] });
  await check('equip a huge string as a cosmetic', 'blocked', { 'activeCosmetics.banner': page });
  await check('equip a map as a cosmetic', 'blocked', { 'activeCosmetics.banner': { junk: page } });
  await check('cosmetic style choice that is a huge string', 'blocked', { 'cosmeticStyle.flap': page });
  await check('grant self a permanent streak saver', 'blocked', { streakSaverPermanent: true });
  await check('extend own streak saver', 'blocked', { streakSaverUntil: 9e12 });
  await check('grant self mission autopilot', 'blocked', { missionAutopilot: true });
  await check('switch own mission autopilot directly', 'blocked', { missionAutopilotOff: true });

  console.log('\n── Legitimate preference writes that MUST still work ─────────');
  await check('toggle dark mode', 'allowed', { darkMode: false });
  await check('toggle color-blind mode', 'allowed', { colorBlindMode: true });
  await check('toggle public profile', 'allowed', { isPublic: true });
  await check('complete onboarding', 'allowed', { onboardingComplete: true });
  await check('complete margin tutorial', 'allowed', { marginTutorialCompleted: true });
  await check('complete ladder tutorial', 'allowed', { ladderTutorial2Completed: true });
  await check('update watchlist', 'allowed', { watchlist: ['JAY', 'GUN'] });
  await check('save named watchlists', 'allowed', {
    watchlist: ['JAY', 'GUN'],
    watchlists: [
      { id: 'main', name: 'Watchlist', tickers: ['JAY'] },
      { id: 'l1', name: 'Sleepers', tickers: ['GUN'] },
    ],
  });
  await check('enable DRIP on a ticker', 'allowed', { 'drip.JAY': true });
  await check('disable DRIP on a ticker', 'allowed', { 'drip.JAY': deleteField() });
  await check('set shop pin order', 'allowed', { displayedShopPins: ['a', 'b'] });
  await check('set achievement pin order', 'allowed', { displayedAchievementPins: ['x'] });
  await check('toggle crew pin', 'allowed', { displayCrewPin: true });
  await check('pick a flair crew', 'allowed', { flairCrew: 'BURN_KNUCKLES' });
  await check('clear the flair crew', 'allowed', { flairCrew: null });
  await check('equip a cosmetic', 'allowed', { 'activeCosmetics.banner': 'gold' });
  await check('unequip a cosmetic', 'allowed', { 'activeCosmetics.banner': null });
  await check('set a cosmetic style choice', 'allowed', { 'cosmeticStyle.flap': 'scramble' });
  await check('set a cosmetic color pair', 'allowed', { 'cosmeticStyle.tickerColors': '#ff0000,#00ff00' });
  await check('save ten full-size named watchlists', 'allowed', {
    watchlists: Array.from({ length: 10 }, (_, i) => ({
      id: `l${Date.now().toString(36)}${i}`,
      name: 'Twenty character nam',
      tickers: Array.from({ length: 170 }, (_, k) => `T${k}`),
    })),
  });
  await check('turn DRIP on for a whole portfolio', 'allowed', {
    drip: Object.fromEntries(Array.from({ length: 170 }, (_, i) => [`T${i}`, true])),
  });
  await check('clear a cosmetic style choice', 'allowed', { 'cosmeticStyle.flap': deleteField() });
  await check('equip a title actually earned', 'allowed', { activeTitle: 'season_1_gold' });
  await check('clear the equipped title', 'allowed', { activeTitle: null });

  console.log('\n── History records ───────────────────────────────────────────');
  await adminDb.collection('eventTrades').doc('mine').set({ uid, marketId: 'm', action: 'buy', shares: 1, cash: 1 });
  await adminDb.collection('eventTrades').doc('theirs').set({ uid: 'someone_else', marketId: 'm', action: 'buy' });
  await adminDb
    .collection('deletedUsers')
    .doc('gone')
    .set({ uid: 'gone', data: { signupIp: '1.2.3.4' } });
  await checkAccess('read own market history', 'allowed', () => getDoc(doc(clientDb, 'eventTrades', 'mine')));
  await checkAccess("read another player's market history", 'blocked', () =>
    getDoc(doc(clientDb, 'eventTrades', 'theirs')),
  );
  await checkAccess('forge a market history record', 'blocked', () =>
    setDoc(doc(clientDb, 'eventTrades', 'forged'), { uid, action: 'payout', cash: 1e6 }),
  );
  await checkAccess('read a deleted account copy', 'blocked', () => getDoc(doc(clientDb, 'deletedUsers', 'gone')));
  await adminDb.collection('ledger').doc('mine').set({ uid, type: 'mission_reward', amount: 100 });
  await adminDb.collection('ledger').doc('theirs').set({ uid: 'someone_else', type: 'mission_reward', amount: 100 });
  await checkAccess('read own money ledger', 'allowed', () => getDoc(doc(clientDb, 'ledger', 'mine')));
  await checkAccess("read another player's money ledger", 'blocked', () => getDoc(doc(clientDb, 'ledger', 'theirs')));
  await checkAccess('forge a ledger entry', 'blocked', () =>
    setDoc(doc(clientDb, 'ledger', 'forged'), { uid, type: 'admin_set_cash', amount: 1e6 }),
  );

  // Pre-market orders carry the player's ID; only the owner (and admin) may
  // read them. Everyone reads the public totals doc instead.
  await adminDb.collection('preMarketOrders').doc('pm_mine').set({ userId: uid, ticker: 'JAY', status: 'PENDING' });
  await adminDb
    .collection('preMarketOrders')
    .doc('pm_theirs')
    .set({ userId: 'someone_else', ticker: 'JAY', status: 'PENDING' });
  await adminDb.collection('market').doc('preMarketBook').set({ session: '2026-10-15', tickers: {} });
  await checkAccess('read own pre-market order', 'allowed', () => getDoc(doc(clientDb, 'preMarketOrders', 'pm_mine')));
  await checkAccess("read another player's pre-market order", 'blocked', () =>
    getDoc(doc(clientDb, 'preMarketOrders', 'pm_theirs')),
  );
  await checkAccess('read the pre-market totals', 'allowed', () => getDoc(doc(clientDb, 'market', 'preMarketBook')));
  await checkAccess('forge the pre-market totals', 'blocked', () =>
    setDoc(doc(clientDb, 'market', 'preMarketBook'), { session: '2026-10-15', tickers: { JAY: { buy: 1e6 } } }),
  );

  // The old trade feed: every trade with the trader's name. Nobody reads it.
  await adminDb.collection('feed').doc('f1').set({ type: 'trade', userId: 'someone_else', ticker: 'JAY' });
  await checkAccess('read the trade feed', 'blocked', () => getDoc(doc(clientDb, 'feed', 'f1')));

  console.log('\n── Other players ─────────────────────────────────────────────');
  // Both were open until 2027-01-01: names carry private moderation reasons,
  // ladder documents carry deposits.
  await checkAccess('read a name reservation', 'blocked', () => getDoc(doc(clientDb, 'usernames', 'someone')));
  await checkAccess('list every player name', 'blocked', () => getDocs(collection(clientDb, 'usernames')));
  await checkAccess("read another player's ladder account", 'blocked', () =>
    getDoc(doc(clientDb, 'ladderGameUsers', 'someone_else')),
  );
  await checkAccess('list every ladder account', 'blocked', () => getDocs(collection(clientDb, 'ladderGameUsers')));
  await checkAccess('read your own ladder account before it exists', 'allowed', () =>
    getDoc(doc(clientDb, 'ladderGameUsers', uid)),
  );
  await checkAccess('read the ladder history', 'allowed', () => getDoc(doc(clientDb, 'ladderGame', 'global')));

  console.log('\n── Admin history ─────────────────────────────────────────────');
  // Limit orders: a live order (pending or partly filled) can be cancelled, and
  // nothing else about it may change.
  const seedOrder = (id: string, status: string) =>
    adminDb
      .collection('limitOrders')
      .doc(id)
      .set({ userId: uid, ticker: 'TEST', type: 'SELL', shares: 10, limitPrice: 5, status, filledShares: 4 });
  await seedOrder('rules_partial', 'PARTIALLY_FILLED');
  await seedOrder('rules_filled', 'FILLED');
  await seedOrder('rules_pending', 'PENDING');
  await checkAccess('player cancels a partly filled order', 'allowed', () =>
    updateDoc(doc(clientDb, 'limitOrders', 'rules_partial'), { status: 'CANCELED', updatedAt: serverTimestamp() }),
  );
  await checkAccess('player cancels a filled order', 'blocked', () =>
    updateDoc(doc(clientDb, 'limitOrders', 'rules_filled'), { status: 'CANCELED' }),
  );
  await checkAccess('player changes filled shares while cancelling', 'blocked', () =>
    updateDoc(doc(clientDb, 'limitOrders', 'rules_pending'), { status: 'CANCELED', filledShares: 0 }),
  );

  const panelEntry = (by: string) => ({ action: 'adjust_price', by, source: 'panel', at: serverTimestamp() });
  await checkAccess('player writes an admin history entry', 'blocked', () =>
    setDoc(doc(clientDb, 'adminLog', 'player'), panelEntry(uid)),
  );
  await checkAccess('player reads the admin history', 'blocked', () => getDoc(doc(clientDb, 'adminLog', 'player')));

  // Sign in as the admin (fixed uid in firestore.rules).
  const ADMIN_UID = '4usiVxPmHLhmitEKH2HfCpbx4Yi1';
  await admin
    .auth()
    .createUser({ uid: ADMIN_UID, email: 'rulesadmin@example.com', password: PASSWORD })
    .catch(() => {});
  await signInWithEmailAndPassword(clientAuth, 'rulesadmin@example.com', PASSWORD);
  await checkAccess('admin panel logs an action', 'allowed', () =>
    setDoc(doc(clientDb, 'adminLog', 'panel1'), panelEntry(ADMIN_UID)),
  );
  await checkAccess('admin logs an action as someone else', 'blocked', () =>
    setDoc(doc(clientDb, 'adminLog', 'panel2'), panelEntry('someone_else')),
  );
  await checkAccess('admin backdates an action', 'blocked', () =>
    setDoc(doc(clientDb, 'adminLog', 'panel3'), { ...panelEntry(ADMIN_UID), at: new Date(0) }),
  );
  await checkAccess('admin edits a logged action', 'blocked', () =>
    updateDoc(doc(clientDb, 'adminLog', 'panel1'), { action: 'nothing_happened' }),
  );
  await checkAccess('admin reads the log directly', 'blocked', () => getDoc(doc(clientDb, 'adminLog', 'panel1')));
}

it('firestore.rules on the user doc', main);
