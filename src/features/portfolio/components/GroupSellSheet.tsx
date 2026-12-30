// Selling the stocks ticked in select mode: confirm, then each one's result as
// the batches come back. Each stock is sold whole (minus any locked shares)
// through the normal sell, on the server, a batch at a time (sellPositions).
import { useState } from 'react';
import SheetHandle from '../../../shared/components/SheetHandle';
import PixelIcon from '../../../shared/components/PixelIcon';
import { useSheetRef } from '../../../shared/hooks/useSwipeToClose';
import { useEscapeKey } from '../../../shared/hooks/useEscapeKey';
import { themeClasses } from '../../../utils/theme';
import { formatCurrency } from '../../../utils/formatters';
import { formatShares } from '../../../utils/tradeLimits';
import { useGroupSell } from '../hooks/useGroupSell';
import type { SellRow } from '../hooks/useSellSelection';

interface GroupSellSheetProps {
  rows: SellRow[];
  /** Closed before selling: back to the ticked list. */
  onBack: () => void;
  /** Closed after selling. */
  onDone: () => void;
}

const GroupSellSheet = ({ rows, onBack, onDone }: GroupSellSheetProps) => {
  const { run, stop, running, results } = useGroupSell();
  // Fixed when the sale starts: each stock leaves the portfolio as it sells,
  // but stays on this list with its result.
  const [batch] = useState(() => rows.map((r) => ({ ticker: r.item.ticker, shares: r.sellable, value: r.value })));
  const [started, setStarted] = useState(false);
  // Closing mid-sale stops the batches still to go; what already sold stays sold.
  const close = () => {
    stop();
    if (started) onDone();
    else onBack();
  };
  const sheetRef = useSheetRef(close);
  useEscapeKey(close);
  const { sheetOverlayClass, sheetShellClass, textClass, mutedClass, ghostBtnClass, borderClass } = themeClasses;

  const total = batch.reduce((s, l) => s + l.value, 0);
  const sold = results.filter((r) => r.ok);
  const failed = results.filter((r) => !r.ok);
  const soldTotal = sold.reduce((s, r) => s + (r.proceeds || 0), 0);
  const count = `${batch.length} stock${batch.length === 1 ? '' : 's'}`;

  const start = () => {
    setStarted(true);
    run(batch);
  };

  return (
    <div className={`${sheetOverlayClass} z-50`} onClick={close}>
      <div
        ref={sheetRef}
        role="dialog"
        aria-label="Sell selected stocks"
        className={`${sheetShellClass} p-4 md:max-w-md`}
        onClick={(e) => e.stopPropagation()}
      >
        <SheetHandle />
        <h3 className={`text-lg font-semibold mb-1 ${textClass}`}>Sell {count}</h3>
        <p className={`text-sm mb-3 ${started ? mutedClass : textClass}`}>
          {!started
            ? `Each one sells in full and moves its price down a little, so you will get a bit less than ${formatCurrency(total)}. This can't be undone.`
            : running
              ? `Sold ${sold.length} of ${batch.length} so far. Closing this stops the rest.`
              : `Sold ${sold.length} of ${batch.length} for ${formatCurrency(soldTotal)}.`}
        </p>
        <ul
          className={`border rounded-sm divide-y mb-3 max-h-[45vh] overflow-y-auto ${borderClass} light:divide-amber-200 dark:divide-zinc-700`}
        >
          {batch.map((line) => {
            const res = results.find((x) => x.ticker === line.ticker);
            return (
              <li key={line.ticker} className="flex items-center gap-2 px-3 py-2 text-sm">
                {started &&
                  (res ? (
                    <PixelIcon name={res.ok ? 'success' : 'error'} className="w-4 h-4" />
                  ) : (
                    <PixelIcon name="hourglass" className={`w-4 h-4 ${running ? '' : 'opacity-30'}`} />
                  ))}
                <span className="font-mono text-orange-500">${line.ticker}</span>
                <span className={`flex-1 truncate text-xs ${mutedClass}`}>
                  {res ? res.error : `${formatShares(line.shares)} sh`}
                </span>
                <span className={`tabular-nums ${textClass}`}>
                  {formatCurrency(res?.ok ? res.proceeds || 0 : line.value)}
                </span>
              </li>
            );
          })}
        </ul>
        {!started ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onBack}
              className={`py-2.5 text-sm font-semibold rounded-sm border ${ghostBtnClass}`}
            >
              Back
            </button>
            <button
              type="button"
              onClick={start}
              className="py-2.5 text-sm font-semibold rounded-sm bg-red-600 hover:bg-red-700 text-white"
            >
              Sell {count}
            </button>
          </div>
        ) : running ? (
          <button
            type="button"
            onClick={stop}
            className={`w-full py-2.5 text-sm font-semibold rounded-sm border ${ghostBtnClass}`}
          >
            Stop after this batch
          </button>
        ) : (
          <button
            type="button"
            onClick={onDone}
            className="w-full py-2.5 text-sm font-semibold rounded-sm bg-orange-600 text-white"
          >
            Done{failed.length > 0 ? ` (${failed.length} not sold)` : ''}
          </button>
        )}
      </div>
    </div>
  );
};

export default GroupSellSheet;
