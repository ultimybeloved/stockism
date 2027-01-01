// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import GiveawayTierRow from './GiveawayTierRow';
import type { GiveawayTier } from '../../../../rules/giveaways';

afterEach(cleanup);

const draw = (tier: GiveawayTier) => {
  const onChange = vi.fn();
  render(
    <GiveawayTierRow
      i={0}
      tier={tier}
      count={1}
      field=""
      mutedClass=""
      onChange={onChange}
      onMove={vi.fn()}
      onRemove={vi.fn()}
    />,
  );
  return onChange;
};
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('GiveawayTierRow', () => {
  it('keeps the percent when the cash amount changes', () => {
    const onChange = draw({ winners: 1, prize: { kind: 'cash', amount: 50000, percent: 2 } });
    type('Amount', '60000');
    expect(onChange).toHaveBeenCalledWith({ winners: 1, prize: { kind: 'cash', amount: 60000, percent: 2 } });
  });

  it('sets a percent, and drops it when the box is cleared', () => {
    const onChange = draw({ winners: 1, prize: { kind: 'cash', amount: 50000, percent: 2 } });
    type('Percent of net worth', '0.5');
    expect(onChange).toHaveBeenLastCalledWith({ winners: 1, prize: { kind: 'cash', amount: 50000, percent: 0.5 } });
    type('Percent of net worth', '');
    expect(onChange).toHaveBeenLastCalledWith({ winners: 1, prize: { kind: 'cash', amount: 50000 } });
  });

  it('has no percent box for shop credit', () => {
    draw({ winners: 1, prize: { kind: 'credit', amount: 50000 } });
    expect(screen.queryByLabelText('Percent of net worth')).toBeNull();
  });

  it('sets how many pins, and keeps it when the collection changes', () => {
    const onChange = draw({ winners: 1, prize: { kind: 'pin', collection: 'new_year_2027', upTo: 5 } });
    type('Pin collection', 'shop_2026');
    expect(onChange).toHaveBeenLastCalledWith({ winners: 1, prize: { kind: 'pin', collection: 'shop_2026', upTo: 5 } });
    type('How many pins', '1');
    expect(onChange).toHaveBeenLastCalledWith({ winners: 1, prize: { kind: 'pin', collection: 'new_year_2027' } });
  });
});
