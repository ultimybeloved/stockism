// Select mode's bar, pinned above the holdings while the list scrolls: the
// master tickbox and quick picks, how many stocks are ticked and what they're
// worth, and the Sell button.
import QuickPickMenu from './QuickPickMenu';
import { themeClasses } from '../../../utils/theme';
import { formatCurrency } from '../../../utils/formatters';
import type { SellSelection } from '../hooks/useSellSelection';

interface SelectSellBarProps {
  selection: SellSelection;
  /** Why nothing can sell right now (market closed), or null. */
  closedReason: string | null;
  onSell: () => void;
}

const SelectSellBar = ({ selection: s, closedReason, onSell }: SelectSellBarProps) => {
  const { textClass, mutedClass, ghostBtnClass } = themeClasses;
  const n = s.chosen.length;

  return (
    <div
      role="toolbar"
      aria-label="Selected stocks"
      className="sticky top-16 z-30 -mx-4 px-4 py-2 mb-2 border-y light:bg-amber-50 light:border-amber-200 dark:bg-zinc-900 dark:border-zinc-700"
    >
      <div className="flex items-center gap-2">
        <QuickPickMenu selection={s} />
        <p className={`flex-1 min-w-0 text-sm leading-tight ${textClass}`} aria-live="polite">
          {n === 0 ? (
            <span className={mutedClass}>Tick the stocks to sell</span>
          ) : (
            <>
              <span className="block font-semibold">{n} selected</span>
              <span className={`block truncate text-xs ${mutedClass}`}>about {formatCurrency(s.chosenValue)}</span>
            </>
          )}
        </p>
        <button
          type="button"
          onClick={s.cancel}
          className={`px-3 py-1.5 text-xs font-semibold rounded-sm border ${ghostBtnClass}`}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={n === 0 || !!closedReason}
          onClick={onSell}
          className="px-3 py-1.5 text-xs font-semibold rounded-sm bg-red-600 hover:bg-red-700 text-white disabled:opacity-40"
        >
          {n === 0 ? 'Sell' : `Sell ${n}`}
        </button>
      </div>
      {closedReason && <p className="text-xs text-amber-500 mt-1.5">{closedReason}</p>}
    </div>
  );
};

export default SelectSellBar;
