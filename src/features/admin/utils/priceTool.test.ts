import { describe, expect, it } from 'vitest';
import { rankStockMatches, reviewEdits } from './priceTool';
import type { Character } from '../../../characters';
import type { ReviewChanges } from '../../../utils/marketHours';

const c = (ticker: string, name: string, altNames?: string[]) => ({ ticker, name, altNames }) as Character;
const LIST = [c('BGUN', 'Big Gun'), c('GUNX', 'Someone'), c('GUN', 'Gun Park'), c('JAKE', 'Jake Kim', ['Gunner'])];
const tickers = (q: string) => rankStockMatches(LIST, q).map((x) => x.ticker);

describe('rankStockMatches', () => {
  it('puts the exact ticker first, whatever order the roster is in', () => {
    expect(tickers('gun')).toEqual(['GUN', 'GUNX', 'BGUN', 'JAKE']);
    expect(tickers('$GUN')[0]).toBe('GUN');
  });
  it('keeps roster order with no search and returns nothing for no match', () => {
    expect(tickers(' ')).toEqual(['BGUN', 'GUNX', 'GUN', 'JAKE']);
    expect(tickers('zzz')).toEqual([]);
  });
});

describe('reviewEdits', () => {
  it('lists only stocks set by hand, biggest move first', () => {
    const changes = {
      A: { directChange: 1, percentChange: 1.5 },
      B: { directChange: 0, trailingChange: 9, percentChange: 9 },
      C: { directChange: -4, percentChange: -4 },
    } as unknown as ReviewChanges;
    expect(reviewEdits(changes)).toEqual([
      { ticker: 'C', percent: -4 },
      { ticker: 'A', percent: 1.5 },
    ]);
  });
});
