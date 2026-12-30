import { useState, useEffect } from 'react';
import { collection, doc, query, where, onSnapshot, type Timestamp } from 'firebase/firestore';
import { db } from '../../../firebase';
import { createPreMarketOrderFunction, cancelPreMarketOrderFunction } from '../../../api/callables';
import { formatCurrency, plural } from '../../../utils/formatters';
import { getChangeColors, themeClasses } from '../../../utils/theme';
import { calculatePriceImpactDollars, getBidAskPrices, liquidityFor } from '../../../utils/calculations';
import { getPreMarketTimeRemaining, formatCountdown, isPreMarketLockout } from '../../../utils/marketHours';
import { PRE_MARKET_MAX_BUY_BUFFER, MIN_TRADE_SHARES, MIN_EXIT_SHARES } from '../../../constants/economy';
import { formatShares, roundShares, sellableShares } from '../../../utils/tradeLimits';
import { useSession } from '../../../context/AppContext';

import { useEscapeKey } from '../../../shared/hooks/useEscapeKey';
import { marketTimes } from '../../../utils/localTime';
import { errorMessage } from '../../../utils/errors';
import type { Character } from '../../../characters';
import { useModalFocus } from '../../../shared/hooks/useModalFocus';

type PreMarketAction = 'buy' | 'sell';

interface PreMarketOrder {
  id: string;
  ticker: string;
  action: PreMarketAction;
  shares: number;
  createdAt?: Timestamp;
}

/** One ticker's totals in market/preMarketBook. */
interface BookSide {
  buy: number;
  sell: number;
  orders: number;
}
const EMPTY_SIDE: BookSide = { buy: 0, sell: 0, orders: 0 };

interface PreMarketModalProps {
  character: Character;
  price: number;
  holdings?: number;
  userCash: number;
  initialAction?: PreMarketAction;
  initialShares?: number;
  onClose: () => void;
}

