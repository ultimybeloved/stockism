import { useRef, useState } from 'react';
import { playSound } from '../../../utils/sounds';
import { sellPositionsFunction } from '../../../api/callables';
import { errorMessage, isContentionError } from '../../../utils/errors';
import type { SellPositionResult } from '../../../api/types';

// Each call sells BATCH stocks (sellPositions), each an ordinary sale taking 2 to
// 4 seconds. The server takes up to 50, but that ran for 2 to 3 minutes with
// nothing on screen; 15 is under a minute, so results show and Stop works sooner.
// Between calls it still wants the usual 3 seconds since the
// player's last trade (TRADE_COOLDOWN_MS), so the batches are spaced past that.
const BATCH = 15;
const GAP_MS = 3300;

export interface GroupSellLine {
  ticker: string;
  shares: number;
}

export type GroupSellResult = SellPositionResult;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isCooldown = (err: unknown) => /cooldown/i.test(errorMessage(err));

export function useGroupSell() {
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<GroupSellResult[]>([]);
  const stopped = useRef(false);

  // One batch. A busy market or a trade placed a moment ago is worth one more try.
  const sellBatch = async (tickers: string[]): Promise<GroupSellResult[]> => {
    const call = async () => (await sellPositionsFunction({ tickers })).data.results;
    try {
      try {
        return await call();
      } catch (err) {
        if (isCooldown(err)) await wait(GAP_MS);
        else if (isContentionError(err)) await wait(500);
        else throw err;
        return await call();
      }
    } catch (err) {
      const error = errorMessage(err) || 'Sell failed';
      return tickers.map((ticker) => ({ ticker, ok: false, error }));
    }
  };

  const run = async (lines: GroupSellLine[]) => {
    stopped.current = false;
    setResults([]);
    setRunning(true);
    const tickers = lines.map((l) => l.ticker);
    for (let i = 0; i < tickers.length; i += BATCH) {
      if (stopped.current) break;
      if (i > 0) await wait(GAP_MS);
      if (stopped.current) break;
      const batch = await sellBatch(tickers.slice(i, i + BATCH));
      playSound(batch.some((r) => r.ok) ? 'sell' : 'error');
      setResults((prev) => [...prev, ...batch]);
    }
    setRunning(false);
  };

  const stop = () => {
    stopped.current = true;
  };

  return { run, stop, running, results };
}
