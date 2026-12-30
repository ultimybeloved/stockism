import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../firebase', () => ({ db: {} }));
vi.mock('../../../api/callables', () => ({ getLeaderboardFunction: vi.fn() }));

import { withoutLeaver, type RankedLeader } from './boardCache';

const row = (id: string, rank: number): RankedLeader => ({ id, userId: id, rank, crewRank: rank });
const board = [row('a', 1), row('me', 2), row('b', 3)];

describe('withoutLeaver', () => {
  it('takes a player off the board of the crew they left and closes the gap', () => {
    const left = withoutLeaver(board, 'ALLIED', 'me', 'HOSTEL');
    expect(left.map((l) => [l.id, l.rank, l.crewRank])).toEqual([
      ['a', 1, 1],
      ['b', 2, 2],
    ]);
    expect(withoutLeaver(board, 'ALLIED', 'me', null)).toHaveLength(2);
  });

  it('leaves every other board alone', () => {
    expect(withoutLeaver(board, 'ALLIED', 'me', 'ALLIED')).toBe(board);
    expect(withoutLeaver(board, null, 'me', 'HOSTEL')).toBe(board);
    expect(withoutLeaver(board, 'ALLIED', 'someone else', 'HOSTEL')).toBe(board);
    expect(withoutLeaver(board, 'ALLIED', null, undefined)).toBe(board);
  });

  it('waits for the account to load before deciding', () => {
    expect(withoutLeaver(board, 'ALLIED', 'me', undefined)).toBe(board);
  });
});
