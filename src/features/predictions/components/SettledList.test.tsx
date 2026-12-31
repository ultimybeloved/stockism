// @vitest-environment jsdom
// Settled questions show each answer's final share, so players can see how
// close the crowd was.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { EventMarketDoc } from '../../../types';

vi.mock('../../../context/AppContext', () => ({ useSession: () => ({ userData: {} }) }));

import SettledList from './SettledList';

const show = (item: Partial<EventMarketDoc>) =>
  render(<SettledList items={[{ id: 'p', question: 'Q?', options: [], resolved: true, ...item }]} onHide={() => {}} />);

afterEach(cleanup);

describe('SettledList', () => {
  it('shows the final pool share of every answer', () => {
    show({ options: ['A', 'B', 'C'], pools: { A: 620, B: 280, C: 100 }, outcome: 'B' });
    for (const pct of ['62%', '28%', '10%']) expect(screen.getByText(pct)).toBeTruthy();
  });

  it('shows the closing odds of a futures market', () => {
    show({ type: 'event', outcomes: ['Yes', 'No'], q: [0, 0], b: 100, outcome: 'Yes' });
    expect(screen.getAllByText('50%')).toHaveLength(2);
  });

  it('shows no percentages when nobody bet', () => {
    const { container } = show({ options: ['A', 'B'], pools: {}, outcome: 'A' });
    expect(container.textContent).not.toContain('%');
  });
});
