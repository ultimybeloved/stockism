/**
 * What the shared bets-and-ladder limit is made of, in words. A margin loan comes
 * off it (rules/equity sideGameLimit), so a player with one has to be told, or
 * the number looks wrong next to the stocks they own.
 */
export const sideGameLimitBasis = (marginUsed: number | null | undefined) =>
  (marginUsed || 0) > 0
    ? 'what your stocks would sell for now, minus your margin loan'
    : 'what your stocks would sell for now';
