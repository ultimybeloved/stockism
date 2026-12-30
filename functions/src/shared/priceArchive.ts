// The permanent chart archive: market/current/price_history/{ticker}.
//
// Every point a stock ever had lives here once it leaves the live chart doc.
// The busiest stocks add about 3,000 a month, and Firestore refuses a document
// somewhere around 20,000 points (its 40,000 index-entry limit, the same wall
// the live doc hit on 2026-07-22). So a stock's archive is a chain of documents:
//
//   {ticker}      the newest points, plus `parts`: how many older documents exist
//   {ticker}.1    the oldest points
//   {ticker}.2    the next oldest, and so on
//
// Part ids sit in the same collection so the same read rule covers them. Tickers
// are letters and digits only, so a dot always means a part.

import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import type { PricePoint } from './types';

/** Points in one finished part. */
export const ARCHIVE_PART_POINTS = 10_000;
/** The newest document is split once it passes this, so it always keeps 2,000 or more recent points. */
export const ARCHIVE_MAX_POINTS = 12_000;

export const priceArchiveCol = () => admin.firestore().collection('market').doc('current').collection('price_history');

export const isArchivePart = (docId: string) => docId.includes('.');

/** Ids of the older documents for a stock, oldest first. */
export const archivePartIds = (ticker: string, parts: number | undefined) =>
  Array.from({ length: parts || 0 }, (_, i) => `${ticker}.${i + 1}`);

/**
 * Cut a sorted archive into finished parts and what stays in the newest
 * document. Pure, so the no-point-lost rule can be tested on its own.
 */
export const splitArchive = (points: PricePoint[], partSize = ARCHIVE_PART_POINTS, max = ARCHIVE_MAX_POINTS) => {
  const full: PricePoint[][] = [];
  let rest = points;
  while (rest.length > max) {
    full.push(rest.slice(0, partSize));
    rest = rest.slice(partSize);
  }
  return { full, rest };
};

/**
 * Add points to a stock's archive, starting a new part when the newest document
 * is full. One transaction, so a crash can never leave a point in neither place.
 */
export const appendToArchive = (ticker: string, points: PricePoint[]) =>
  admin.firestore().runTransaction(async (tx) => {
    const ref = priceArchiveCol().doc(ticker);
    const data = (await tx.get(ref)).data() || {};
    const merged = [...((data.history || []) as PricePoint[]), ...points].sort((a, b) => a.timestamp - b.timestamp);
    const { full, rest } = splitArchive(merged);
    const already = (data.parts as number | undefined) || 0;
    const ids = archivePartIds(ticker, already + full.length).slice(already);
    ids.forEach((id, i) => tx.set(priceArchiveCol().doc(id), { history: full[i]!, ticker }));
    tx.set(
      ref,
      {
        history: rest,
        lastUpdated: FieldValue.serverTimestamp(),
        ...(full.length && { parts: already + full.length }),
      },
      { merge: true },
    );
  });
