'use strict';

// Stops private details from reaching the public repo.
//
//   node scripts/check-private.cjs            what is staged (pre-commit hook)
//   node scripts/check-private.cjs --push     every commit about to be pushed (pre-push hook)
//   npm run check:private                     every tracked file (CI)
//
// Silent success = clean. Blocks:
//   - files that belong on one machine (.claude/, .env, keys, logs, local/)
//   - paths into someone's home folder, which carry their computer user name
//   - passwords and tokens, by shape and by comparing with the real functions/.env
//   - private words: other GitHub accounts signed in on this PC, the personal
//     git email, the computer user name, and any line in .git/private-words
//   - commits made under any identity but the one main already uses
//
// The private words are read from the machine when the check runs, never
// written here, and never printed: this file is public too. On CI those lists
// are empty and the rest still runs.

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const git = (...args) => execFileSync('git', args, { maxBuffer: 512 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'] });
const text = (...args) =>
  git(...args)
    .toString('utf8')
    .trim();
const attempt = (fn, fallback) => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};
const read = (file) => attempt(() => fs.readFileSync(file, 'utf8'), '');

const PRIVATE_FILES = [
  [/^\.claude\/(?!skills\/)/, 'a Claude settings file'],
  [/^local\//, 'a file from the personal working folder'],
  [/(^|\/)\.env(?!\.example$|\.emulator$)[^/]*$/, 'an environment file with live settings'],
  [/service-?account[^/]*\.json$/i, 'a service account key'],
  [/\.(pem|key|p12|pfx|log)$/i, 'a key or log file'],
];

// Placeholder names used in instructions, and the names CI machines use.
const STAND_INS = 'you|your-?name|user|username|name|me|runner|public|default|node|root';
const HOME_FOLDER = new RegExp(
  `(?:[a-z]:|/[a-z]|/mnt/[a-z]|(?<![\\w.@/-]))[\\\\/]{1,4}(?:users|home)[\\\\/]{1,4}(?!(?:${STAND_INS})\\b)[\\w][\\w .-]*[\\\\/]`,
  'i',
);

const SECRETS = [
  /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----\s*[A-Za-z0-9+/\\]/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsntry[su]_[\w+/=-]{20,}/,
  /\bsk-ant-[\w-]{20,}/,
  /\bsk_live_\w{16,}/,
  /\b[MNO][A-Za-z\d]{23,28}\.[\w-]{6}\.[\w-]{27,}/,
  /discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]{20,}/,
];

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordPattern = (word) => new RegExp(`(?<![A-Za-z0-9])${escape(word)}(?![A-Za-z0-9])`, 'i');

/** Words that identify the owner outside this project, gathered from this machine. */
function privateWords() {
  if (process.env.CI) return [];
  const owner = attempt(() => text('remote', 'get-url', 'origin'), '').match(/[:/]([^/:]+)\/[^/]+?(?:\.git)?$/)?.[1];
  const words = new Set([os.userInfo().username, path.basename(os.homedir())]);
  for (const dir of [path.join(process.env.APPDATA || '', 'GitHub CLI'), path.join(os.homedir(), '.config', 'gh')]) {
    const hosts = read(path.join(dir, 'hosts.yml'));
    for (const m of hosts.matchAll(/^ {8}([A-Za-z0-9-]+):/gm)) words.add(m[1]);
    for (const m of hosts.matchAll(/^ {4}user: *([A-Za-z0-9-]+)/gm)) words.add(m[1]);
  }
  words.add(attempt(() => text('config', '--global', 'user.email'), ''));
  const listed = path.join(
    attempt(() => text('rev-parse', '--git-common-dir'), '.git'),
    'private-words',
  );
  for (const line of read(listed).split(/\r?\n/)) words.add(line.trim());
  words.delete(owner);
  words.delete(attempt(() => text('log', '-1', '--format=%ae', 'origin/main'), ''));
  return [...words].filter((w) => w && w.length >= 4);
}

/** The live values in functions/.env that would do damage in public. */
const liveSecrets = (env = read('functions/.env')) =>
  [...env.matchAll(/^\s*(\w*(?:TOKEN|SECRET|PASSWORD|PRIVATE|WEBHOOK|SALT)\w*)\s*=\s*["']?([^"'\r\n]+)/gm)]
    .map((m) => m[2].trim())
    .filter((v) => v.length >= 12);

/**
 * What is wrong with one file, in plain words that never repeat the private
 * part. `before` is the version already public: a word it had is not news.
 */
function problemsIn(file, content, { words = [], secrets = [], before = '' } = {}) {
  const found = [];
  for (const [pattern, what] of PRIVATE_FILES) if (pattern.test(file)) found.push(`${what} must stay on this computer`);
  if (HOME_FOLDER.test(content)) found.push('contains a path into a home folder, which shows a computer user name');
  if (SECRETS.some((p) => p.test(content))) found.push('contains something shaped like a password or token');
  if (secrets.some((s) => content.includes(s))) found.push('contains a live secret from functions/.env');
  const named = [...words].some((w) => wordPattern(w).test(`${file}\n${content}`) && !wordPattern(w).test(before));
  if (named) found.push('contains a private word (another account, a personal email, or a computer user name)');
  return found;
}

const list = (...args) =>
  git(...args)
    .toString('utf8')
    .split('\0')
    .filter(Boolean);

/** Many files in one git call (`ref:path`, or `:path` for staged). Missing ones come back empty. */
function blobs(refs) {
  const found = new Map(refs.map((ref) => [ref, '']));
  if (!refs.length) return found;
  const out = execFileSync('git', ['cat-file', '--batch'], { input: refs.join('\n') + '\n', maxBuffer: 1024 ** 3 });
  let at = 0;
  for (const ref of refs) {
    const end = out.indexOf(10, at);
    const size = out.toString('utf8', at, end).match(/ blob (\d+)$/)?.[1];
    at = end + 1;
    if (size === undefined) continue; // "<ref> missing": a new file has no earlier version
    found.set(ref, out.toString('latin1', at, at + Number(size)));
    at += Number(size) + 1;
  }
  return found;
}

function run(mode) {
  const scan = { words: privateWords(), secrets: liveSecrets() };
  const problems = [];
  const check = (where, file, content, before) => {
    for (const p of problemsIn(file, content, { ...scan, before })) problems.push(`${where}${file}: ${p}`);
  };
  const usual = attempt(() => text('log', '-1', '--format=%ae', 'origin/main'), '');

  // Each file against the version of it that is already public.
  const checkAll = (where, files, after, already) => {
    const got = blobs(files.flatMap((f) => [`${after}:${f}`, `${already}:${f}`]));
    for (const f of files) check(where, f, got.get(`${after}:${f}`), got.get(`${already}:${f}`));
  };

  if (mode === '--all') {
    checkAll('', list('ls-files', '-z'), 'HEAD', 'HEAD');
  } else if (mode === '--push') {
    // Git names each branch being pushed on stdin: local ref, local sha, remote ref, remote sha.
    const heads = attempt(() => fs.readFileSync(0, 'utf8'), '')
      .split('\n')
      .map((line) => line.split(' ')[1])
      .filter((sha) => sha && !/^0+$/.test(sha));
    const commits = new Set(
      heads.flatMap((sha) => text('rev-list', sha, '--not', '--remotes=origin').split('\n').filter(Boolean)),
    );
    for (const sha of commits) {
      const where = `commit ${sha.slice(0, 8)}, `;
      const changed = ['diff-tree', '-r', '--root', '--no-commit-id', '--name-only', '--diff-filter=ACMRT', '-z', sha];
      checkAll(where, list(...changed), sha, 'origin/main');
      const [author, committer, ...message] = text('log', '-1', '--format=%ae%n%ce%n%B', sha).split('\n');
      check(where, 'its message', message.join('\n'));
      if (usual && (author !== usual || committer !== usual)) {
        problems.push(`${where}made under a different account than the rest`);
      }
    }
  } else {
    checkAll('', list('diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z'), '', 'HEAD');
    const me = attempt(() => text('var', 'GIT_AUTHOR_IDENT'), '').match(/<([^>]*)>/)?.[1];
    if (usual && me && me !== usual) problems.push('this commit would be made under a different account than the rest');
  }
  return problems;
}

module.exports = { problemsIn, liveSecrets };

if (require.main === module) {
  const problems = run(process.argv[2]);
  if (problems.length) {
    console.error('\nStopped: this repo is public, and these must not go in it.\n');
    for (const p of problems) console.error(`  - ${p}`);
    console.error('\nTake them out (git rm --cached <file> keeps your copy). Do not skip this check.\n');
    process.exit(1);
  }
}
