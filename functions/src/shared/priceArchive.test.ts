import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { archivePartIds, isArchivePart, splitArchive, ARCHIVE_MAX_POINTS } =
  require('./priceArchive') as typeof import('./priceArchive');

const pts = (n: number) => Array.from({ length: n }, (_, i) => ({ timestamp: i, price: 1 }));

describe('splitArchive', () => {
  it('leaves an archive under the limit alone', () => {
    const p = pts(ARCHIVE_MAX_POINTS);
    expect(splitArchive(p)).toEqual({ full: [], rest: p });
  });

  it('moves the oldest points into parts and loses none', () => {
    const p = pts(25);
    const { full, rest } = splitArchive(p, 10, 12);
    expect(full.map((f) => f.length)).toEqual([10, 10]);
    expect([...full.flat(), ...rest]).toEqual(p);
  });
});

it('names parts so they can never be mistaken for a stock', () => {
  expect(archivePartIds('SHDW', 2)).toEqual(['SHDW.1', 'SHDW.2']);
  expect(archivePartIds('SHDW', undefined)).toEqual([]);
  expect(isArchivePart('SHDW.1')).toBe(true);
  expect(isArchivePart('SHDW')).toBe(false);
});
