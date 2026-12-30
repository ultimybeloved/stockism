// @vitest-environment jsdom
// The holdings list's select mode: Select shows a tickbox per row, the bar
// counts what's ticked, and Sell sends the ticked stocks to sellPositions in
// one batch and lists each result.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import * as matchers from '@testing-library/jest-dom/matchers';

expect.extend(matchers);

const h = vi.hoisted(() => ({ ctx: {} as Record<string, unknown>, sell: vi.fn(), phone: false }));

vi.mock('../../../firebase', () => ({ db: {} }));
vi.mock('../../../api/callables', () => ({ sellPositionsFunction: h.sell }));
vi.mock('../../../utils/sounds', () => ({ playSound: vi.fn() }));
vi.mock('../../../shared/hooks/useMediaQuery', async (orig) => ({
  ...(await orig<typeof import('../../../shared/hooks/useMediaQuery')>()),
  usePhone: () => h.phone,
}));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  limitToLast: vi.fn(),
  doc: vi.fn(),
  serverTimestamp: vi.fn(),
  updateDoc: vi.fn(),
  getDocs: vi.fn(async () => ({ docs: [], empty: true })),
  onSnapshot: vi.fn((_q, next) => {
    next({ docs: [] });
    return () => {};
  }),
}));
vi.mock('../../../shared/hooks/usePreMarket', async (orig) => ({
  ...(await orig<typeof import('../../../shared/hooks/usePreMarket')>()),
  usePreMarket: () => false,
}));
// Open market whatever day the suite runs (Thursday's halt would close it).
vi.mock('../../../utils/marketHours', async (orig) => ({
  ...(await orig<typeof import('../../../utils/marketHours')>()),
  getMarketClosedState: () => ({ closed: false }),
  isWeeklyHalt: () => false,
}));
vi.mock('../../../context/AppContext', () => ({
  useTheme: () => h.ctx,
  useSession: () => h.ctx,
  useMarket: () => h.ctx,
}));

import { MemoryRouter } from 'react-router-dom';
import PortfolioView from './PortfolioView';
import { CHARACTERS } from '../../../characters';
import { getChangeColors } from '../../../utils/theme';

const ctx = () => ({
  darkMode: false,
  user: { uid: 'test-uid' },
  userData: {
    colorBlindMode: false,
    // GAP's shares are all locked, so it can't be ticked.
    ipoLockup: { GAP: { shares: 2, until: Date.now() + 3600000 } },
  },
  prices: { JAKE: 50, GOO: 20, GAP: 80 },
  priceHistory: {},
  marketData: {},
  holdings: { JAKE: 10, GOO: 1, GAP: 2 },
  shorts: {},
  costBasis: { JAKE: 40, GOO: 20, GAP: 80 },
  activeIPOs: [],
  showNotification: vi.fn(),
  getColorBlindColors: (up: boolean) => getChangeColors(up, false),
});

const view = () =>
  render(
    <MemoryRouter>
      <PortfolioView currentValue={1000} onTrade={() => {}} />
    </MemoryRouter>,
  );

afterEach(() => {
  cleanup();
  h.sell.mockReset();
  h.phone = false;
});