const PreMarketModal = ({
  character,
  price,
  holdings,
  userCash,
  initialAction = 'buy',
  initialShares,
  onClose,
}: PreMarketModalProps) => {
  useEscapeKey(onClose);
  const dialogRef = useModalFocus();
  const { user, userData, showNotification } = useSession();
  const cb = !!userData?.colorBlindMode;
  const [action, setAction] = useState<PreMarketAction>(initialAction);
  // '' while the box is being retyped.
  const [entered, setEntered] = useState<number | ''>(
    initialShares && initialShares > 0 ? roundShares(initialShares, initialAction === 'sell') : 1,
  );
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [queue, setQueue] = useState<BookSide>(EMPTY_SIDE);
  const [myOrders, setMyOrders] = useState<PreMarketOrder[]>([]);
  const [countdown, setCountdown] = useState('');

  const { textClass, mutedClass, overlayClass, modalShellClass } = themeClasses;

  // Countdown to 21:00 UTC
  useEffect(() => {
    const tick = () => {
      const ms = getPreMarketTimeRemaining();
      if (ms <= 0) {
        onClose();
        return;
      }
      setCountdown(formatCountdown(ms));
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [onClose]);

  // Live queue totals for this ticker. Other players' orders are private; the
  // server keeps a public per-ticker summary for this preview.
  useEffect(() => {
    const unsub = onSnapshot(doc(db, 'market', 'preMarketBook'), (snap) => {
      const book = snap.data() as { session?: string; tickers?: Record<string, BookSide> } | undefined;
      const today = new Date().toISOString().slice(0, 10);
      setQueue(book?.session === today ? book.tickers?.[character.ticker] || EMPTY_SIDE : EMPTY_SIDE);
    });
    return unsub;
  }, [character.ticker]);

  // Live listener: this player's own PENDING orders for this ticker today
  useEffect(() => {
    if (!user) return;
    const preMarketStart = new Date();
    preMarketStart.setUTCHours(20, 30, 0, 0);
    const q = query(
      collection(db, 'preMarketOrders'),
      where('userId', '==', user.uid),
      where('status', '==', 'PENDING'),
    );
    const unsub = onSnapshot(q, (snap) =>
      setMyOrders(
        snap.docs
          .map((d) => ({ id: d.id, ...d.data() }) as PreMarketOrder)
          .filter((o) => o.ticker === character.ticker && (o.createdAt?.toMillis() ?? 0) >= preMarketStart.getTime()),
      ),
    );
    return unsub;
  }, [character.ticker, user]);

  // Compute indicative opening price from all currently queued orders
  const getIndicativePrice = () => {
    const net = queue.buy - queue.sell;
    if (Math.abs(net) < 0.01) return price;
    const impactDollars = calculatePriceImpactDollars(price, Math.abs(net), liquidityFor(character.ticker));
    return net > 0
      ? Math.min(price + impactDollars, price * 1.05)
      : Math.max(0.01, Math.max(price - impactDollars, price * 0.95));
  };

  const indicativePrice = getIndicativePrice();
  const { bid, ask } = getBidAskPrices(indicativePrice, character.isETF);
  const locked = isPreMarketLockout();
  const myActionOrder = myOrders.find((o) => o.action === action);
  // Buys leave headroom for the opening price to move up (impact cap + spread),
  // so a max order can't become unaffordable at the opening ask.
  const maxShares =
    action === 'buy'
      ? price > 0
        ? Math.floor((userCash / (price * PRE_MARKET_MAX_BUY_BUFFER)) * 100) / 100
        : 0
      : sellableShares(userData, character.ticker, holdings);
  // Sells go to six decimals and can be smaller than a hundredth of a share.
  // Holdings pick up fractional remainders from dividends and partial fills, and
  // clamping the box to 0.01 made a dust position impossible to queue: the order
  // went in and then failed at the auction every week.
  const isSell = action === 'sell';
  const lockedCount = isSell ? roundShares(Math.max(0, (holdings || 0) - maxShares), true) : 0;
  const minShares = isSell ? Math.min(MIN_EXIT_SHARES, maxShares) : MIN_TRADE_SHARES;
  const snap = (n: number) => roundShares(n, isSell);
  const shares = entered === '' ? 0 : entered;

  const handleSubmit = async () => {
    if (submitting || shares < minShares || shares > maxShares) return;
    setSubmitting(true);
    try {
      await createPreMarketOrderFunction({ ticker: character.ticker, action, shares, allowPartialFills: true });
      showNotification('success', `${action === 'buy' ? 'Buy' : 'Sell'} order queued for the opening auction!`);
    } catch (err) {
      showNotification('error', errorMessage(err) || 'Failed to queue order');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (orderId: string) => {
    setCancelling(orderId);
    try {
      await cancelPreMarketOrderFunction({ orderId });
      showNotification('success', 'Order canceled');
    } catch (err) {
      showNotification('error', errorMessage(err) || 'Failed to cancel order');
    } finally {
      setCancelling(null);
    }
  };

  return (
    <div className={`${overlayClass} z-50`} onClick={onClose}>
      <div ref={dialogRef} className={`${modalShellClass} p-4 max-w-md`} onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-start mb-3">
          <div>
            <h3 className={`text-lg font-bold ${textClass}`}>Pre-Market Queue</h3>
            <p className={`text-sm ${mutedClass}`}>
              {character.name} (${character.ticker})
            </p>
          </div>
          <button aria-label="Close" onClick={onClose} className={`${mutedClass} hover:text-orange-500`}>
            <span aria-hidden="true">✕</span>
          </button>
        </div>

        <div className="p-3 rounded-sm mb-3 text-xs light:bg-slate-100 light:text-slate-600 dark:bg-zinc-800 dark:text-zinc-400">
          All queued orders execute at the same opening price. Submitting early gives no advantage. Buys fill as many
          shares as your cash allows at that price.
          <span className="block mt-1 font-semibold">
            {locked ? 'Orders locked. Market opens in ' : 'Market opens in '}
            {countdown}
          </span>
          {locked && (
            <span className="block mt-0.5 text-yellow-400 font-semibold">
              The queue is closed. Queued orders will execute before the open.
            </span>
          )}
        </div>

        <div className="p-3 rounded-sm mb-3 light:bg-slate-100 dark:bg-zinc-800">
          <div className="flex justify-between text-sm">
            <span className={mutedClass}>Current price</span>
            <span className={`font-bold ${textClass}`}>{formatCurrency(price)}</span>
          </div>
          <div className="flex justify-between text-sm mt-1">
            <span className={mutedClass}>Indicative open price</span>
            <span
              className={`font-bold ${indicativePrice > price ? 'text-green-400' : indicativePrice < price ? 'text-red-400' : textClass}`}
            >
              {formatCurrency(indicativePrice)}
            </span>
          </div>
          <div className="flex justify-between text-xs mt-1">
            <span className={mutedClass}>Indicative bid / ask</span>
            <span className={mutedClass}>
              {formatCurrency(bid)} / {formatCurrency(ask)}
            </span>
          </div>
          <p className={`text-xs mt-1 ${mutedClass}`}>
            Based on {queue.orders} queued order{queue.orders !== 1 ? 's' : ''} (updates live)
          </p>
        </div>

        <div className="flex gap-2 mb-3">
          <button
            onClick={() => setAction('buy')}
            className={`flex-1 py-2 text-sm font-semibold rounded-sm ${action === 'buy' ? 'bg-green-600 text-white' : 'light:bg-slate-200 light:text-slate-600 dark:bg-zinc-800 dark:text-zinc-400'}`}
          >
            Buy
          </button>
          <button
            onClick={() => setAction('sell')}
            className={`flex-1 py-2 text-sm font-semibold rounded-sm ${action === 'sell' ? 'bg-red-600 text-white' : 'light:bg-slate-200 light:text-slate-600 dark:bg-zinc-800 dark:text-zinc-400'}`}
          >
            Sell
          </button>
        </div>

        {myActionOrder ? (
          <div className="mb-3 p-2 rounded-sm text-xs light:bg-yellow-50 light:border light:border-yellow-300 light:text-yellow-800 dark:bg-yellow-900/30 dark:border dark:border-yellow-600/40 dark:text-yellow-300">
            You already have a {action} order queued ({plural(myActionOrder.shares, 'share')}). Cancel it below to
            replace it.
          </div>
        ) : locked ? (
          <div className="mb-3 p-2 rounded-sm text-xs light:bg-yellow-50 light:border light:border-yellow-300 light:text-yellow-800 dark:bg-yellow-900/30 dark:border dark:border-yellow-600/40 dark:text-yellow-300">
            New orders are closed for this open. The queue reopens {marketTimes().preMarketOpens}.
          </div>
        ) : (
          <>
            <div className="mb-3">
              <div className="flex items-center justify-between mb-1">
                <label className={`text-sm font-semibold ${textClass}`}>Shares</label>
                <span className={`text-xs ${mutedClass}`}>Max: {formatShares(maxShares)}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  aria-label="One fewer share"
                  onClick={() => setEntered(Math.max(minShares, snap(shares - 1)))}
                  className="px-3 py-2 rounded-sm light:bg-slate-200 dark:bg-zinc-800"
                >
                  −
                </button>
                <input
                  aria-label="Shares"
                  type="number"
                  min={minShares}
                  max={maxShares}
                  step={isSell ? 'any' : '1'}
                  value={entered}
                  onChange={(e) => {
                    const n = parseFloat(e.target.value);
                    setEntered(isNaN(n) ? '' : Math.min(maxShares, Math.max(0, snap(n))));
                  }}
                  onBlur={() => {
                    if (shares < minShares) setEntered(minShares);
                  }}
                  className="flex-1 min-w-0 text-center py-2 rounded-sm border light:bg-white light:border-amber-200 light:text-slate-900 dark:bg-zinc-950 dark:border-zinc-700 dark:text-zinc-100"
                />
                <button
                  aria-label="One more share"
                  onClick={() => setEntered(Math.min(maxShares, snap(shares + 1)))}
                  className="px-3 py-2 rounded-sm light:bg-slate-200 dark:bg-zinc-800"
                >
                  +
                </button>
                <button
                  onClick={() => setEntered(maxShares)}
                  disabled={maxShares === 0}
                  className="px-3 py-2 text-sm font-semibold rounded-sm light:bg-teal-600 light:hover:bg-teal-700 light:text-white dark:bg-teal-700 dark:hover:bg-teal-600 dark:text-white disabled:opacity-50"
                >
                  Max
                </button>
              </div>
              {maxShares === 0 && (
                <p className="text-xs text-red-500 mt-1">
                  {action === 'buy' ? 'Insufficient funds' : holdings ? 'Your shares are locked' : 'No shares owned'}
                </p>
              )}
              {maxShares > 0 && shares > maxShares && (
                <p className="text-xs text-red-500 mt-1">
                  You can {action} up to {plural(maxShares, 'share', formatShares(maxShares))} right now
                </p>
              )}
              {isSell && maxShares > 0 && lockedCount > 0 && (
                <p className={`text-xs ${mutedClass} mt-1`}>
                  {plural(lockedCount, 'share', formatShares(lockedCount))} locked for now
                </p>
              )}
            </div>

            <button
              onClick={handleSubmit}
              disabled={submitting || shares < minShares || shares > maxShares || maxShares === 0}
              className={`w-full py-3 text-sm font-semibold rounded-sm mb-3 ${getChangeColors(action === 'buy', cb).bg} ${getChangeColors(action === 'buy', cb).bgHover} text-white disabled:opacity-50`}
            >
              {submitting ? 'Queuing...' : `Queue ${action === 'buy' ? 'Buy' : 'Sell'} for Market Open`}
            </button>
          </>
        )}

        {myOrders.length > 0 && (
          <div className="border-t pt-3 mb-3 light:border-slate-200 dark:border-zinc-700">
            <p className={`text-xs font-semibold mb-2 ${mutedClass}`}>Your queued orders</p>
            {myOrders.map((o) => (
              <div key={o.id} className="flex items-center justify-between py-1.5 text-sm">
                <span className={textClass}>
                  <span className={`font-semibold ${getChangeColors(o.action === 'buy', cb).text}`}>
                    {o.action.toUpperCase()}
                  </span>{' '}
                  {plural(o.shares, 'share')} @ {formatCurrency(o.action === 'buy' ? ask : bid)} est.
                </span>
                {locked ? (
                  <span className="text-xs px-2 py-1 light:text-slate-600 dark:text-zinc-400">Locked</span>
                ) : (
                  <button
                    onClick={() => handleCancel(o.id)}
                    disabled={cancelling === o.id}
                    className="text-xs px-2 py-1 rounded light:bg-slate-200 light:hover:bg-slate-300 light:text-slate-600 dark:bg-zinc-700 dark:hover:bg-zinc-600 dark:text-zinc-300 disabled:opacity-50"
                  >
                    {cancelling === o.id ? '…' : 'Cancel'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        <button onClick={onClose} className={`w-full py-2 text-sm ${mutedClass} hover:text-orange-500`}>
          Close
        </button>
      </div>
    </div>
  );
};

export default PreMarketModal;
