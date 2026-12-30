import { useCallback } from 'react';
import { placeBetFunction, buyEventSharesFunction, sellEventSharesFunction } from '../../../api/callables';
import { formatCurrency } from '../../../utils/formatters';
import { getTotalInvested } from '../../../utils/calculations';
import { formatShares } from '../../../utils/tradeLimits';
import { isWeeklyHalt } from '../../../utils/marketHours';
import { marketTimes } from '../../../utils/localTime';
import { reportUnexpected } from '../../../monitoring';
import { errorMessage } from '../../../utils/errors';
import { bettingClosesAt } from '../utils/closing';
import type { ActionHookDeps } from '../../../shared/hooks/types';

export function usePredictionManagement({
  user,
  userData,
  getMarket,
  showNotification,
  setLoadingKey,
}: ActionHookDeps & { getMarket: NonNullable<ActionHookDeps['getMarket']> }) {
  // Every prediction lane closes with the market. Mirrors the server checks in
  // predictions.js and eventMarket.js so a click fails here with a readable
  // message instead of bouncing off a Cloud Function.
  const haltMessage = useCallback(() => {
    const { marketData } = getMarket();
    if (marketData?.marketHalted) {
      return `Market closed: ${marketData.haltReason || 'Emergency halt in progress'}`;
    }
    if (isWeeklyHalt()) {
      return `Betting is closed for chapter review. It reopens ${marketTimes().reopen}.`;
    }
    return null;
  }, [getMarket]);

  const handleBet = useCallback(
    async (predictionId: string, option: string, amount: number): Promise<boolean> => {
      if (!user || !userData) {
        showNotification('info', 'Sign in to place bets!');
        return false;
      }
      const halted = haltMessage();
      if (halted) {
        showNotification('error', halted);
        return false;
      }
      const cash = userData.cash ?? 0;
      if (cash < amount) {
        showNotification('error', 'Insufficient funds!');
        return false;
      }
      const totalInvested = getTotalInvested(userData.holdings, userData.costBasis, userData.shorts);
      if (totalInvested <= 0) {
        showNotification('error', 'You must invest in the market before placing bets!');
        return false;
      }
      // The shared side-game limit is what the stocks would sell for, not what
      // they cost: the slip caps the amount at it and the server checks it.
      const prediction = getMarket().predictions.find((p) => p.id === predictionId);
      if (!prediction || prediction.resolved || bettingClosesAt(prediction.endsAt) < Date.now()) {
        showNotification('error', 'Betting has ended!');
        return false;
      }
      const existingBet = userData.bets?.[predictionId];
      if (existingBet && existingBet.option !== option) {
        showNotification('error', `You already bet on "${existingBet.option}"!`);
        return false;
      }
      setLoadingKey('placeBet', true);
      try {
        await placeBetFunction({ predictionId, option, amount });
        showNotification('success', `Bet ${formatCurrency(amount)} on "${option}"!`);
        return true;
      } catch (error) {
        reportUnexpected(error, { where: 'handleBet', predictionId, option, amount });
        const msg = errorMessage(error) || 'Bet failed';
        showNotification('error', msg.includes('Insufficient') ? 'Insufficient funds!' : msg);
        return false;
      } finally {
        setLoadingKey('placeBet', false);
      }
    },
    [user, userData, getMarket, haltMessage, showNotification, setLoadingKey],
  );

  // Long-term event-share markets (AMM-priced). Cash and positions come from the
  // live account record.
  const handleBuyEventShares = useCallback(
    async (marketId: string, outcome: string, shares: number) => {
      if (!user || !userData) {
        showNotification('info', 'Sign in to trade!');
        return null;
      }
      const haltedBuy = haltMessage();
      if (haltedBuy) {
        showNotification('error', haltedBuy);
        return null;
      }
      setLoadingKey('eventTrade', true);
      try {
        const res = await buyEventSharesFunction({ marketId, outcome, shares });
        const cost = res?.data?.cost || 0;
        showNotification('success', `Bought ${formatShares(shares)} "${outcome}" for ${formatCurrency(cost)}`);
        return res?.data || null;
      } catch (error) {
        reportUnexpected(error, { where: 'handleBuyEventShares', marketId, outcome, shares });
        const msg = errorMessage(error) || 'Trade failed';
        showNotification('error', msg.includes('Insufficient') ? 'Insufficient funds!' : msg);
        return null;
      } finally {
        setLoadingKey('eventTrade', false);
      }
    },
    [user, userData, haltMessage, showNotification, setLoadingKey],
  );

  const handleSellEventShares = useCallback(
    async (marketId: string, outcome: string, shares: number) => {
      if (!user || !userData) {
        showNotification('info', 'Sign in to trade!');
        return null;
      }
      const haltedSell = haltMessage();
      if (haltedSell) {
        showNotification('error', haltedSell);
        return null;
      }
      setLoadingKey('eventTrade', true);
      try {
        const res = await sellEventSharesFunction({ marketId, outcome, shares });
        const refund = res?.data?.refund || 0;
        showNotification('success', `Sold ${formatShares(shares)} "${outcome}" for ${formatCurrency(refund)}`);
        return res?.data || null;
      } catch (error) {
        reportUnexpected(error, { where: 'handleSellEventShares', marketId, outcome, shares });
        showNotification('error', errorMessage(error) || 'Trade failed');
        return null;
      } finally {
        setLoadingKey('eventTrade', false);
      }
    },
    [user, userData, haltMessage, showNotification, setLoadingKey],
  );

  return { handleBet, handleBuyEventShares, handleSellEventShares };
}
