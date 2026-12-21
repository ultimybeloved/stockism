// The portfolio's positions: the Long / Short tabs, search and sort, dust
// clean-up, and one row per position. On phones each long row can be swiped:
// left to sell, right to buy more (it only opens the order form). Select turns
// on a tickbox per long row, to sell several stocks at once.
import { useMemo, useState, type ComponentProps } from 'react';
import type PositionDetail from './PositionDetail';
import { themeClasses } from '../../../utils/theme';
import { formatCurrency } from '../../../utils/formatters';
import { useSession, useMarket } from '../../../context/AppContext';
import ShortRow from './ShortRow';
import HoldingsControls from './HoldingsControls';
import DustCleanupBanner from './DustCleanupBanner';
import PixelIcon from '../../../shared/components/PixelIcon';
import PositionsTable from './PositionsTable';
import PositionList from './PositionList';
import { usePhone } from '../../../shared/hooks/useMediaQuery';
import { useDustCleanup } from '../hooks/useDustCleanup';
import { buildShortItems, type PortfolioItem } from '../utils/buildPositionItems';
import { filterHoldings, sortHoldings, type ShareInputs } from '../utils/shared';
import { isWeeklyHalt } from '../../../utils/marketHours';
import type { TradeAction } from '../../../types';
import SegmentedSwitch from '../../../shared/components/SegmentedSwitch';
import { usePreMarket } from '../../../shared/hooks/usePreMarket';
import { getMarketClosedState } from '../../../utils/marketHours';
import SelectSellBar from './SelectSellBar';
import GroupSellSheet from './GroupSellSheet';
import { useSellSelection } from '../hooks/useSellSelection';

type DetailProps = ComponentProps<typeof PositionDetail>;
type PositionTab = 'long' | 'short';

interface PositionsPanelProps {
  portfolioItems: PortfolioItem[];
  onTrade: (ticker: string, action: TradeAction, amount: number) => unknown;
  /** Opens the order form for a stock. */
  /** shares prefills the pre-market form (Sell all during pre-market). */
  onOpenOrder: (ticker: string, action: TradeAction, shares?: number) => void;
  onLimitSell?: DetailProps['onLimitSell'];
  drip?: DetailProps['drip'];
  onToggleDrip?: DetailProps['onToggleDrip'];
}

