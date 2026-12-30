// Internal module, not a service: taking an account's open orders off the books.
// Used when the account itself goes away or is wiped (ban, delete, transfer), so
// nothing it queued can fill later or keep counting in the public queue totals.
import * as admin from 'firebase-admin';
import { FieldValue, type Timestamp } from 'firebase-admin/firestore';
import { readBook, orderSession, type BookChange } from './preMarketBook';
import type { PreMarketOrder } from './preMarket';

const db = admin.firestore();

/** Cancels every open limit, stop-loss, and pre-market order. Returns how many of each. */
export const cancelOpenOrders = (userId: string, cancelReason: string) =>
  db.runTransaction(async (tx) => {
    const [limits, preMarket] = await Promise.all([
      tx.get(
        db
          .collection('limitOrders')
          .where('userId', '==', userId)
          .where('status', 'in', ['PENDING', 'PARTIALLY_FILLED']),
      ),
      tx.get(db.collection('preMarketOrders').where('userId', '==', userId).where('status', '==', 'PENDING')),
    ]);
    const writeBook = await readBook(tx);

    const canceled = { status: 'CANCELED', cancelReason, updatedAt: FieldValue.serverTimestamp() };
    for (const order of [...limits.docs, ...preMarket.docs]) tx.update(order.ref, canceled);
    writeBook(
      preMarket.docs.map((d): BookChange => {
        const { ticker, action, shares, createdAt } = d.data() as PreMarketOrder & { createdAt?: Timestamp };
        return { ticker, action, shares, sign: -1, session: orderSession(createdAt) };
      }),
    );
    return { limit: limits.size, preMarket: preMarket.size };
  });
