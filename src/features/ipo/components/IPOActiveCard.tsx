import { useState } from 'react';
import { CHARACTER_MAP } from '../../../characters';
import { themeClasses } from '../../../utils/theme';
import { formatCurrency, formatTimeRemaining, plural } from '../../../utils/formatters';
import { formatShares } from '../../../utils/tradeLimits';
import { IPO_TOTAL_SHARES, IPO_MAX_PER_USER } from '../../../constants';
import { useSession } from '../../../context/AppContext';

import type { IPO } from '../../../types';
import PixelIcon from '../../../shared/components/PixelIcon';

const IPOActiveCard = ({
  ipo,
  onBuyIPO,
}: {
  ipo: IPO;
  onBuyIPO: (ticker: string, quantity: number) => Promise<boolean | undefined>;
}) => {
  const { userData, user } = useSession();
  const colorBlindMode = userData?.colorBlindMode || false;
  const isGuest = !user;
  // '' while the box is cleared mid-edit.
  const [quantity, setQuantity] = useState<number | ''>(1);
  // The buy goes through a Cloud Function, which is not instant. Without this
  // the button looked inert the whole time and people clicked it again.
  const [buyState, setBuyState] = useState('idle'); // 'idle' | 'buying' | 'bought'
  const { cardClass, textClass, mutedClass, subtleClass } = themeClasses;

  const character = CHARACTER_MAP[ipo.ticker];
  const timeRemaining = ipo.ipoEndsAt - Date.now();
  const ipoTotalShares = ipo.totalShares || IPO_TOTAL_SHARES;
  const ipoMaxPerUser = ipo.maxPerUser || IPO_MAX_PER_USER;
  const sharesRemaining = ipo.sharesRemaining ?? ipoTotalShares;
  const userIPOPurchases = userData?.ipoPurchases?.[ipo.ticker] || 0;
  const affordableShares = ipo.basePrice > 0 ? Math.floor((userData?.cash || 0) / ipo.basePrice) : 0;
  const maxCanBuy = Math.max(0, Math.min(ipoMaxPerUser - userIPOPurchases, sharesRemaining, affordableShares));
  // quantity can be '' while the user is mid-edit — use a numeric fallback for math
  const qtyNum = quantity === '' ? 0 : quantity;
  const totalCost = qtyNum * ipo.basePrice;
  const canAfford = (userData?.cash || 0) >= totalCost;

  const buying = buyState === 'buying';

  const handleBuy = async () => {
    if (buying) return;
    setBuyState('buying');
    try {
      const bought = await onBuyIPO(ipo.ticker, qtyNum);
      setBuyState(bought ? 'bought' : 'idle');
      // Long enough to read, short enough to buy again before the IPO closes.
      if (bought) setTimeout(() => setBuyState('idle'), 2500);
    } catch {
      setBuyState('idle');
    }
  };

  const soldOut = sharesRemaining <= 0;
  const userMaxedOut = userIPOPurchases >= ipoMaxPerUser;

  return (
    <div
      className={`${cardClass} border-2 ${colorBlindMode ? 'border-teal-500' : 'border-green-500'} rounded-sm p-4 relative overflow-hidden`}
    >
      {/* Live indicator */}
      <div className="absolute top-2 right-2 flex items-center gap-1">
        <span className={`w-2 h-2 ${colorBlindMode ? 'bg-teal-500' : 'bg-green-500'} rounded-full animate-pulse`} />
        <span className={`text-xs font-bold ${colorBlindMode ? 'text-teal-500' : 'text-green-500'}`}>LIVE</span>
      </div>

      <div className="flex items-center gap-2 mb-2">
        <PixelIcon name="trade" className="w-5 h-5 block" />
        <span
          className={`text-xs font-bold uppercase ${colorBlindMode ? 'text-teal-500' : 'text-green-500'} tracking-wider`}
        >
          IPO Now Open
        </span>
      </div>

      <h3 className={`text-lg font-bold ${textClass}`}>
        ${ipo.ticker} - {character?.name}
      </h3>

      <div className={`mt-3 p-3 rounded-sm ${subtleClass}`}>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div>
            <p className={`text-xs ${mutedClass}`}>Price</p>
            <p className={`text-lg font-bold ${colorBlindMode ? 'text-teal-500' : 'text-green-500'}`}>
              {formatCurrency(ipo.basePrice)}
            </p>
          </div>
          <div>
            <p className={`text-xs ${mutedClass}`}>Left</p>
            <p
              className={`text-lg font-bold ${sharesRemaining <= 20 ? (colorBlindMode ? 'text-purple-500' : 'text-red-500') : 'text-orange-500'}`}
            >
              {formatShares(sharesRemaining)}/{formatShares(ipoTotalShares)}
            </p>
          </div>
          <div>
            <p className={`text-xs ${mutedClass}`}>Ends In</p>
            <p className="text-lg font-bold text-amber-500">{formatTimeRemaining(timeRemaining)}</p>
          </div>
        </div>

        {/* Progress bar */}
        <div className="mt-2">
          <div className="h-2 rounded-full light:bg-zinc-200 dark:bg-zinc-700">
            <div
              className={`h-full rounded-full bg-gradient-to-r ${colorBlindMode ? 'from-teal-500' : 'from-green-500'} to-orange-500 transition-all`}
              style={{ width: `${((ipoTotalShares - sharesRemaining) / ipoTotalShares) * 100}%` }}
            />
          </div>
        </div>
      </div>

      {isGuest ? (
        <p className={`text-center text-sm ${mutedClass} mt-3`}>Sign in to participate in IPO</p>
      ) : soldOut ? (
        <div className="mt-3 text-center">
          <p className={`${colorBlindMode ? 'text-purple-500' : 'text-red-500'} font-bold`}>
            <PixelIcon name="sold_out" className="w-4 h-4 mr-1 align-[-3px]" />
            SOLD OUT
          </p>
          <p className={`text-xs ${mutedClass}`}>Normal trading begins soon with 15% price increase</p>
        </div>
      ) : userMaxedOut ? (
        <div className="mt-3 text-center">
          <p className="text-amber-500 font-semibold">✓ You've reached max IPO allocation</p>
          <p className={`text-xs ${mutedClass}`}>You purchased {plural(userIPOPurchases, 'share')}</p>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <label className={`block text-sm font-semibold mb-1 ${textClass}`}>Shares</label>
          <div className="flex items-center gap-2">
            <button
              aria-label="One fewer share"
              onClick={() => setQuantity(Math.max(1, qtyNum - 1))}
              className="px-3 py-2 rounded-sm font-bold light:bg-slate-200 light:text-slate-900 dark:bg-zinc-800 dark:text-zinc-100"
            >
              -
            </button>
            <input
              aria-label="Shares to buy"
              type="number"
              min="1"
              max={maxCanBuy}
              value={quantity}
              onChange={(e) => {
                const val = e.target.value;
                if (val === '') {
                  setQuantity('');
                  return;
                }
                const num = parseInt(val);
                if (!isNaN(num)) setQuantity(Math.min(maxCanBuy, Math.max(0, num)));
              }}
              onBlur={() => {
                if (quantity === '' || quantity < 1) setQuantity(maxCanBuy >= 1 ? 1 : 0);
              }}
              className="flex-1 text-center py-2 rounded-sm border light:bg-white light:border-amber-200 light:text-slate-900 dark:bg-zinc-950 dark:border-zinc-700 dark:text-zinc-100"
            />
            <button
              aria-label="One more share"
              onClick={() => setQuantity(Math.min(maxCanBuy, qtyNum + 1))}
              className="px-3 py-2 rounded-sm font-bold light:bg-slate-200 light:text-slate-900 dark:bg-zinc-800 dark:text-zinc-100"
            >
              +
            </button>
            <button
              onClick={() => setQuantity(maxCanBuy)}
              className="px-3 py-2 text-sm font-semibold rounded-sm bg-teal-600 hover:bg-teal-700 text-white"
            >
              Max
            </button>
          </div>
          <p className={`text-xs ${mutedClass}`}>
            Max: {plural(maxCanBuy, 'share')} &nbsp;•&nbsp; Total:{' '}
            <span className={`font-semibold ${textClass}`}>{formatCurrency(totalCost)}</span>
          </p>

          <button
            onClick={handleBuy}
            disabled={buying || buyState === 'bought' || !canAfford || qtyNum < 1 || qtyNum > maxCanBuy}
            className={`w-full py-2 text-sm font-bold uppercase text-white rounded-sm transition-colors disabled:cursor-not-allowed ${
              buyState === 'bought'
                ? `${colorBlindMode ? 'bg-teal-700' : 'bg-emerald-700'} disabled:opacity-100`
                : `${colorBlindMode ? 'bg-teal-600 hover:bg-teal-700' : 'bg-green-600 hover:bg-green-700'} disabled:opacity-50`
            }`}
          >
            {buying ? (
              <span className="inline-flex items-center justify-center gap-2">
                <span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                Buying...
              </span>
            ) : buyState === 'bought' ? (
              '✓ Bought'
            ) : !canAfford ? (
              'Insufficient Funds'
            ) : (
              `Buy ${plural(qtyNum, 'Share')}`
            )}
          </button>
        </div>
      )}
    </div>
  );
};

export default IPOActiveCard;