const PositionsPanel = ({
  portfolioItems,
  onTrade,
  onOpenOrder,
  onLimitSell,
  drip = {},
  onToggleDrip,
}: PositionsPanelProps) => {
  const { userData, holdings, shorts, showNotification } = useSession();
  const { prices, marketData } = useMarket();
  const colorBlindMode = userData?.colorBlindMode || false;
  const { mutedClass, ghostBtnClass } = themeClasses;
  const phone = usePhone();
  const [coverAmounts, setCoverAmounts] = useState<ShareInputs>({});
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [expandedShortTicker, setExpandedShortTicker] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState('value');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  // Long/short tab: open on whichever side the player actually has positions in.
  const [positionTab, setPositionTab] = useState<PositionTab>(() =>
    Object.values(holdings || {}).some((s) => s > 0) ? 'long' : 'short',
  );

  const switchPositionTab = (tab: PositionTab) => {
    setPositionTab(tab);
    setSearch(''); // a search for a long stock won't match shorts, so clear it
  };

  // Clicking the active sort flips direction; switching sort resets to a
  // sensible default (Z→A feels wrong for names, so Name defaults to A→Z).
  const handleSortChange = (key: string) => {
    if (key === sortKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  const totalWeeklyDividends = useMemo(
    () => portfolioItems.reduce((sum, item) => sum + (item.weeklyDividend || 0), 0),
    [portfolioItems],
  );
  const visibleItems = useMemo(
    () => sortHoldings(filterHoldings(portfolioItems, search), sortKey, sortDir),
    [portfolioItems, search, sortKey, sortDir],
  );
  const { dustItems, dustTotal, sweeping, handleSweep } = useDustCleanup(portfolioItems, showNotification);

  const shortItems = useMemo(() => buildShortItems({ shorts, prices }), [shorts, prices]);
  const shortDust = useDustCleanup(shortItems, showNotification, 'short');
  const dustSweepOpen = !isWeeklyHalt() && !marketData?.marketHalted;
  const visibleShorts = useMemo(
    () => sortHoldings(filterHoldings(shortItems, search), sortKey, sortDir),
    [shortItems, search, sortKey, sortDir],
  );

  // Pre-market: Sell all queues the whole position for the opening auction.
  const pre = usePreMarket();
  const totalValue = portfolioItems.reduce((sum, item) => sum + item.value, 0);
  const actions = {
    onOrder: onOpenOrder,
    onSellAll: (ticker: string, shares: number) =>
      pre ? onOpenOrder(ticker, 'sell', shares) : onTrade(ticker, 'sell', shares),
    onLimitSell,
    drip,
    onToggleDrip,
  };

  const selection = useSellSelection(portfolioItems);
  const [selling, setSelling] = useState(false);
  const closedReason = getMarketClosedState(marketData).closed
    ? 'The market is closed, so nothing can be sold right now.'
    : null;
  const selectProps = selection.selecting
    ? { selection: { isPicked: selection.isPicked, canPick: selection.canPick, toggle: selection.toggle } }
    : {};

  if (portfolioItems.length === 0 && shortItems.length === 0) return null;

  return (
    <>
      <SegmentedSwitch
        label="Positions"
        size="md"
        fill
        className="mb-3"
        options={(
          [
            { key: 'long', label: 'Long', icon: 'trade', set: 'ui', count: portfolioItems.length },
            { key: 'short', label: 'Short', icon: 'chart_down', set: 'discord', count: shortItems.length },
          ] as const
        ).map(
          (t) =>
            [
              t.key,
              <>
                <PixelIcon name={t.icon} set={t.set} className="w-4 h-4" />
                {t.label} <span className="font-normal">({t.count})</span>
              </>,
            ] as const,
        )}
        value={positionTab}
        onChange={switchPositionTab}
      />

      <HoldingsControls
        search={search}
        setSearch={setSearch}
        sortKey={sortKey}
        sortDir={sortDir}
        onSortChange={handleSortChange}
      />

      {positionTab === 'long' ? (
        <>
          {dustItems.length > 0 && dustSweepOpen && (
            <DustCleanupBanner count={dustItems.length} total={dustTotal} sweeping={sweeping} onConfirm={handleSweep} />
          )}
          {portfolioItems.length === 0 ? (
            <p className={`text-sm text-center py-4 ${mutedClass}`}>No long positions.</p>
          ) : visibleItems.length === 0 ? (
            <p className={`text-sm text-center py-4 ${mutedClass}`}>No holdings match your search.</p>
          ) : (
            <>
              {selection.selecting ? (
                <SelectSellBar selection={selection} closedReason={closedReason} onSell={() => setSelling(true)} />
              ) : (
                <div className="flex items-center justify-between gap-2 mb-2">
                  {!pre && portfolioItems.length > 1 ? (
                    <button
                      type="button"
                      onClick={selection.start}
                      className={`text-xs font-semibold px-2.5 py-1 rounded-sm border ${ghostBtnClass}`}
                    >
                      Select
                    </button>
                  ) : (
                    <span />
                  )}
                  {totalWeeklyDividends > 0 && (
                    <p className={`text-xs ${mutedClass}`}>
                      ~{formatCurrency(totalWeeklyDividends)} / week in dividends
                    </p>
                  )}
                </div>
              )}
              {selling && (
                <GroupSellSheet
                  rows={selection.chosen}
                  onBack={() => setSelling(false)}
                  onDone={() => {
                    setSelling(false);
                    selection.cancel();
                  }}
                />
              )}
              {phone ? (
                <PositionList items={visibleItems} totalValue={totalValue} {...actions} {...selectProps} />
              ) : (
                <PositionsTable
                  items={visibleItems}
                  totalValue={totalValue}
                  sortKey={sortKey}
                  sortDir={sortDir}
                  onSort={handleSortChange}
                  expanded={expandedTicker}
                  setExpanded={setExpandedTicker}
                  {...actions}
                  {...selectProps}
                />
              )}
            </>
          )}
        </>
      ) : shortItems.length === 0 ? (
        <p className={`text-sm text-center py-4 ${mutedClass}`}>No short positions.</p>
      ) : visibleShorts.length === 0 ? (
        <p className={`text-sm text-center py-4 ${mutedClass}`}>No shorts match your search.</p>
      ) : (
        <div className="space-y-2">
          {shortDust.dustItems.length > 0 && dustSweepOpen && (
            <DustCleanupBanner
              side="short"
              count={shortDust.dustItems.length}
              total={shortDust.dustTotal}
              sweeping={shortDust.sweeping}
              onConfirm={shortDust.handleSweep}
            />
          )}
          {visibleShorts.map((item) => (
            <ShortRow
              key={`short-${item.ticker}`}
              item={item}
              isExpanded={expandedShortTicker === item.ticker}
              onToggle={(t) => setExpandedShortTicker(expandedShortTicker === t ? null : t)}
              coverAmounts={coverAmounts}
              setCoverAmounts={setCoverAmounts}
              onCover={(ticker, amount) => onTrade(ticker, 'cover', amount)}
              colorBlindMode={colorBlindMode}
            />
          ))}
        </div>
      )}
    </>
  );
};

export default PositionsPanel;
