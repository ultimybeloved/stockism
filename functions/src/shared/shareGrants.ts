// Free shares handed to a player outside a trade: the daily drop, holiday
// doors, the Pirate Token. One place so every grant keeps the same books:
// holdings, a $0-cost weighted average basis, a free lot in the dividend /
// exit-loyalty ledger (so the 10-day clock starts at the grant, not at the
// next dividend run), and the market value booked as granted so percent
// boards net it out. No price impact here: callers that move prices do it
// themselves, after the grant commits.
import { CHARACTER_MAP } from './characters';
import { cohortAddUpdate } from './cohorts';
import { grantedValueUpdate } from './equity';
import type { UserData } from './types';

export interface ShareGrant {
  ticker: string;
  shares: number;
  /** Price used to value the grant (for grantedValue and the ledger). */
  price: number | undefined;
}

/**
 * The user-doc update that adds `grants` to `user`. Grants on the same ticker
 * stack. Spread the result's `updates` into the caller's transaction update.
 */
export function shareGrantUpdates(user: UserData, grants: ShareGrant[], at: number = Date.now()) {
  const updates: Record<string, unknown> = {};
  const holdings: Record<string, number> = { ...(user.holdings || {}) };
  const costBasis: Record<string, number> = { ...(user.costBasis || {}) };
  const workingCohorts = { ...(user.holdingCohorts || {}) };
  let grantedMarketValue = 0;

  for (const g of grants) {
    if (!(g.shares > 0)) continue;
    const existingShares = holdings[g.ticker] || 0;
    const existingCost = costBasis[g.ticker] || 0;
    const newShares = existingShares + g.shares;
    // Weighted average cost basis: free shares have $0 cost.
    const newCostBasis = existingShares > 0 ? (existingCost * existingShares) / newShares : 0;
    holdings[g.ticker] = newShares;
    costBasis[g.ticker] = newCostBasis;
    updates[`holdings.${g.ticker}`] = newShares;
    updates[`costBasis.${g.ticker}`] = newCostBasis;
    grantedMarketValue += (g.price || 0) * g.shares;

    const lot = cohortAddUpdate(
      { holdingCohorts: workingCohorts } as UserData,
      g.ticker,
      g.shares,
      at,
      !!CHARACTER_MAP[g.ticker]?.isETF,
      true,
    );
    Object.assign(updates, lot);
    workingCohorts[g.ticker] = lot[`holdingCohorts.${g.ticker}`] as never;
  }

  Object.assign(updates, grantedValueUpdate(grantedMarketValue));
  return { updates, grantedMarketValue };
}
