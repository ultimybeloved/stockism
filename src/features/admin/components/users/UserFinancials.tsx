import { formatCurrency } from '../../../../utils/formatters';
import { moneyBreakdown } from '../../utils/moneyBreakdown';
// Extracted from UsersTab.jsx, which was past the 400-line component limit.
import type { AdminCommonProps } from '../types';
import type { LoadedAdminUser } from '../../utils/adminShared';
import type { PriceMap, UserData } from '../../../../types';
import AdminIcon from '../AdminIcon';

const signed = (value: number) => `${value >= 0 ? '+' : ''}${formatCurrency(value)}`;

const UserFinancials = ({
  textClass,
  mutedClass,
  loading,
  prices,
  selectedUser,
  calculateLivePortfolioValue,
  handleSyncSingleUser,
}: Pick<AdminCommonProps, 'textClass' | 'mutedClass' | 'loading'> & {
  prices: PriceMap;
  selectedUser: LoadedAdminUser;
  calculateLivePortfolioValue: (userData: UserData) => number | null;
  handleSyncSingleUser: (userId: string) => void;
}) => (
  <>
    {/* Sync Status */}
    {(() => {
      const liveValue = calculateLivePortfolioValue(selectedUser);
      const storedValue = selectedUser.portfolioValue || 0;
      const difference = liveValue !== null ? Math.abs(liveValue - storedValue) : 0;
      const isOutOfSync = difference > 0.01;
      const lastSynced = selectedUser.lastSyncedAt;

      return (
        <div className="p-3 rounded mb-4 light:bg-white dark:bg-slate-600">
          <div className="flex items-center justify-between mb-2">
            <h4 className={`text-xs font-semibold uppercase ${mutedClass}`}>
              <AdminIcon name="reroll" />
              Sync Status
            </h4>
            <button
              onClick={() => handleSyncSingleUser(selectedUser.id)}
              disabled={loading}
              className="px-3 py-1 text-xs bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded disabled:opacity-50"
            >
              {loading ? '...' : 'Sync Now'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <div className={`text-xs ${mutedClass}`}>Stored Value</div>
              <div className={`font-bold ${textClass}`}>{formatCurrency(storedValue)}</div>
            </div>
            <div>
              <div className={`text-xs ${mutedClass}`}>Calculated Value</div>
              <div
                className={`font-bold ${liveValue !== null ? (isOutOfSync ? 'text-orange-500' : 'text-green-500') : mutedClass}`}
              >
                {liveValue !== null ? formatCurrency(liveValue) : 'N/A'}
              </div>
            </div>
            <div>
              <div className={`text-xs ${mutedClass}`}>Difference</div>
              <div className={`font-bold ${isOutOfSync ? 'text-red-500' : 'text-green-500'}`}>
                {liveValue !== null ? formatCurrency(difference) : 'N/A'}
              </div>
            </div>
            <div>
              <div className={`text-xs ${mutedClass}`}>Status</div>
              <div className={`font-bold text-xs ${isOutOfSync ? 'text-orange-500' : 'text-green-500'}`}>
                {isOutOfSync ? (
                  <>
                    <AdminIcon name="warning" />
                    Out of Sync
                  </>
                ) : (
                  <>
                    <AdminIcon name="success" />
                    Synced
                  </>
                )}
              </div>
            </div>
          </div>

          {lastSynced && (
            <div className={`mt-2 pt-2 border-t light:border-slate-200 dark:border-slate-500 text-xs ${mutedClass}`}>
              Last synced:{' '}
              {lastSynced instanceof Date
                ? lastSynced.toLocaleString()
                : new Date((lastSynced as { seconds: number }).seconds * 1000).toLocaleString()}
            </div>
          )}
        </div>
      );
    })()}

    {/* Financial Breakdown */}
    {(() => {
      const {
        tradingProfit,
        betProfit,
        checkinBonus,
        totalTrades,
        profitableTrades,
        totalBets,
        wonBets,
        holdingsValue,
        totalCostBasis,
        unrealizedGains,
      } = moneyBreakdown(selectedUser, prices);

      return (
        <div className="p-3 rounded mb-4 light:bg-white dark:bg-slate-600">
          <h4 className={`text-xs font-semibold uppercase ${mutedClass} mb-3`}>
            <AdminIcon name="cash" />
            Money Breakdown
          </h4>

          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className={mutedClass}>Trading Realized P&L:</span>
              <span className={`font-bold ${tradingProfit >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                {signed(tradingProfit)}
              </span>
            </div>
            {totalTrades > 0 && (
              <div className="flex justify-between pl-4">
                <span className={`text-xs ${mutedClass}`}>
                  {totalTrades} trades • {profitableTrades} wins ({((profitableTrades / totalTrades) * 100).toFixed(0)}
                  %)
                </span>
                <span className={`text-xs ${mutedClass}`}>
                  avg: {formatCurrency(tradingProfit / totalTrades)}/trade
                </span>
              </div>
            )}

            <div className="flex justify-between">
              <span className={mutedClass}>Holdings Unrealized:</span>
              <span className={`font-bold ${unrealizedGains >= 0 ? 'text-cyan-500' : 'text-orange-500'}`}>
                {signed(unrealizedGains)}
              </span>
            </div>
            <div className="flex justify-between pl-4">
              <span className={`text-xs ${mutedClass}`}>
                Cost basis: {formatCurrency(totalCostBasis)} → Value: {formatCurrency(holdingsValue)}
              </span>
            </div>

            {totalBets > 0 && (
              <>
                <div className="flex justify-between">
                  <span className={mutedClass}>Betting Net:</span>
                  <span className={`font-bold ${betProfit >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                    {signed(betProfit)}
                  </span>
                </div>
                <div className="flex justify-between pl-4">
                  <span className={`text-xs ${mutedClass}`}>
                    {wonBets}/{totalBets} bets won ({totalBets > 0 ? ((wonBets / totalBets) * 100).toFixed(0) : 0}%)
                  </span>
                </div>
              </>
            )}

            {checkinBonus > 0 && (
              <div className="flex justify-between">
                <span className={mutedClass}>Check-in Bonuses:</span>
                <span className="font-bold text-blue-500">{signed(checkinBonus)}</span>
              </div>
            )}

            <div className="flex justify-between pt-2 border-t light:border-slate-300 dark:border-slate-500">
              <span className={`font-semibold ${textClass}`}>Total Income:</span>
              <span
                className={`font-bold ${tradingProfit + betProfit + checkinBonus >= 0 ? 'text-green-500' : 'text-red-500'}`}
              >
                {signed(tradingProfit + betProfit + checkinBonus)}
              </span>
            </div>

            <div className="pt-2 border-t light:border-slate-300 dark:border-slate-500">
              <div className="flex justify-between text-xs">
                <span className={mutedClass}>Total Trades:</span>
                <span className={textClass}>{selectedUser.totalTrades || 0}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className={mutedClass}>Check-ins:</span>
                <span className={textClass}>{selectedUser.totalCheckins || 0}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className={mutedClass}>Crew:</span>
                <span className={textClass}>{selectedUser.crew || 'None'}</span>
              </div>
            </div>
          </div>
        </div>
      );
    })()}

    {/* Margin/Loan Info */}
    {(selectedUser.marginEnabled || selectedUser.activeLoan) && (
      <div className="p-2 rounded mb-4 light:bg-amber-50 dark:bg-amber-900/30">
        <h4 className="text-xs font-semibold uppercase text-amber-500 mb-2">Debt Info</h4>
        {selectedUser.marginEnabled && (
          <div className="text-sm flex justify-between">
            <span className={mutedClass}>Margin Used:</span>
            <span className="text-amber-500 font-bold">{formatCurrency(selectedUser.marginUsed)}</span>
          </div>
        )}
        {selectedUser.activeLoan && (
          <div className="text-sm flex justify-between">
            <span className={mutedClass}>Active Loan:</span>
            <span className="text-red-500 font-bold">${selectedUser.activeLoan.principal?.toFixed(2) || '?'}</span>
          </div>
        )}
      </div>
    )}
  </>
);

export default UserFinancials;
