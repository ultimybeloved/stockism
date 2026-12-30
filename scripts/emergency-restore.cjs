// Puts the newest backup's price history back over the live one. WRITES.
//
//   node scripts/emergency-restore.cjs           # shows what it would restore
//   node scripts/emergency-restore.cjs --apply   # saves the current history, then restores
//
// Last resort: the admin panel's restore is the normal path (and also follows
// ticker renames). Current prices are never touched. Player data and everything
// else is the managed database backup: see docs/runbooks.
const admin = require('firebase-admin');

admin.initializeApp({
  credential: admin.credential.cert(require('../service-account-key.json')),
  storageBucket: 'stockism-abb28.firebasestorage.app',
});
const db = admin.firestore();
const bucket = admin.storage().bucket();
const apply = process.argv.includes('--apply');
const count = (history) => Object.keys(history || {}).length;

async function main() {
  // Names carry the time, so the last one is the newest. Copies saved by an
  // earlier restore sit in the same folder.
  const [files] = await bucket.getFiles({ prefix: 'backups/' });
  const names = files
    .map((f) => f.name)
    .filter((n) => /^backups\/(market|manual)\//.test(n) && !/before_restore/.test(n));
  const newest = names.sort((a, b) => a.split('/').pop().localeCompare(b.split('/').pop())).pop();
  if (!newest) throw new Error('No market backups found.');

  const [content] = await bucket.file(newest).download();
  const backup = JSON.parse(content.toString());
  const live = db.collection('market').doc('priceHistory');
  const current = (await live.get()).data() || {};
  console.log(`Backup: ${newest}, taken ${backup.timestamp || 'unknown'}`);
  console.log(`Backup holds ${count(backup.priceHistory)} stocks; live has ${count(current)}.`);
  if (!count(backup.priceHistory)) throw new Error('That backup has no price history in it.');

  if (!apply) return console.log('Dry run. Add --apply to restore it.');

  const saved = `backups/manual/${new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-')}_before_restore_market.json`;
  await bucket.file(saved).save(JSON.stringify({ timestamp: new Date().toISOString(), priceHistory: current }), {
    contentType: 'application/json',
  });
  await live.set(backup.priceHistory);
  console.log(`Restored. What it replaced is saved at ${saved}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
