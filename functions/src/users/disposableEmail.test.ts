import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { isDisposableEmailLive } = require('./disposableEmail') as typeof import('./disposableEmail');

// All of these hit the bundled list, so no network fetch runs.
describe('isDisposableEmailLive', () => {
  it('blocks a temp-mail domain however it is written', async () => {
    for (const email of ['a@mailinator.com', 'a@MAILINATOR.COM', 'a@mailinator.com.', 'a@x.mailinator.com..'])
      expect(await isDisposableEmailLive(email)).toBe(true);
  });
  it('ignores junk input', async () => {
    for (const email of [null, '', 'no-at-sign', 'a@', 'a@.', 42])
      expect(await isDisposableEmailLive(email)).toBe(false);
  });
});
