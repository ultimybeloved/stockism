import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSession, useMarket } from '../../../context/AppContext';
import { themeClasses } from '../../../utils/theme';
import { isWeeklyHalt } from '../../../utils/marketHours';
import { marketTimes } from '../../../utils/localTime';
import { CHARACTER_MAP } from '../../../characters';
import { useMarketActivity, type ActivityEntry } from '../hooks/useMarketActivity';
import '../activity.css';
import { plural } from '../../../utils/formatters';

const tint = { background: 'color-mix(in srgb, currentColor 14%, transparent)' };

function Row({ e, onOpen }: { e: ActivityEntry; onOpen: (t: string) => void }) {
  const { getColorBlindColors } = useSession();
  const color = getColorBlindColors(e.side === 'buy').text;
  const name = CHARACTER_MAP[e.ticker]?.name;
  return (
    <li className="act-enter">
      <button
        onClick={() => onOpen(e.ticker)}
        className={`act-row act-sheen ${color} w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-sm transition-colors light:hover:bg-amber-50 dark:hover:bg-zinc-800/60`}
      >
        <span
          className="act-pop shrink-0 w-6 h-6 rounded-sm grid place-items-center text-xs font-bold"
          style={tint}
          aria-label={e.side === 'buy' ? 'Buy' : 'Sell'}
        >
          {e.side === 'buy' ? '▲' : '▼'}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm">
          <span className="font-semibold light:text-zinc-900 dark:text-zinc-100">${e.ticker}</span>
          {name && <span className={`ml-1.5 text-xs ${themeClasses.mutedClass}`}>{name}</span>}
        </span>
        {e.count > 1 && (
          <span
            key={e.count}
            className={`act-bump shrink-0 px-1.5 rounded-sm text-xs font-bold tabular-nums ${color}`}
            style={tint}
          >
            ×{e.count}
          </span>
        )}
      </button>
    </li>
  );
}

interface ActivityFeedProps {
  /** One stock's activity instead of the whole market. */
  ticker?: string;
  /** Rows shown before "Show more". */
  limit?: number;
  /** Phones: no buy and sell counts under the bar. */
  compact?: boolean;
  className?: string;
}

/**
 * Market activity: buys and sells with no name and no size, running about 20
 * minutes behind and mixed with bot trades, so it shows nothing the chart
 * doesn't. New entries land one at a time; a repeat on the top row bumps its
 * counter instead of adding a row.
 */
export default function ActivityFeed({ ticker, limit = 8, compact = false, className = '' }: ActivityFeedProps) {
  const { entries, lastHour } = useMarketActivity(ticker);
  const { getColorBlindColors } = useSession();
  const { cardClass, mutedClass } = themeClasses;
  const navigate = useNavigate();
  const [more, setMore] = useState(false);
  const { marketData } = useMarket();

  // While the market is halted nothing trades, so the hourly counts fall to
  // zero and the card looks dead. Say it's closed instead. Re-checked each
  // 30s so the card flips on its own when the halt starts or ends.
  const [weeklyHalt, setWeeklyHalt] = useState(isWeeklyHalt);
  useEffect(() => {
    const id = setInterval(() => setWeeklyHalt(isWeeklyHalt()), 30000);
    return () => clearInterval(id);
  }, []);
  const manualHalt = !!marketData?.marketHalted;
  const halted = manualHalt || weeklyHalt;

  // The dot idles red. Each time something lands, a green layer plays over it
  // for a few seconds; it lives only while its animation runs, so the color
  // and the motion end on the same frame.
  const [tick, setTick] = useState(0);
  const last = useRef('');
  const head = entries[0] ? `${entries[0].id}:${entries[0].count}` : '';
  useEffect(() => {
    if (!head || head === last.current) return;
    last.current = head;
    setTick((t) => t + 1);
  }, [head]);

  const total = lastHour.buys + lastHour.sells;
  const buyPct = total ? (lastHour.buys / total) * 100 : 50;
  const up = getColorBlindColors(true).text;
  const down = getColorBlindColors(false).text;
  const shown = entries.slice(0, more ? limit * 3 : limit);

  return (
    <section className={`${cardClass} border rounded-sm mb-4 ${className}`}>
      <header className="px-4 pt-3 pb-2">
        <div className="flex items-center justify-between">
          <h2 className={`text-xs font-semibold uppercase tracking-wide ${mutedClass}`}>
            {ticker ? `Recent trades on $${ticker}` : 'Recent trades'}
          </h2>
          {halted ? (
            <span className={`text-[11px] font-semibold uppercase tracking-wide ${mutedClass}`}>Market closed</span>
          ) : (
            <span className={`act-dot w-2 h-2 rounded-full bg-current ${down}`}>
              {tick > 0 && <span key={tick} className={`act-live absolute inset-0 rounded-full bg-current ${up}`} />}
            </span>
          )}
        </div>
        {halted ? (
          <p className={`mt-2 text-xs ${mutedClass}`}>
            {manualHalt
              ? 'Trading is paused. The last trades before the pause are below.'
              : `Closed for the chapter review. Trading reopens at ${marketTimes().reopenTime}. The last trades before the close are below.`}
          </p>
        ) : (
          /* Buys against sells over the last hour of the feed. */
          <div className="mt-2.5">
            <div className="flex h-1.5 rounded-full overflow-hidden light:bg-zinc-200 dark:bg-zinc-800">
              <div className={`act-bar bg-current ${up}`} style={{ width: `${buyPct}%` }} />
              <div className={`act-bar bg-current ${down} opacity-80`} style={{ width: `${100 - buyPct}%` }} />
            </div>
            {!compact && (
              <div className="mt-1 flex justify-between text-[11px] tabular-nums">
                <span className={up}>{plural(lastHour.buys, 'buy')}</span>
                <span className={mutedClass}>last hour</span>
                <span className={down}>{plural(lastHour.sells, 'sell')}</span>
              </div>
            )}
          </div>
        )}
      </header>

      {shown.length ? (
        <ul className="px-1 pb-1">
          {shown.map((e) => (
            <Row key={e.id} e={e} onOpen={(t) => navigate(`/stock/${t}`)} />
          ))}
        </ul>
      ) : (
        <p className={`px-4 pb-4 text-sm ${mutedClass}`}>{halted ? 'No trades before the close.' : 'No trades yet.'}</p>
      )}

      {entries.length > limit && (
        <footer className="px-4 py-2 border-t text-right text-xs light:border-amber-200 dark:border-zinc-800">
          <button onClick={() => setMore((m) => !m)} className="text-orange-500 hover:underline">
            {more ? 'Show less' : 'Show more'}
          </button>
        </footer>
      )}
    </section>
  );
}
