import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { problemsIn, liveSecrets } = require('./check-private.cjs');

// Everything private here is made up, and glued together so this file does not
// trip the check it is testing.
const glue = (...parts) => parts.join('');
const HOME = glue('C:', '/Users/', 'sampleperson', '/Documents/thing.cjs');

describe('private files', () => {
  it.each([
    '.claude/launch.json',
    '.claude/settings.local.json',
    '.env',
    '.env.local',
    'functions/.env',
    'functions/.env.demo',
    'service-account-key.json',
    'local/report.txt',
    'debug.log',
  ])('blocks %s', (file) => expect(problemsIn(file, '')).toHaveLength(1));

  it.each([
    '.claude/skills/frontend-design/SKILL.md',
    '.env.example',
    '.env.emulator',
    'functions/.env.example',
    'src/App.tsx',
    'src/features/account/local/thing.ts',
  ])('allows %s', (file) => expect(problemsIn(file, '')).toEqual([]));
});

describe('home folder paths', () => {
  it.each([
    HOME,
    HOME.replaceAll('/', '\\'),
    HOME.replaceAll('/', '\\\\'),
    HOME.replaceAll('/', '\\\\\\\\'), // JSON inside JSON, as an old settings file had it
    glue('/c', '/Users/', 'sampleperson', '/AppData/x'),
    glue('"/Users/', 'sampleperson', '/code/x"'),
    glue('see /home/', 'sampleperson', '/code'),
  ])('blocks %s', (line) => expect(problemsIn('a.json', line)).toHaveLength(1));

  it.each([
    'functions/src/users/users.ts',
    "import x from '../users/recruiting';",
    'match /users/{userId}/portfolioHistory/{doc} {',
    'C:\\Users\\you\\Documents\\',
    'https://example.com/users/profile/',
  ])('allows %s', (line) => expect(problemsIn('a.md', line)).toEqual([]));
});

describe('secrets', () => {
  it('blocks token shapes', () => {
    expect(problemsIn('a.ts', glue('gh', 'p_', 'a1B2'.repeat(9)))).toHaveLength(1);
    expect(problemsIn('a.ts', glue('-----BEGIN ', 'PRIVATE KEY-----\n', 'MIIabc'))).toHaveLength(1);
  });

  it('blocks a live value from functions/.env without saying which', () => {
    const secrets = liveSecrets('DISCORD_BOT_TOKEN="made-up-value-123"\nDISCORD_GUILD_ID=123456789012345678\n');
    expect(secrets).toEqual(['made-up-value-123']);
    const [said] = problemsIn('a.ts', 'const t = "made-up-value-123"', { secrets });
    expect(said).toMatch(/live secret/);
    expect(said).not.toContain('made-up-value-123');
  });
});

describe('private words', () => {
  const words = ['otheraccount'];

  it('blocks one in the text or the file name, and never repeats it', () => {
    const [said] = problemsIn('notes.md', 'made by OtherAccount', { words });
    expect(said).toMatch(/private word/);
    expect(said.toLowerCase()).not.toContain('otheraccount');
    expect(problemsIn('otheraccount.md', '', { words })).toHaveLength(1);
  });

  it('ignores it inside a longer word, or where it was already public', () => {
    expect(problemsIn('a.md', 'someotheraccounts', { words })).toEqual([]);
    expect(problemsIn('a.md', 'otheraccount', { words, before: 'otheraccount' })).toEqual([]);
  });
});
