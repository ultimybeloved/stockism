import { useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../../../firebase';
import { aggregateMarketStats } from '../utils/aggregateMarketStats';
import type { DayTrade } from '../utils/tradeActivity';
import type { AdminHookDeps } from '../utils/adminShared';

// Stats tab: aggregate market statistics.
export function useAdminStats({ showMessage, prices }: Pick<AdminHookDeps, 'showMessage' | 'prices'>) {
  // Market Stats state
  const [marketStats, setMarketStats] = useState<ReturnType<typeof aggregateMarketStats> | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);

  // Load market stats
  const loadMarketStats = async () => {
    setStatsLoading(true);
    try {
      const usersRef = collection(db, 'users');
      const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const [snapshot, trades] = await Promise.all([
        getDocs(usersRef),
        getDocs(query(collection(db, 'trades'), where('timestamp', '>', dayAgo))),
      ]);
      setMarketStats(
        aggregateMarketStats(
          snapshot,
          prices,
          trades.docs.map((d) => d.data() as DayTrade),
        ),
      );
    } catch (err) {
      console.error('Failed to load market stats:', err);
      showMessage('error', 'Failed to load market stats');
    }
    setStatsLoading(false);
  };

  return { statsLoading, marketStats, loadMarketStats };
}
