import { useEffect, useRef, useState } from 'react';
import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import * as Sentry from '@sentry/react';
import { db } from '../../../firebase';
import type { TradeRecord } from '../../../utils/tradeHistory';

/** A trades/{id} doc as the portfolio reads it. */
export interface PlayerTrade extends TradeRecord {
  id: string;
  source?: string;
}

const RECENT = 100;
const PER_STOCK = 40;

/**
 * A player's latest trades, newest first, in one stock or in all of them.
 * Loaded once; after that, each time `tradeCount` (the player's running total of
 * trades) moves, only trades newer than the ones on screen are fetched, so a
 * sale shows up at once without paying to read the whole list again.
 */
function useTrades(uid: string | null | undefined, ticker: string | null, max: number, tradeCount: number) {
  const [trades, setTrades] = useState<PlayerTrade[]>([]);
  const [loading, setLoading] = useState(true);
  const loaded = useRef<{ key: string; newest: unknown } | null>(null);
  const key = uid ? `${uid}/${ticker ?? ''}` : '';

  useEffect(() => {
    if (!uid) return;
    let canceled = false;
    const known = loaded.current?.key === key ? loaded.current : null;
    if (!known) {
      setTrades([]);
      setLoading(true);
    }
    getDocs(
      query(
        collection(db, 'trades'),
        where('uid', '==', uid),
        ...(ticker ? [where('ticker', '==', ticker)] : []),
        ...(known?.newest ? [where('timestamp', '>', known.newest)] : []),
        orderBy('timestamp', 'desc'),
        limit(max),
      ),
    )
      .then((snap) => {
        if (canceled) return;
        const fresh = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PlayerTrade);
        loaded.current = { key, newest: fresh[0]?.timestamp ?? known?.newest ?? null };
        setTrades((prev) => (known ? [...fresh, ...prev].slice(0, max) : fresh));
      })
      .catch((e) => Sentry.captureException(e))
      .finally(() => !canceled && setLoading(false));
    return () => {
      canceled = true;
    };
  }, [uid, ticker, key, max, tradeCount]);
  return { trades, loading, limited: trades.length >= max };
}

/** The player's latest trades. Feeds the activity list and recently closed positions. */
export const useRecentTrades = (uid: string | null | undefined, tradeCount = 0) =>
  useTrades(uid, null, RECENT, tradeCount);

/** The player's latest trades in one stock. */
export const useStockTrades = (uid: string | null | undefined, ticker: string, tradeCount = 0) =>
  useTrades(uid, ticker, PER_STOCK, tradeCount);
