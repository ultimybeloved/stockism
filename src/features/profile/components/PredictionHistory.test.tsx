// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

vi.mock('../../../context/AppContext', () => ({ useMarket: () => ({ predictions: [] }) }));

import PredictionHistory, { type BetHistoryEntry } from './PredictionHistory';

const bet = (over: Partial<BetHistoryEntry>): BetHistoryEntry =>
  ({ predictionId: 'w1', option: 'Goo', amount: 200, question: 'Who shows up?', ...over }) as BetHistoryEntry;
const question = (over: object) =>
  ({ id: 'w1', question: 'Who shows up?', options: ['Gun', 'Goo'], pools: { Gun: 500, Goo: 700 }, ...over }) as never;

describe('PredictionHistory', () => {
  afterEach(cleanup);

  it('shows a canceled question as refunded, not as a win or an active bet', () => {
    render(
      <PredictionHistory
        userData={null}
        userBetHistory={[
          bet({
            paid: true,
            payout: 200,
            refunded: true,
            prediction: question({ resolved: false, cancelled: true }),
          }),
        ]}
      />,
    );
    expect(screen.getByText('Refunded')).toBeTruthy();
    expect(screen.queryByText('Active Bets')).toBeNull();
    expect(screen.queryByText(/Won/)).toBeNull();
    expect(screen.queryByText(/Paid out/)).toBeNull();
  });

  it('still shows it as refunded once the question has left the list', () => {
    render(<PredictionHistory userData={null} userBetHistory={[bet({ paid: true, payout: 200, refunded: true })]} />);
    expect(screen.getByText('Refunded')).toBeTruthy();
  });

  it('keeps an open bet under Active Bets and a paid winner under Won', () => {
    render(
      <PredictionHistory
        userData={null}
        userBetHistory={[
          bet({ prediction: question({ resolved: false }) }),
          bet({
            predictionId: 'w2',
            paid: true,
            payout: 600,
            prediction: question({ id: 'w2', resolved: true, outcome: 'Gun', outcomes: ['Gun', 'Goo'] }),
          }),
        ]}
      />,
    );
    expect(screen.getByText('Active Bets')).toBeTruthy();
    expect(screen.getByText(/Won/)).toBeTruthy();
    expect(screen.queryByText('Refunded')).toBeNull();
  });
});
