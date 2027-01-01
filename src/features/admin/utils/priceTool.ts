// The price tool's list logic, kept pure so it can be tested.
import type { Character } from '../../../characters';
import type { ReviewChanges } from '../../../utils/marketHours';

/**
 * Stocks matching a search, best first, so Enter picks the one that was meant:
 * the exact ticker, then tickers and names that start with it, then the rest.
 */
export function rankStockMatches(characters: readonly Character[], query: string): Character[] {
  const q = query.trim().toLowerCase().replace(/^\$/, '');
  if (!q) return [...characters];
  const rank = (c: Character) => {
    const ticker = c.ticker.toLowerCase();
    const name = c.name.toLowerCase();
    if (ticker === q) return 0;
    if (ticker.startsWith(q)) return 1;
    if (name.startsWith(q)) return 2;
    if (ticker.includes(q) || name.includes(q)) return 3;
    return (c.altNames || []).some((n) => n.toLowerCase().includes(q)) ? 4 : -1;
  };
  return characters
    .map((c) => ({ c, r: rank(c) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r)
    .map((x) => x.c);
}

/** The stocks set by hand this review (not the ones only dragged along), biggest move first. */
export const reviewEdits = (changes: ReviewChanges) =>
  Object.entries(changes)
    .filter(([, c]) => Math.abs(c.directChange || 0) >= 0.01)
    .map(([ticker, c]) => ({ ticker, percent: c.percentChange || 0 }))
    .sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent));
