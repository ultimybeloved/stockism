// ============================================
// FORMATTING UTILITY FUNCTIONS
// ============================================

// How loudly a headline percentage shouts. Checked top rung first, against the
// ABSOLUTE value, so a -22% is as emphatic as a +22%. Anything under the
// lowest rung gets no punctuation at all — most moves are unremarkable and
// should look it.
import type { TimestampLike } from '../types';

export const EMPHASIS_LADDER = [
  { minPercent: 20, marks: '!!!' },
  { minPercent: 10, marks: '!!' },
  { minPercent: 5, marks: '!' },
];

/**
 * Exclamation marks for a percentage change, scaled by size.
 * @param {number} percent - Signed percentage change
 * @returns {string} '', '!', '!!' or '!!!'
 */
export const emphasisMarks = (percent: unknown): string => {
  const magnitude = Math.abs(Number(percent) || 0);
  const rung = EMPHASIS_LADDER.find((r) => magnitude >= r.minPercent);
  return rung ? rung.marks : '';
};

/**
 * Format a number as USD currency
 * @param {number} value - The value to format
 * @returns {string} Formatted currency string
 */
export const formatCurrency = (value: unknown): string => {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
};

/**
 * Format a dollar amount compactly for tight spaces (e.g. "$2.45M", "$812K").
 * Values under $1,000 fall back to full currency formatting.
 * @param {number} value - The value to format
 * @returns {string} Compact currency string
 */
export const formatCompactCurrency = (value: unknown): string => {
  const n = Number(value) || 0;
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  const trim = (s: string) => s.replace(/\.?0+$/, '');
  if (abs >= 1e6) return `${sign}$${trim((abs / 1e6).toFixed(2))}M`;
  if (abs >= 1e3) return `${sign}$${trim((abs / 1e3).toFixed(1))}K`;
  return formatCurrency(n);
};

/**
 * Format a percentage change with sign
 * @param {number} change - The percentage change value
 * @returns {string} Formatted change string with + or - prefix
 */
export const formatChange = (change: unknown): string => {
  const n = Number(change) || 0;
  const sign = n >= 0 ? '+' : '';
  return `${sign}${n.toFixed(2)}%`;
};

/**
 * Format a payout multiplier (e.g. "2.20x", "21.5x", "150x"). Precision drops as the
 * number grows so long odds stay readable in a narrow column.
 * @param {number} value - The multiplier
 * @returns {string} Formatted multiplier string
 */
export const formatMultiplier = (value: unknown): string => {
  const x = Number(value);
  if (!Number.isFinite(x) || x < 0) return '0x';
  if (x < 10) return `${x.toFixed(2)}x`;
  if (x < 100) return `${x.toFixed(1)}x`;
  return `${Math.round(x)}x`;
};

/**
 * Format large numbers with K/M suffix
 * @param {number} num - The number to format
 * @returns {string} Formatted number string
 */
export const formatNumber = (value: unknown): string => {
  const num = Number(value) || 0;
  if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
  if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
  return num.toString();
};

/**
 * Format milliseconds as time remaining (e.g., "2d 5h" or "30m")
 * @param {number} ms - Milliseconds remaining
 * @returns {string} Human-readable time remaining
 */
export const formatTimeRemaining = (ms: number): string => {
  if (ms <= 0) return 'Ended';
  const days = Math.floor(ms / (1000 * 60 * 60 * 24));
  const hours = Math.floor((ms % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((ms % (1000 * 60 * 60)) / (1000 * 60));
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
};

/**
 * Format a past timestamp as relative "time ago" (e.g. "5m ago", "2h ago").
 * Accepts a Firestore Timestamp, a {seconds} object, a Date, or epoch ms.
 * @param {*} ts - The timestamp to format
 * @returns {string} Human-readable relative time
 */
export const formatTimeAgo = (ts: TimestampLike): string => {
  if (!ts) return '';
  const date =
    typeof ts === 'object' && 'toDate' in ts && ts.toDate
      ? ts.toDate()
      : typeof ts === 'object' && 'seconds' in ts && ts.seconds
        ? new Date(ts.seconds * 1000)
        : new Date(ts as number | string | Date);
  const diff = Date.now() - date.getTime();
  if (diff < 0) return 'just now';
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (seconds < 60) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString();
};

/**
 * Format a chart's y-axis gridline values as labels (dollars unless symbol says otherwise).
 * Starts at the coarsest precision and adds decimals until every label is
 * distinct, so a tight price range never renders as "$85, $85, $85, $84".
 * On perfectly flat data (all gridlines equal) only the middle label is kept.
 * @param {number[]} values - Gridline values, in render order
 * @param {{kilo?: boolean, symbol?: string}} [opts] - kilo: render as "$3.0k" style; symbol: '' for plain numbers
 * @returns {string[]} One label per input value ('' = skip rendering)
 */
export const formatAxisLabels = (
  values: number[],
  { kilo = false, symbol = '$' }: { kilo?: boolean; symbol?: string } = {},
): string[] => {
  const fmt = (v: number, d: number) => (kilo ? `${symbol}${(v / 1000).toFixed(d)}k` : `${symbol}${v.toFixed(d)}`);
  for (let d = kilo ? 1 : 0; d <= 2; d++) {
    const labels = values.map((v) => fmt(v, d));
    if (new Set(labels).size === labels.length) return labels;
  }
  const mid = Math.floor(values.length / 2);
  return values.map((v, i) => (i === mid ? fmt(v, kilo ? 1 : 2) : ''));
};

/**
 * Format an epoch-ms timestamp as "YYYY-MM-DD HH:mm UTC" (24-hour).
 * @param {number} ms - Epoch milliseconds
 * @returns {string} UTC date-time string
 */
export const formatUTCDateTime = (ms: number): string => {
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
};

// Round to cents: the shared rule module, so client and server round alike.
export { round2 } from '../rules/money';

/**
 * Round a number to 3 decimal places
 * @param {number} value - The value to round
 * @returns {number} Rounded value
 */
export const round3 = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * A count with its word: "1 share", "2 shares".
 * @param {number} count
 * @param {string} word - Singular form
 * @param {string} [text] - How to write the count, when plain grouping isn't right
 * @returns {string}
 */
export const plural = (count: number, word: string, text = count.toLocaleString('en-US')): string =>
  `${text} ${word}${count === 1 ? '' : 's'}`;
