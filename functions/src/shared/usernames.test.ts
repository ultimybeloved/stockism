import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isBannedUsername } from './usernames';

describe('names banned through functions/.env', () => {
  const before = process.env.PRIVATE_BANNED_NAMES;
  beforeEach(() => {
    process.env.PRIVATE_BANNED_NAMES = 'Zilpo, quimby';
  });
  afterEach(() => {
    if (before === undefined) delete process.env.PRIVATE_BANNED_NAMES;
    else process.env.PRIVATE_BANNED_NAMES = before;
  });

  it.each(['zilpo', 'z1lp0', 'zil_po', 'xzilpox', 'quimby99'])('blocks %s', (name) =>
    expect(isBannedUsername(name)).toBe(true),
  );

  it('leaves other names alone, and the public list still applies', () => {
    expect(isBannedUsername('quietfox')).toBe(false);
    expect(isBannedUsername('adm1n')).toBe(true);
  });

  it('blocks nothing extra when the setting is missing or empty', () => {
    process.env.PRIVATE_BANNED_NAMES = ' , ';
    expect(isBannedUsername('quietfox')).toBe(false);
    delete process.env.PRIVATE_BANNED_NAMES;
    expect(isBannedUsername('zilpo')).toBe(false);
  });
});
