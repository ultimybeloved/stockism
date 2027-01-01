import { useEffect, useRef } from 'react';
import { CHARACTERS } from '../../../characters';
import { rankStockMatches, reviewEdits } from '../utils/priceTool';
import { t } from './shell/terminal';
import { useModalFocus } from '../../../shared/hooks/useModalFocus';
import type { AdminCommonProps } from './types';
import type { useAdminMarketTools } from '../hooks/useAdminMarketTools';
import type { PriceMap } from '../../../types';
import type { Character } from '../../../characters';

type Props = Pick<AdminCommonProps, 'loading'> &
  Pick<
    ReturnType<typeof useAdminMarketTools>,
    | 'setShowPriceModal'
    | 'priceModalSearch'
    | 'setPriceModalSearch'
    | 'selectedPriceCharacter'
    | 'setSelectedPriceCharacter'
    | 'priceAdjustPercent'
    | 'setPriceAdjustPercent'
    | 'handleModalPriceAdjustment'
    | 'reviewSoFar'
  > & { prices: PriceMap };

// The sizes chapter reviews actually use: about half of them are under 1.3%.
const QUICK = [-2, -1, -0.25, 0.25, 0.5, 1, 1.25, 2, 3, 5];
// Bigger than any review change so far (17.4%), so most likely a missed decimal point.
const ASK_ABOVE = 20;

const signed = (pct: number) => `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`;
const notable = (pct: unknown): pct is number => typeof pct === 'number' && Math.abs(pct) >= 0.01;
const signTone = (n: number) => (n > 0 ? t.green : t.red);

