// The holdings list's select mode: tick stocks, then sell them all at once.
// Knows which holdings can be sold right now (locked shares stay behind, a
// paused stock can't be picked) and the quick picks: all, a rarity, a crew.
import { useMemo, useState } from 'react';
import { useSession, useMarket } from '../../../context/AppContext';
import { lockedSharesOf, sellableShares } from '../../../utils/tradeLimits';
import { CREWS } from '../../../crews';
import type { PortfolioItem } from '../utils/buildPositionItems';

const TIER_ORDER = ['legendary', 'epic', 'rare', 'uncommon', 'common', 'etf'];

export interface SellRow {
  item: PortfolioItem;
  locked: number;
  sellable: number;
  paused: boolean;
  value: number;
}

export function useSellSelection(items: PortfolioItem[]) {
  const { userData } = useSession();
  const { marketData } = useMarket();
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const rows = useMemo(() => {
    const now = Date.now();
    return new Map<string, SellRow>(
      items.map((item) => {
        const locked = lockedSharesOf(userData, item.ticker, now);
        const sellable = sellableShares(userData, item.ticker, item.shares, now);
        const paused = now < (marketData?.haltedTickers?.[item.ticker]?.resumeAt ?? 0);
        return [item.ticker, { item, locked, sellable, paused, value: sellable * item.currentPrice }];
      }),
    );
  }, [items, userData, marketData]);

  const canPick = (ticker: string) => {
    const r = rows.get(ticker);
    return !!r && r.sellable > 0 && !r.paused;
  };
  const pickable = [...rows.values()].filter((r) => canPick(r.item.ticker));

  // A holding that sold, or stopped being sellable, drops out of the selection.
  const chosen = pickable.filter((r) => picked.has(r.item.ticker));
  const chosenValue = chosen.reduce((s, r) => s + r.value, 0);

  const tiers = TIER_ORDER.filter((t) => pickable.some((r) => r.item.tier === t));
  const crews = Object.values(CREWS).filter((c) => pickable.some((r) => c.members.includes(r.item.ticker)));

  const pickWhere = (match: (r: SellRow) => boolean) =>
    setPicked(new Set(pickable.filter(match).map((r) => r.item.ticker)));
  const toggle = (ticker: string) => {
    if (!canPick(ticker)) return;
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(ticker)) next.delete(ticker);
      else next.add(ticker);
      return next;
    });
  };

  return {
    selecting,
    start: () => setSelecting(true),
    cancel: () => {
      setSelecting(false);
      setPicked(new Set());
    },
    rows,
    canPick,
    isPicked: (ticker: string) => picked.has(ticker) && canPick(ticker),
    toggle,
    chosen,
    chosenValue,
    allPicked: pickable.length > 0 && chosen.length === pickable.length,
    tiers,
    crews,
    pickAll: () => pickWhere(() => true),
    pickTier: (tier: string) => pickWhere((r) => r.item.tier === tier),
    pickCrew: (members: readonly string[]) => pickWhere((r) => members.includes(r.item.ticker)),
    clear: () => setPicked(new Set()),
  };
}

export type SellSelection = ReturnType<typeof useSellSelection>;

/** What a holdings row needs to show its tickbox in select mode. */
export type RowSelection = Pick<SellSelection, 'isPicked' | 'canPick' | 'toggle'>;
