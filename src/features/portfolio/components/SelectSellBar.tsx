// Select mode's bar, pinned above the holdings while the list scrolls: how many
// stocks are ticked and what they're worth, quick picks, and the Sell button.
import CrewPin from '../../../shared/components/CrewPin';
import { themeClasses } from '../../../utils/theme';
import { formatCurrency } from '../../../utils/formatters';
import { DIVIDEND_TIER_META } from '../utils/shared';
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

  const chip = (key: string, label: React.ReactNode, onClick: () => void) => (
    <button
      key={key}
      type="button"
      onClick={onClick}
      className={`shrink-0 px-2.5 py-1 text-xs font-semibold rounded-sm border inline-flex items-center gap-1 ${ghostBtnClass}`}
    >
      {label}
    </button>
  );

  return (
    <div
      role="toolbar"
      aria-label="Selected stocks"
      className="sticky top-16 z-30 -mx-4 px-4 py-2 mb-2 border-y light:bg-amber-50 light:border-amber-200 dark:bg-zinc-900 dark:border-zinc-700"
    >
      <div className="flex items-center gap-2">
        <p className={`flex-1 min-w-0 text-sm ${textClass}`} aria-live="polite">
          {n === 0 ? (
            <span className={mutedClass}>Tick the stocks to sell</span>
          ) : (
            <>
              <span className="font-semibold">{n} selected</span>
              <span className={mutedClass}>, about {formatCurrency(s.chosenValue)}</span>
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
      {closedReason ? (
        <p className="text-xs text-amber-500 mt-1.5">{closedReason}</p>
      ) : (
        <div className="flex gap-1.5 mt-2 overflow-x-auto pb-0.5">
          {s.allPicked ? chip('none', 'Clear', s.clear) : chip('all', 'Select all', s.pickAll)}
          {!s.allPicked && n > 0 && chip('clear', 'Clear', s.clear)}
          {s.tiers.map((t) =>
            chip(t, <span className={DIVIDEND_TIER_META[t]?.color}>{DIVIDEND_TIER_META[t]?.label}</span>, () =>
              s.pickTier(t),
            ),
          )}
          {s.crews.map((c) =>
            chip(
              c.id,
              <>
                <CrewPin crew={c} className="w-3.5 h-3.5" />
                {c.name}
              </>,
              () => s.pickCrew(c.members),
            ),
          )}
        </div>
      )}
    </div>
  );
};

export default SelectSellBar;
