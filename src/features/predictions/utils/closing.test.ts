import { describe, expect, it } from 'vitest';
import { bettingClosesAt } from './closing';

const at = (iso: string) => Date.parse(iso);

describe('bettingClosesAt', () => {
  it('closes when the Thursday halt begins, not at an end time inside it', () => {
    expect(bettingClosesAt(at('2026-12-31T13:55:00Z'))).toBe(at('2026-12-31T13:00:00Z'));
    expect(bettingClosesAt(at('2026-12-31T21:00:00Z'))).toBe(at('2026-12-31T13:00:00Z'));
  });

  it('keeps an end time outside the halt', () => {
    for (const iso of [
      '2026-12-31T13:00:00Z',
      '2026-12-31T09:30:00Z',
      '2026-12-31T21:30:00Z',
      '2027-01-02T13:55:00Z',
    ]) {
      expect(bettingClosesAt(at(iso))).toBe(at(iso));
    }
  });

  it('reads a missing end time as closed', () => {
    expect(bettingClosesAt(undefined)).toBe(0);
    expect(bettingClosesAt(null)).toBe(0);
  });
});
