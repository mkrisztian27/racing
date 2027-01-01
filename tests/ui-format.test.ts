import { describe, expect, it } from 'vitest';
import type { Entrant } from '@/core/net';
import type { RaceResult } from '@/core/sim';
import {
  draftPhase,
  fastestLapEntrant,
  formatGap,
  formatTime,
  ordinal,
  pointsForRank,
  secondsLeft,
  sortStandings,
} from '@/ui/components/format';

function entrant(id: string, points: number, bestRank: number, seat = 0): Entrant {
  return { id, seat, name: id, pilot: 'pix', human: true, points, bestRank, upgrades: [] };
}

function result(entrant: string, rank: number, bestLap: number): RaceResult {
  return {
    kart: rank - 1,
    entrant,
    name: entrant,
    pilot: 'pix',
    seat: rank - 1,
    human: true,
    rank,
    time: 60 + rank,
    bestLap,
    finished: true,
  };
}

describe('formatTime', () => {
  it('shows minutes, seconds and thousandths', () => {
    expect(formatTime(83.456)).toBe('1:23.456');
    expect(formatTime(9.5)).toBe('0:09.500');
    expect(formatTime(0)).toBe('0:00.000');
    expect(formatTime(600)).toBe('10:00.000');
  });
  it('rounds to the nearest thousandth without spilling into 60 seconds', () => {
    expect(formatTime(59.9996)).toBe('1:00.000');
    expect(formatTime(1.0004)).toBe('0:01.000');
  });
  it('shows a dash for a missing time', () => {
    expect(formatTime(-1)).toBe('–');
    expect(formatTime(Number.NaN)).toBe('–');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('–');
  });
});

describe('formatGap', () => {
  it('shows the gap to the winner', () => {
    expect(formatGap(61.5, 60)).toBe('+1.500');
    expect(formatGap(135.25, 60)).toBe('+1:15.250');
  });
  it('is empty for the winner and for missing times', () => {
    expect(formatGap(60, 60)).toBe('');
    expect(formatGap(-1, 60)).toBe('');
    expect(formatGap(61, -1)).toBe('');
  });
});

describe('ordinal', () => {
  it('handles the usual suffixes', () => {
    expect([1, 2, 3, 4, 8].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '8th']);
  });
  it('handles the teens and beyond', () => {
    expect([11, 12, 13, 21, 22, 23, 101, 111, 112].map(ordinal)).toEqual([
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '23rd',
      '101st',
      '111th',
      '112th',
    ]);
  });
});

describe('pointsForRank', () => {
  it('follows the cup table and gives nothing outside it', () => {
    expect(pointsForRank(1)).toBe(15);
    expect(pointsForRank(8)).toBe(1);
    expect(pointsForRank(9)).toBe(0);
    expect(pointsForRank(0)).toBe(0);
  });
});

describe('secondsLeft', () => {
  it('counts whole seconds up and never goes below zero', () => {
    expect(secondsLeft(8000, 0)).toBe(8);
    expect(secondsLeft(8000, 7001)).toBe(1);
    expect(secondsLeft(8000, 7999)).toBe(1);
    expect(secondsLeft(8000, 8000)).toBe(0);
    expect(secondsLeft(8000, 9000)).toBe(0);
  });
  it('caps a deadline that is implausibly far away', () => {
    expect(secondsLeft(100000, 0, 8)).toBe(8);
  });
});

describe('sortStandings', () => {
  it('orders by points, then best finish, then seat, without touching the input', () => {
    const input = [
      entrant('a', 10, 2, 3),
      entrant('b', 27, 1, 1),
      entrant('c', 10, 1, 2),
      entrant('d', 10, 1, 0),
      entrant('e', 0, 0, 4),
    ];
    const copy = [...input];
    expect(sortStandings(input).map((e) => e.id)).toEqual(['b', 'd', 'c', 'a', 'e']);
    expect(input).toEqual(copy);
  });
  it('puts someone with no finish yet behind an equal score with one', () => {
    expect(sortStandings([entrant('a', 0, 0, 0), entrant('b', 0, 8, 1)]).map((e) => e.id)).toEqual([
      'b',
      'a',
    ]);
  });
});

describe('fastestLapEntrant', () => {
  it('finds the quickest real lap', () => {
    expect(fastestLapEntrant([result('a', 1, 31.2), result('b', 2, 30.9), result('c', 3, -1)])).toBe('b');
  });
  it('is null when nobody set a lap', () => {
    expect(fastestLapEntrant([result('a', 1, -1), result('b', 2, 0)])).toBeNull();
    expect(fastestLapEntrant([])).toBeNull();
  });
});

describe('draftPhase', () => {
  const draft = { cards: [], order: ['x', 'me', 'y'], turn: 0, deadline: 0 };
  it('tells whose turn it is', () => {
    expect(draftPhase({ ...draft, turn: 0 }, 'me')).toEqual({
      kind: 'waiting',
      picker: 'x',
      picksBeforeMe: 1,
    });
    expect(draftPhase({ ...draft, turn: 1 }, 'me')).toEqual({ kind: 'mine', picker: 'me', picksBeforeMe: 0 });
    expect(draftPhase({ ...draft, turn: 2 }, 'me')).toEqual({
      kind: 'waiting',
      picker: 'y',
      picksBeforeMe: -1,
    });
  });
  it('is done once everyone has picked', () => {
    expect(draftPhase({ ...draft, turn: 3 }, 'me')).toEqual({
      kind: 'done',
      picker: null,
      picksBeforeMe: -1,
    });
  });
});
