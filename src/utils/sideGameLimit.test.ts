import { describe, it, expect } from 'vitest';
import { sideGameLimitBasis } from './sideGameLimit';

describe('sideGameLimitBasis', () => {
  it('mentions the margin loan only when there is one', () => {
    expect(sideGameLimitBasis(300)).toMatch(/minus your margin loan/);
    expect(sideGameLimitBasis(0)).not.toMatch(/margin/);
    expect(sideGameLimitBasis(undefined)).not.toMatch(/margin/);
  });
});
