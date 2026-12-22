// Select mode's master tickbox, email style: the box ticks or clears every
// sellable stock (a part-ticked box ticks the rest), and the arrow beside it opens quick picks by rarity or crew.
import { useEffect, useRef, useState } from 'react';
import CrewPin from '../../../shared/components/CrewPin';
import { themeClasses } from '../../../utils/theme';
import { DIVIDEND_TIER_META } from '../utils/shared';
import type { SellSelection } from '../hooks/useSellSelection';

const QuickPickMenu = ({ selection: s }: { selection: SellSelection }) => {
  const { cardClass, cardEdgeClass, mutedClass, textClass } = themeClasses;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const master = useRef<HTMLInputElement | null>(null);
  const n = s.chosen.length;
  const some = n > 0 && !s.allPicked;

  useEffect(() => {
    if (master.current) master.current.indeterminate = some;
  }, [some]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const pickable = [...s.rows.values()].filter((r) => s.canPick(r.item.ticker));
  const count = (match: (ticker: string, tier?: string) => boolean) =>
    pickable.filter((r) => match(r.item.ticker, r.item.tier)).length;

  const choose = (fn: () => void) => () => {
    fn();
    setOpen(false);
  };

  const item = (key: string, label: React.ReactNode, n: number, onClick: () => void) => (
    <button
      key={key}
      type="button"
      role="menuitem"
      onClick={choose(onClick)}
      className={`w-full flex items-center gap-2 px-3 py-1.5 text-sm text-left light:hover:bg-amber-50 dark:hover:bg-zinc-800 ${textClass}`}
    >
      <span className="flex-1 min-w-0 truncate inline-flex items-center gap-2">{label}</span>
      <span className={`text-xs tabular-nums ${mutedClass}`}>{n}</span>
    </button>
  );

  const heading = (text: string) => <p className={`px-3 pt-2 pb-1 text-xs font-semibold ${mutedClass}`}>{text}</p>;

  return (
    <div ref={box} className="relative shrink-0">
      <div className="flex items-center rounded-sm border light:border-amber-300 dark:border-zinc-600">
        <label className="flex items-center px-2 py-1.5 cursor-pointer">
          <input
            ref={master}
            type="checkbox"
            checked={s.allPicked}
            disabled={pickable.length === 0}
            onChange={() => (s.allPicked ? s.clear() : s.pickAll())}
            aria-label={s.allPicked ? 'Clear selection' : 'Select all'}
            className="accent-orange-600 w-4 h-4"
          />
        </label>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Quick picks"
          disabled={pickable.length === 0}
          onClick={() => setOpen((o) => !o)}
          className={`self-stretch px-1.5 text-[10px] border-l light:border-amber-300 dark:border-zinc-600 light:hover:bg-amber-100 dark:hover:bg-zinc-800 disabled:opacity-40 ${mutedClass}`}
        >
          ▼
        </button>
      </div>
      {open && (
        <div
          role="menu"
          aria-label="Quick picks"
          className={`absolute z-40 left-0 mt-1 w-60 max-h-[75vh] overflow-y-auto overscroll-contain py-1 border rounded-sm shadow-xl ${cardClass} ${cardEdgeClass}`}
        >
          {item('all', 'All', pickable.length, s.pickAll)}
          {item('none', 'None', 0, s.clear)}
          {s.tiers.length > 1 && (
            <>
              {heading('Rarity')}
              {s.tiers.map((t) =>
                item(
                  t,
                  <span className={DIVIDEND_TIER_META[t]?.color}>{DIVIDEND_TIER_META[t]?.label}</span>,
                  count((_, tier) => tier === t),
                  () => s.pickTier(t),
                ),
              )}
            </>
          )}
          {s.crews.length > 0 && (
            <>
              {heading('Crew')}
              {s.crews.map((c) =>
                item(
                  c.id,
                  <>
                    <CrewPin crew={c} className="w-4 h-4 shrink-0" />
                    <span className="truncate">{c.name}</span>
                  </>,
                  count((ticker) => c.members.includes(ticker)),
                  () => s.pickCrew(c.members),
                ),
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default QuickPickMenu;
