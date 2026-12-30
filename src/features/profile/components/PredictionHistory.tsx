import { formatCurrency } from '../../../utils/formatters';
import { themeClasses } from '../../../utils/theme';
import { useMarket } from '../../../context/AppContext';
import { lmsrPrices } from '../../../utils/calculations';
import { EVENT_AMM_LIQUIDITY } from '../../../constants/economy';
import type { EventMarketDoc, PredictionDoc, UserBet, UserData } from '../../../types';
import PixelIcon from '../../../shared/components/PixelIcon';
import { winnersOf } from '../../predictions/utils/odds';
import { formatShares } from '../../../utils/tradeLimits';

/** One of the player's bets, joined to its prediction. */
export type BetHistoryEntry = UserBet & {
  predictionId: string;
  prediction?: PredictionDoc & { pools?: Record<string, number> };
};

// Active bets + resolved prediction history (weekly), plus long-term event positions.
const PredictionHistory = ({
  userBetHistory = [],
  userData,
}: {
  userBetHistory?: BetHistoryEntry[];
  userData: UserData | null;
}) => {
  const { textClass, mutedClass, borderClass } = themeClasses;
  const { predictions } = useMarket();

  // Calculate potential payout for active bets
  const calculatePotentialPayout = (bet: BetHistoryEntry) => {
    if (!bet.prediction || bet.prediction.resolved) return null;

    const pools = bet.prediction.pools || {};
    const totalPool = Object.values(pools).reduce((sum, p) => sum + p, 0);
    const myPool = pools[bet.option ?? ''] || 0;

    if (myPool === 0) return 0;

    const myShare = bet.amount / myPool;
    return myShare * totalPool;
  };

  // A canceled question is never resolved, so a refunded bet has to be told apart.
  const isRefund = (b: BetHistoryEntry) => Boolean(b.refunded || b.prediction?.cancelled);
  const activeBets = userBetHistory.filter((b) => b.prediction && !b.prediction.resolved && !isRefund(b));
  const pastBets = userBetHistory.filter((b) => b.prediction?.resolved || isRefund(b) || b.paid !== undefined);

  // Long-term event-share positions
  const eventPositions = userData?.eventPositions || {};
  const eventEntries = Object.entries(eventPositions)
    .map(([marketId, pos]) => {
      const market = predictions?.find((p) => p.id === marketId && p.type === 'event') as EventMarketDoc | undefined;
      return { marketId, ...pos, market };
    })
    .filter((e) => e.market && e.shares && Object.values(e.shares).some((s) => s > 0))
    .sort((a, b) => (a.market?.resolved ? 1 : 0) - (b.market?.resolved ? 1 : 0));

  return (
    <>
      {/* Long-Term Positions */}
      {eventEntries.length > 0 && (
        <div>
          <h3 className={`font-semibold ${textClass} mb-2`}>
            <PixelIcon name="crystal" className="w-4 h-4 mr-1 align-[-3px]" />
            Long-Term Positions
          </h3>
          <div className="space-y-2">
            {eventEntries.map((entry) => {
              // The filter above dropped entries with no market.
              const { marketId, shares, payout } = entry;
              const market = entry.market!;
              const outcomes = market.outcomes || [];
              const b = market.b || EVENT_AMM_LIQUIDITY;
              const q =
                Array.isArray(market.q) && market.q.length === outcomes.length ? market.q : outcomes.map(() => 0);
              const prices = lmsrPrices(q, b);
              const liveValue = outcomes.reduce((s, o, i) => s + (shares[o] || 0) * prices[i]!, 0);
              const owned = outcomes.map((o) => ({ o, qty: shares[o] || 0 })).filter((x) => x.qty > 0);
              const resolved = market.resolved;
              const won = resolved && (payout ?? 0) > 0;
              return (
                <div key={marketId} className={`p-3 rounded-sm border ${borderClass}`}>
                  <p className={`text-sm font-semibold ${textClass}`}>{market.question}</p>
                  <div className="flex justify-between items-center mt-1">
                    <span className={`text-xs ${mutedClass}`}>
                      {owned.map((x) => `${formatShares(x.qty)} ${x.o}`).join(', ')}
                    </span>
                    {resolved ? (
                      <span
                        className={`text-xs font-semibold ${won ? (userData?.colorBlindMode ? 'text-teal-500' : 'text-green-500') : userData?.colorBlindMode ? 'text-purple-400' : 'text-red-400'}`}
                      >
                        {won ? `Won ${formatCurrency(payout)}` : 'Expired'}
                      </span>
                    ) : (
                      <span className={`text-xs ${mutedClass}`}>Value {formatCurrency(liveValue)}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Active Bets */}
      {activeBets.length > 0 && (
        <div>
          <h3 className={`font-semibold ${textClass} mb-2`}>
            <PixelIcon name="crystal" className="w-4 h-4 mr-1 align-[-3px]" />
            Active Bets
          </h3>
          <div className="space-y-2">
            {activeBets.map((bet) => {
              const potentialPayout = calculatePotentialPayout(bet);
              return (
                <div key={bet.predictionId} className={`p-3 rounded-sm border ${borderClass}`}>
                  <p className={`text-sm font-semibold ${textClass}`}>{bet.prediction?.question || bet.question}</p>
                  <div className="flex justify-between items-center mt-2">
                    <div>
                      <span className={`text-xs ${mutedClass}`}>Your bet: </span>
                      <span className="text-orange-500 font-semibold">{formatCurrency(bet.amount)}</span>
                      <span className={`text-xs ${mutedClass}`}> on </span>
                      <span className={`text-sm font-semibold ${textClass}`}>"{bet.option}"</span>
                    </div>
                    {potentialPayout !== null && (
                      <div className="text-right">
                        <p className={`text-xs ${mutedClass}`}>Potential payout</p>
                        <p className={`font-semibold ${userData?.colorBlindMode ? 'text-teal-500' : 'text-green-500'}`}>
                          {formatCurrency(potentialPayout)}
                        </p>
                      </div>
                    )}
                  </div>
                  {!bet.paid && (
                    <p className={`text-xs ${mutedClass} mt-1`}>
                      <PixelIcon name="hourglass" className="w-3.5 h-3.5 mr-1 align-[-2px]" />
                      Awaiting results...
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Past Predictions */}
      <div>
        <h3 className={`font-semibold ${textClass} mb-2`}>Past Predictions</h3>
        {pastBets.length === 0 ? (
          <p className={`text-sm ${mutedClass}`}>No past predictions yet.</p>
        ) : (
          <div className="space-y-2">
            {pastBets.map((bet) => {
              // A question can have more than one right answer. One no longer on
              // the list is judged by what was saved on the bet.
              const answers = bet.prediction ? winnersOf(bet.prediction) : bet.outcome ? [String(bet.outcome)] : [];
              const refunded = isRefund(bet);
              const won = !refunded && (answers.includes(bet.option ?? '') || (bet.payout ?? 0) > 0);
              const paidOut = bet.paid === true;
              const colorBlindMode = userData?.colorBlindMode || false;
              const winBorderBg = colorBlindMode
                ? 'light:border-teal-300 light:bg-teal-50 dark:border-teal-700 dark:bg-teal-900/20'
                : 'light:border-green-300 light:bg-green-50 dark:border-green-700 dark:bg-green-900/20';
              const loseBorderBg = colorBlindMode
                ? 'light:border-purple-200 light:bg-purple-50 dark:border-purple-700/50 dark:bg-purple-900/10'
                : 'light:border-red-200 light:bg-red-50 dark:border-red-700/50 dark:bg-red-900/10';
              const winText = colorBlindMode ? 'text-teal-500' : 'text-green-500';
              const loseText = colorBlindMode ? 'text-purple-400' : 'text-red-400';
              const rowClass = refunded ? borderClass : won ? winBorderBg : loseBorderBg;
              const answerText = refunded ? textClass : won ? winText : loseText;

              return (
                <div key={bet.predictionId} className={`p-3 rounded-sm border ${rowClass}`}>
                  <div className="flex justify-between items-start">
                    <div className="flex-1">
                      <p className={`text-sm font-semibold ${textClass}`}>
                        {bet.prediction?.question || bet.question || 'Past prediction (details unavailable)'}
                      </p>
                      <p className={`text-xs ${mutedClass} mt-1`}>
                        Your answer: <span className={`font-semibold ${answerText}`}>"{bet.option}"</span>
                        {answers.length > 0 && (
                          <span>
                            {' '}
                            • Correct answer{answers.length > 1 ? 's' : ''}:{' '}
                            <span className="text-orange-500">{answers.map((a) => `"${a}"`).join(', ')}</span>
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="text-right ml-2">
                      {refunded ? (
                        <p className={`${mutedClass} font-semibold`}>Refunded</p>
                      ) : won ? (
                        <>
                          <p className={`${winText} font-bold`}>✓ Won</p>
                          {bet.payout && <p className={`${winText} text-sm`}>+{formatCurrency(bet.payout)}</p>}
                        </>
                      ) : (
                        <p className={`${loseText} font-semibold`}>✗ Lost</p>
                      )}
                    </div>
                  </div>
                  <div className={`text-xs mt-2 ${mutedClass}`}>
                    Bet: {formatCurrency(bet.amount)}
                    {refunded ? (
                      <span className="ml-2">This question was canceled.</span>
                    ) : paidOut ? (
                      <span className={`${winText} ml-2`}>✓ Paid out to winners</span>
                    ) : won ? (
                      <span className="text-amber-500 ml-2">
                        <PixelIcon name="hourglass" className="w-3.5 h-3.5 mr-1 align-[-2px]" />
                        Payout pending
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
};

export default PredictionHistory;
