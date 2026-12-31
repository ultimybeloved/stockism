// Questions that have their answer: every answer as a chip with the winner
// filled in and its final share of the crowd, the player's own pick marked,
// and how they did on the right.
// Admins can hide a line once nobody needs it; with nothing left, the whole
// section goes away.
import { themeClasses, getChangeColors } from '../../../utils/theme';
import { formatCurrency } from '../../../utils/formatters';
import { useSession } from '../../../context/AppContext';
import type { EventMarketDoc } from '../../../types';
import { optionsOf, poolShare, poolTotal, winnersOf } from '../utils/odds';
import { futuresPrices } from './FuturesMarket';

// Futures keep their answer list in `outcomes`, so the winner is `outcome` alone.
const winners = (p: EventMarketDoc) => (p.type === 'event' ? (p.outcome ? [p.outcome] : []) : winnersOf(p));
const answers = (p: EventMarketDoc) => (p.type === 'event' ? p.outcomes || p.options || [] : optionsOf(p));

/** An answer's share when betting closed, or null when nobody bet. */
const finalShare = (p: EventMarketDoc, answer: string): number | null => {
  if (p.type !== 'event') return poolTotal(p) > 0 ? poolShare(p, answer) : null;
  const price = p.q?.length ? futuresPrices(p)[answers(p).indexOf(answer)] : undefined;
  return price === undefined ? null : Math.round(price * 100);
};

interface SettledListProps {
  items: EventMarketDoc[];
  isAdmin?: boolean;
  onHide: (id: string) => void;
}

const SettledList = ({ items, isAdmin, onHide }: SettledListProps) => {
  const { userData } = useSession();
  const { textClass, mutedClass, divideClass, borderClass } = themeClasses;
  if (items.length === 0) return null;
  const cb = !!userData?.colorBlindMode;

  // [text, won?] for the player's result, or null when they weren't in it.
  const result = (p: EventMarketDoc): [string, boolean] | null => {
    const won = winners(p);
    if (p.type === 'event') {
      const pos = userData?.eventPositions?.[p.id];
      const winning = won.reduce((s, o) => s + (pos?.shares?.[o] || 0), 0);
      if (winning > 0) return [`Won ${formatCurrency(winning)}`, true];
      const putIn = Math.max(0, pos?.costBasis || 0);
      return putIn > 0 ? [`Lost ${formatCurrency(putIn)}`, false] : null;
    }
    const bet = userData?.bets?.[p.id];
    if (!bet) return null;
    return won.includes(bet.option ?? '')
      ? [bet.payout ? `Won ${formatCurrency(bet.payout)}` : 'Won', true]
      : [`Lost ${formatCurrency(bet.amount)}`, false];
  };

  // The answers the player put money on.
  const picks = (p: EventMarketDoc): string[] => {
    if (p.type === 'event') {
      const shares = userData?.eventPositions?.[p.id]?.shares || {};
      return Object.keys(shares).filter((o) => (shares[o] || 0) > 0);
    }
    const option = userData?.bets?.[p.id]?.option;
    return option ? [option] : [];
  };
  const win = getChangeColors(true, cb);

  return (
    <section className="mt-8">
      <h2 className={`text-sm font-bold mb-2 ${textClass}`}>Settled</h2>
      <ul className={`text-sm border-y divide-y ${borderClass} ${divideClass}`}>
        {items.map((p) => {
          const r = result(p);
          const won = winners(p);
          const mine = picks(p);
          return (
            <li key={p.id} className="py-2.5 flex items-start justify-between gap-3">
              <div className={`min-w-0 ${textClass}`}>
                {p.question}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => onHide(p.id)}
                    className={`ml-2 text-xs underline ${mutedClass} hover:text-orange-500`}
                  >
                    Hide
                  </button>
                )}
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {answers(p).map((o) => {
                    const isWin = won.includes(o);
                    const share = finalShare(p, o);
                    return (
                      <span
                        key={o}
                        className={`px-2 py-0.5 rounded text-xs border ${
                          isWin ? `${win.bg} ${win.border} text-white font-bold` : `${borderClass} ${mutedClass}`
                        }`}
                      >
                        {isWin && '✓ '}
                        {o}
                        {share !== null && <span className="ml-1 tabular-nums">{share}%</span>}
                        {mine.includes(o) && <span className="ml-1 font-normal opacity-80">(you)</span>}
                      </span>
                    );
                  })}
                </div>
              </div>
              <span
                className={`shrink-0 tabular-nums font-semibold ${r ? getChangeColors(r[1], cb).text : `font-normal ${mutedClass}`}`}
              >
                {r ? r[0] : 'No bet'}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export default SettledList;
