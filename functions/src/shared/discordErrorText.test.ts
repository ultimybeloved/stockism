import { describe, it, expect } from 'vitest';
import { discordErrorText } from './discordErrorText';

describe('discordErrorText', () => {
  it('returns what Discord said and never the request that carried the keys', () => {
    const error = Object.assign(new Error('Request failed with status code 400'), {
      config: { data: 'client_secret=hush', headers: { Authorization: 'Bot hush' } },
      response: { data: { error: 'invalid_grant' }, config: { data: 'client_secret=hush' } },
    });
    expect(discordErrorText(error)).toBe('{"error":"invalid_grant"}');
  });

  it('falls back to the message when there was no reply', () => {
    expect(discordErrorText(new Error('timeout'))).toBe('timeout');
    expect(discordErrorText(null)).toBe('unknown');
  });
});
