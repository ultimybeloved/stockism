import { describe, it, expect, vi, afterEach } from 'vitest';
import { formatTimestamp } from './tradeHistory';

afterEach(() => vi.useRealTimers());

describe('formatTimestamp', () => {
  it('names the year only once a trade is from another year', () => {
    const trade = new Date(2026, 11, 28, 15, 4).getTime();
    vi.useFakeTimers({ now: new Date(2026, 11, 30) });
    expect(formatTimestamp(trade)).not.toMatch(/2026/);
    vi.setSystemTime(new Date(2027, 0, 2));
    expect(formatTimestamp(trade)).toMatch(/Dec 28, 2026/);
  });
});