// The price tool, built to be driven from the keyboard on chapter day: type a
// stock, Enter, type the percent, Enter, and the search is ready for the next
// one. State and the write live in useAdminMarketTools.
//
// A picked stock also shows what the review has ALREADY done to it. Adjusting
// one stock drags every stock linked to it, so a stock may be several percent
// up on knock-on alone, and the number typed here lands on top of that.
const PriceAdjustModal = ({
  prices,
  loading,
  setShowPriceModal,
  priceModalSearch,
  setPriceModalSearch,
  selectedPriceCharacter: picked,
  setSelectedPriceCharacter,
  priceAdjustPercent,
  setPriceAdjustPercent,
  handleModalPriceAdjustment,
  reviewSoFar,
}: Props) => {
  const dialogRef = useModalFocus();
  const searchRef = useRef<HTMLInputElement>(null);
  const percentRef = useRef<HTMLInputElement>(null);

  // The cursor follows the work: the percent box once a stock is picked, back
  // to the search once the change is in.
  useEffect(() => {
    (picked ? percentRef : searchRef).current?.focus();
  }, [picked]);

  const matches = rankStockMatches(CHARACTERS, priceModalSearch);
  const edits = reviewEdits(reviewSoFar);
  const percent = parseFloat(priceAdjustPercent);

  const pick = (c: Character | null) => {
    setSelectedPriceCharacter(c);
    setPriceAdjustPercent('');
  };

  const apply = () => {
    if (!picked || loading || !percent) return;
    if (Math.abs(percent) > ASK_ABOVE && !window.confirm(`Move ${picked.name} by ${signed(percent)}?`)) return;
    void handleModalPriceAdjustment(picked, priceAdjustPercent);
  };

  const editor = (c: Character) => {
    const price = prices[c.ticker] || c.basePrice;
    const so = reviewSoFar[c.ticker];
    const next = Math.round(price * (1 + percent / 100) * 100) / 100;
    return (
      <div className="px-3 pb-3 space-y-2 bg-[var(--t-raise)] border-b border-[var(--t-line2)]">
        {so && notable(so.percentChange) && (
          <p className={`${t.num} text-xs ${t.amber} pt-1`}>
            This review so far: {signed(so.percentChange)} from ${so.oldPrice?.toFixed(2)}
            {notable(so.trailingChange) &&
              (notable(so.directChange)
                ? ` (${signed(so.directChange)} set directly, ${signed(so.trailingChange)} from linked stocks)`
                : ' (all from linked stocks, you have not set it directly)')}
          </p>
        )}
        <div className="flex gap-2 pt-1">
          <input
            ref={percentRef}
            aria-label="Price change percent"
            type="number"
            step="any"
            value={priceAdjustPercent}
            onChange={(e) => setPriceAdjustPercent(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.repeat) apply();
            }}
            placeholder="Percent, e.g. 1.25 or -2"
            className={`${t.input} flex-1`}
          />
          <button type="button" className={t.btnGo} onClick={apply} disabled={!percent || loading}>
            {loading ? 'Saving' : 'Apply'}
          </button>
          <button type="button" className={t.btn} onClick={() => pick(null)} disabled={loading}>
            Back
          </button>
        </div>
        <div className="flex flex-wrap gap-1">
          {QUICK.map((q) => (
            <button
              key={q}
              type="button"
              className={`${t.num} text-xs px-2 py-1 border border-[var(--t-line2)] hover:border-current ${signTone(q)}`}
              onClick={() => {
                setPriceAdjustPercent(String(q));
                percentRef.current?.focus();
              }}
            >
              {q > 0 ? '+' : ''}
              {q}%
            </button>
          ))}
        </div>
        {!!percent && (
          <p className={`${t.num} text-sm`}>
            Preview: ${price.toFixed(2)} → ${next.toFixed(2)}
            {so?.oldPrice ? (
              <span className={`ml-2 text-xs ${t.muted}`}>
                review total {signed(((next - so.oldPrice) / so.oldPrice) * 100)}
              </span>
            ) : null}
          </p>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 bg-black/70 flex items-start justify-center pt-[8vh] p-4 z-[60]"
      onClick={() => setShowPriceModal(false)}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-label="Adjust prices"
        className={`${t.panel} w-full max-w-2xl max-h-[84vh] flex flex-col shadow-xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--t-line)]">
          <h2 className={t.head}>Adjust Character Prices</h2>
          <button aria-label="Close price tool" className={t.btn} onClick={() => setShowPriceModal(false)}>
            Close
          </button>
        </div>

        <div className="p-3 space-y-2 border-b border-[var(--t-line)]">
          <input
            ref={searchRef}
            aria-label="Search characters"
            type="text"
            placeholder="Search by name or ticker, Enter picks the top one"
            value={priceModalSearch}
            onChange={(e) => {
              setPriceModalSearch(e.target.value);
              if (picked) pick(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && priceModalSearch.trim() && matches[0]) {
                e.preventDefault();
                pick(matches[0]);
              }
            }}
            className={`${t.input} w-full`}
          />
          {edits.length > 0 && (
            <div>
              <div className={`${t.label} mb-1`}>Set by you this review ({edits.length})</div>
              <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                {edits.map((e) => (
                  <button
                    key={e.ticker}
                    type="button"
                    className={`${t.num} text-[11px] px-1.5 py-0.5 border border-[var(--t-line)] hover:border-[var(--t-line2)]`}
                    onClick={() => {
                      const c = CHARACTERS.find((x) => x.ticker === e.ticker);
                      if (!c) return;
                      setPriceModalSearch(c.ticker);
                      pick(c);
                    }}
                  >
                    {e.ticker} <span className={signTone(e.percent)}>{signed(e.percent)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <ul className="flex-1 overflow-y-auto">
          {matches.length === 0 && <li className={`p-6 text-center text-sm ${t.muted}`}>No stock matches that.</li>}
          {matches.map((c) => {
            const isPicked = picked?.ticker === c.ticker;
            return (
              <li key={c.ticker}>
                <button
                  type="button"
                  aria-expanded={isPicked}
                  onClick={() => pick(isPicked ? null : c)}
                  className={`w-full flex items-center justify-between px-3 py-1.5 text-left text-sm ${
                    isPicked ? 'bg-[var(--t-raise)]' : t.row
                  }`}
                >
                  <span>
                    {c.name} <span className={`${t.num} text-xs ${t.muted}`}>${c.ticker}</span>
                  </span>
                  <span className={t.num}>${(prices[c.ticker] || c.basePrice).toFixed(2)}</span>
                </button>
                {isPicked && editor(c)}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
};

export default PriceAdjustModal;
