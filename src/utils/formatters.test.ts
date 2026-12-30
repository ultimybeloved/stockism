import { describe, it, expect } from 'vitest';
import {
  formatCurrency,
  formatChange,
  formatNumber,
  formatTimeRemaining,
  round2,
  round3,
  emphasisMarks,
  formatAxisLabels,
  plural,
} from './formatters';

// ─── emphasisMarks ─────────────────────────────────────────────────────────────

describe('emphasisMarks', () => {
  it('stays silent below the first rung', () => {
    expect(emphasisMarks(0)).toBe('');
    expect(emphasisMarks(4.99)).toBe('');
    expect(emphasisMarks(-4.99)).toBe('');
  });

  it('gives one mark from 5% up to 10%', () => {
    expect(emphasisMarks(5)).toBe('!');
    expect(emphasisMarks(9.99)).toBe('!');
  });

  it('gives two marks from 10% up to 20%', () => {
    expect(emphasisMarks(10)).toBe('!!');
    expect(emphasisMarks(19.99)).toBe('!!');
  });

  it('gives three marks at 20% and above', () => {
    expect(emphasisMarks(20)).toBe('!!!');
    expect(emphasisMarks(250)).toBe('!!!');
  });

  it('treats a drop exactly like a rise of the same size', () => {
    expect(emphasisMarks(-5)).toBe('!');
    expect(emphasisMarks(-12)).toBe('!!');
    expect(emphasisMarks(-40)).toBe('!!!');
  });

  it('survives junk input', () => {
    expect(emphasisMarks(null)).toBe('');
    expect(emphasisMarks(undefined)).toBe('');
    expect(emphasisMarks(NaN)).toBe('');
  });
});

// ─── formatCurrency ────────────────────────────────────────────────────────────

describe('formatCurrency', () => {
  it('formats a normal value with thousands separator and 2 decimals', () => {
    expect(formatCurrency(1234.5)).toBe('$1,234.50');
  });

  it('formats zero', () => {
    expect(formatCurrency(0)).toBe('$0.00');
  });

  it('formats negatives', () => {
    expect(formatCurrency(-50)).toBe('-$50.00');
  });

  it('coerces a numeric string', () => {
    expect(formatCurrency('100')).toBe('$100.00');
  });

  it('falls back to $0.00 for NaN / undefined / null', () => {
    expect(formatCurrency(NaN)).toBe('$0.00');
    expect(formatCurrency(undefined)).toBe('$0.00');
    expect(formatCurrency(null)).toBe('$0.00');
  });
});

// ─── formatChange ──────────────────────────────────────────────────────────────

describe('formatChange', () => {
  it('prefixes a + for positive and zero', () => {
    expect(formatChange(5)).toBe('+5.00%');
    expect(formatChange(0)).toBe('+0.00%');
  });

  it('keeps the minus sign for negatives', () => {
    expect(formatChange(-3.2)).toBe('-3.20%');
  });

  it('treats NaN / undefined as zero', () => {
    expect(formatChange(NaN)).toBe('+0.00%');
    expect(formatChange(undefined)).toBe('+0.00%');
  });
});

// ─── formatNumber ──────────────────────────────────────────────────────────────

describe('formatNumber', () => {
  it('leaves numbers under 1,000 as-is', () => {
    expect(formatNumber(500)).toBe('500');
    expect(formatNumber(999)).toBe('999');
  });

  it('uses K for thousands', () => {
    expect(formatNumber(1500)).toBe('1.5K');
  });

  it('uses M for millions', () => {
    expect(formatNumber(2500000)).toBe('2.5M');
  });

  it('treats NaN as zero', () => {
    expect(formatNumber(NaN)).toBe('0');
  });
});

// ─── formatTimeRemaining ─────────────────────────────────────────────────────────

describe('formatTimeRemaining', () => {
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;

  it('returns "Ended" at or below zero', () => {
    expect(formatTimeRemaining(0)).toBe('Ended');
    expect(formatTimeRemaining(-100)).toBe('Ended');
  });

  it('shows days and hours when over a day', () => {
    expect(formatTimeRemaining(2 * DAY + 5 * HOUR)).toBe('2d 5h');
  });

  it('shows hours and minutes when under a day', () => {
    expect(formatTimeRemaining(3 * HOUR + 10 * 60 * 1000)).toBe('3h 10m');
  });

  it('shows only minutes when under an hour', () => {
    expect(formatTimeRemaining(45 * 60 * 1000)).toBe('45m');
  });
});

// ─── round2 / round3 ──────────────────────────────────────────────────────────

describe('round2 / round3', () => {
  it('round2 rounds to 2 decimals', () => {
    expect(round2(1.236)).toBe(1.24);
    expect(round2(1.234)).toBe(1.23);
  });

  it('round3 rounds to 3 decimals', () => {
    expect(round3(1.2346)).toBe(1.235);
  });
});

// ─── plural ────────────────────────────────────────────────────────────────────

describe('plural', () => {
  it('drops the s for exactly one', () => {
    expect(plural(1, 'share')).toBe('1 share');
    expect(plural(0, 'share')).toBe('0 shares');
    expect(plural(1234, 'player')).toBe('1,234 players');
  });

  it('takes its own text for the count', () => {
    expect(plural(1.5, 'share', '1.50')).toBe('1.50 shares');
  });
});

// ─── formatAxisLabels ──────────────────────────────────────────────────────────

describe('formatAxisLabels', () => {
  it('adds decimals until no two labels match', () => {
    expect(formatAxisLabels([1001.4, 1000.7, 1000.1], { symbol: '' })).toEqual(['1001.4', '1000.7', '1000.1']);
    expect(formatAxisLabels([90, 85, 80])).toEqual(['$90', '$85', '$80']);
  });
});
