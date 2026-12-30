import { themeClasses } from '../../../utils/theme';
import { formatCurrency, plural } from '../../../utils/formatters';
import { formatShares } from '../../../utils/tradeLimits';
import { SHORT_MARGIN_CALL_THRESHOLD, SHORT_MARGIN_WARNING_THRESHOLD } from '../../../constants/economy';
import type { Dispatch, SetStateAction } from 'react';
import type { buildShortItems } from '../utils/buildPositionItems';
import type { ShareInputs } from '../utils/shared';
import { pressable } from '../../../utils/a11y';
import PixelIcon from '../../../shared/components/PixelIcon';
import { roundShares } from '../../../utils/tradeLimits';

type ShortItem = ReturnType<typeof buildShortItems>[number];

type CoverAmounts = ShareInputs;

interface ShortRowProps {
  item: ShortItem;
  isExpanded: boolean;
  onToggle: (ticker: string) => void;
  coverAmounts: CoverAmounts;
  setCoverAmounts: Dispatch<SetStateAction<CoverAmounts>>;
  onCover: (ticker: string, shares: number) => void;
  colorBlindMode: boolean;
}

// A single short-position row in the portfolio modal (collapsed summary + expanded
// stats / equity ratio / cover controls).
const ShortRow = ({
  item,
  isExpanded,
  onToggle,
  coverAmounts,
  setCoverAmounts,
  onCover,
  colorBlindMode,
}: ShortRowProps) => {
  const { textClass, mutedClass } = themeClasses;
  // A short can be under one share, so "one" is whatever there is.
  const oneShare = Math.min(1, item.shares);
  const isAtRisk = item.equityRatio < SHORT_MARGIN_WARNING_THRESHOLD;
  const liqPrice = item.liquidationPrice;
  const pctToLiq =
    liqPrice && item.currentPrice > 0 ? ((liqPrice - item.currentPrice) / item.currentPrice) * 100 : null;

  return (
    <div
      className={`rounded-sm border ${
        isAtRisk
          ? 'border-orange-500 bg-orange-500/10'
          : 'light:border-amber-200 light:bg-amber-50 dark:border-zinc-800 dark:bg-zinc-900/50'
      }`}
    >
      {/* Main Row - Clickable */}
      <div className="p-3 cursor-pointer hover:bg-opacity-80" {...pressable(() => onToggle(item.ticker))}>
        <div className="flex justify-between items-center">
          <div className="flex-1">
            <div className="flex items-center gap-2">
              <span className="text-orange-500 font-mono font-semibold">${item.ticker}</span>
              <span className="text-xs px-1.5 py-0.5 rounded light:bg-orange-100 light:text-orange-500 dark:bg-orange-900/50 dark:text-orange-400">
                SHORT
              </span>
              <span className={`text-sm ${mutedClass}`}>{item.character?.name}</span>
              <span className={`text-xs ${mutedClass}`}>{isExpanded ? '▼' : '▶'}</span>
            </div>
            <div className={`text-sm ${mutedClass} mt-0.5`}>
              {plural(item.shares, 'share', formatShares(item.shares))} shorted
              {isAtRisk && (
                <span className="text-orange-500 ml-2">
                  <PixelIcon name="warning" className="w-3 h-3 mr-1 align-[-2px]" />
                  Margin warning
                </span>
              )}
            </div>
            {liqPrice && (
              <div className={`text-xs mt-0.5 ${isAtRisk ? 'text-orange-500 font-semibold' : mutedClass}`}>
                Force-cover if it hits {formatCurrency(liqPrice)}
                {pctToLiq != null && pctToLiq > 0 ? ` (${pctToLiq.toFixed(0)}% above current)` : ''}
              </div>
            )}
          </div>
          <div className="text-right">
            <div
              className={`font-semibold ${item.totalPL >= 0 ? (colorBlindMode ? 'text-teal-500' : 'text-green-500') : colorBlindMode ? 'text-purple-500' : 'text-red-500'}`}
            >
              {item.totalPL >= 0 ? '+' : ''}
              {formatCurrency(item.totalPL)}
            </div>
            <div
              className={`text-xs ${item.totalPL >= 0 ? (colorBlindMode ? 'text-teal-500' : 'text-green-500') : colorBlindMode ? 'text-purple-500' : 'text-red-500'}`}
            >
              {item.totalPL >= 0 ? '▲' : '▼'} {Math.abs(item.totalPLPercent).toFixed(2)}%
            </div>
          </div>
        </div>
      </div>

      {/* Expanded Details */}
      {isExpanded && (
        <div className="px-3 pb-3 border-t light:border-amber-200 dark:border-zinc-800">
          {/* Stats Grid */}
          <div className="grid grid-cols-2 gap-3 mt-3 mb-3">
            <div className="p-2 rounded-sm light:bg-white dark:bg-zinc-800">
              <div className={`text-xs ${mutedClass}`}>Entry Price</div>
              <div className={`font-semibold ${textClass}`}>{formatCurrency(item.entryPrice)}</div>
            </div>
            <div className="p-2 rounded-sm light:bg-white dark:bg-zinc-800">
              <div className={`text-xs ${mutedClass}`}>Current Price</div>
              <div className={`font-semibold ${textClass}`}>{formatCurrency(item.currentPrice)}</div>
            </div>
            <div className="p-2 rounded-sm light:bg-white dark:bg-zinc-800">
              <div className={`text-xs ${mutedClass}`}>Margin Posted</div>
              <div className={`font-semibold ${textClass}`}>{formatCurrency(item.margin)}</div>
            </div>
            <div className="p-2 rounded-sm light:bg-white dark:bg-zinc-800">
              <div className={`text-xs ${mutedClass}`}>Current Equity</div>
              <div
                className={`font-semibold ${item.equity >= item.margin ? (colorBlindMode ? 'text-teal-500' : 'text-green-500') : colorBlindMode ? 'text-purple-500' : 'text-red-500'}`}
              >
                {formatCurrency(item.equity)}
              </div>
            </div>
          </div>

          {/* Equity Ratio Bar */}
          <div className="mb-3">
            <div className={`text-xs ${mutedClass} mb-1 flex justify-between`}>
              <span>Equity Ratio: {(item.equityRatio * 100).toFixed(1)}%</span>
              <span className={isAtRisk ? 'text-orange-500' : colorBlindMode ? 'text-teal-500' : 'text-green-500'}>
                {liqPrice ? `Force-cover at ${formatCurrency(liqPrice)}` : 'Healthy'}
              </span>
            </div>
            <div className="h-2 rounded-full light:bg-zinc-200 dark:bg-zinc-800">
              <div
                className={`h-full rounded-full ${
                  item.equityRatio < SHORT_MARGIN_CALL_THRESHOLD
                    ? colorBlindMode
                      ? 'bg-purple-500'
                      : 'bg-red-500'
                    : item.equityRatio < SHORT_MARGIN_WARNING_THRESHOLD
                      ? 'bg-orange-500'
                      : colorBlindMode
                        ? 'bg-teal-500'
                        : 'bg-green-500'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, item.equityRatio * 100))}%` }}
              />
            </div>
          </div>

          {/* Cover Controls */}
          <div className="flex items-center gap-2">
            <input
              aria-label="Shares to cover"
              type="number"
              min="0"
              max={item.shares}
              step="any"
              value={coverAmounts[item.ticker] ?? oneShare}
              onChange={(e) => {
                const val = e.target.value;
                if (val === '') {
                  setCoverAmounts((prev) => ({ ...prev, [item.ticker]: '' }));
                } else {
                  const num = roundShares(parseFloat(val) || 0, true);
                  setCoverAmounts((prev) => ({
                    ...prev,
                    [item.ticker]: Math.min(item.shares, Math.max(0, num)),
                  }));
                }
              }}
              onBlur={() => {
                if (!(coverAmounts[item.ticker] ?? oneShare)) {
                  setCoverAmounts((prev) => ({ ...prev, [item.ticker]: oneShare }));
                }
              }}
              onClick={(e) => e.stopPropagation()}
              className="w-20 px-2 py-1 text-sm text-center rounded-sm border light:bg-white light:border-amber-200 dark:bg-zinc-950 dark:border-zinc-700 dark:text-zinc-100"
            />
            <button
              onClick={(e) => {
                e.stopPropagation();
                onCover(item.ticker, coverAmounts[item.ticker] || oneShare);
              }}
              className="px-4 py-1.5 text-xs font-semibold uppercase bg-green-600 hover:bg-green-700 text-white rounded-sm"
            >
              Cover
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onCover(item.ticker, item.shares);
              }}
              className="px-3 py-1.5 text-xs font-semibold rounded-sm light:bg-slate-200 light:text-zinc-600 light:hover:bg-slate-300 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-slate-600"
            >
              Cover All
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default ShortRow;