describe('select mode', () => {
  it('shows tickboxes only after Select, and Cancel hides them', async () => {
    h.ctx = ctx();
    view();
    expect(screen.queryByRole('checkbox', { name: 'Select $JAKE' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Select' }));
    expect(screen.getByRole('checkbox', { name: 'Select $JAKE' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Select $GAP' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('checkbox', { name: 'Select $JAKE' })).not.toBeInTheDocument();
  });

  it('ticks a row by clicking it, and Select all skips locked stocks', async () => {
    h.ctx = ctx();
    view();
    fireEvent.click(await screen.findByRole('button', { name: 'Select' }));
    const bar = screen.getByRole('toolbar', { name: 'Selected stocks' });
    fireEvent.click(
      screen
        .getAllByText('$GOO')
        .map((el) => el.closest('tr'))
        .find(Boolean)!,
    );
    expect(within(bar).getByText('1 selected')).toBeInTheDocument();
    fireEvent.click(within(bar).getByRole('checkbox', { name: 'Select all' }));
    expect(within(bar).getByText('2 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Select $GAP' })).not.toBeChecked();

    fireEvent.click(within(bar).getByRole('button', { name: 'Quick picks' }));
    const menu = screen.getByRole('menu', { name: 'Quick picks' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: /None/ }));
    expect(within(bar).getByText('Tick the stocks to sell')).toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('sells the ticked stocks in one batch and lists each result', async () => {
    h.ctx = ctx();
    h.sell.mockResolvedValue({
      data: {
        results: [
          { ticker: 'JAKE', ok: true, shares: 10, proceeds: 495 },
          { ticker: 'GOO', ok: false, error: 'GOO trading is halted' },
        ],
      },
    });
    view();
    fireEvent.click(await screen.findByRole('button', { name: 'Select' }));
    const bar = screen.getByRole('toolbar', { name: 'Selected stocks' });
    fireEvent.click(within(bar).getByRole('checkbox', { name: 'Select all' }));
    fireEvent.click(within(bar).getByRole('button', { name: 'Sell 2' }));

    const sheet = screen.getByRole('dialog', { name: 'Sell selected stocks' });
    expect(h.sell).not.toHaveBeenCalled(); // nothing sells before the confirm
    fireEvent.click(within(sheet).getByRole('button', { name: 'Sell 2 stocks' }));

    await waitFor(() => expect(within(sheet).getByText(/Sold 1 of 2 for/)).toBeInTheDocument());
    expect(h.sell).toHaveBeenCalledTimes(1);
    expect(h.sell.mock.calls[0]![0]).toEqual({ tickers: expect.arrayContaining(['JAKE', 'GOO']) });
    expect(within(sheet).getByText('GOO trading is halted')).toBeInTheDocument();

    fireEvent.click(within(sheet).getByRole('button', { name: /Done \(1 not sold\)/ }));
    expect(screen.queryByRole('toolbar', { name: 'Selected stocks' })).not.toBeInTheDocument();
  });

  it('sends a big selection in small batches, so one call never runs for minutes', async () => {
    const tickers = CHARACTERS.slice(0, 20).map((c) => c.ticker);
    const each = (v: number) => Object.fromEntries(tickers.map((t) => [t, v]));
    h.ctx = { ...ctx(), userData: {}, prices: each(10), holdings: each(1), costBasis: each(10) };
    h.sell.mockImplementation(async ({ tickers: sent }: { tickers: string[] }) => ({
      data: { results: sent.map((ticker) => ({ ticker, ok: true, shares: 1, proceeds: 10 })) },
    }));
    view();
    fireEvent.click(await screen.findByRole('button', { name: 'Select' }));
    const bar = screen.getByRole('toolbar', { name: 'Selected stocks' });
    fireEvent.click(within(bar).getByRole('checkbox', { name: 'Select all' }));
    fireEvent.click(within(bar).getByRole('button', { name: 'Sell 20' }));
    const sheet = screen.getByRole('dialog', { name: 'Sell selected stocks' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Sell 20 stocks' }));
    await waitFor(() => expect(within(sheet).getByText(/Sold 20 of 20 for/)).toBeInTheDocument(), { timeout: 8000 });
    expect(h.sell.mock.calls.map((c) => c[0].tickers.length)).toEqual([15, 5]);
  }, 15_000);

  it('on a phone, a tap ticks the row instead of opening it', async () => {
    h.ctx = ctx();
    h.phone = true;
    view();
    fireEvent.click(await screen.findByRole('button', { name: 'Select' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select $JAKE' }));
    const bar = screen.getByRole('toolbar', { name: 'Selected stocks' });
    expect(within(bar).getByText('1 selected')).toBeInTheDocument();
    expect(screen.queryByText('Sell all')).not.toBeInTheDocument(); // no detail sheet opened
  });
});
