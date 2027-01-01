/** Estimated finishing times for karts still racing when the race ended (design §6.4). */
import { describe, expect, it } from 'vitest';
import type { LobbyState } from '@/core/net';
import type { IWorld, RaceResult } from '@/core/sim';
import { estimateFinishes } from '@/game/results';

function world(time: number, progress: number[], laps = 3, length = 1000): IWorld {
  return {
    time,
    setup: { laps },
    track: { length },
    karts: progress.map((p, id) => ({ id, progress: p })),
  } as unknown as IWorld;
}

function result(kart: number, rank: number, time: number, human = false): RaceResult {
  return {
    kart,
    entrant: human ? `p${kart}` : `cpu:${kart}`,
    name: `K${kart}`,
    pilot: 'nova' as RaceResult['pilot'],
    seat: kart,
    human,
    rank,
    time,
    bestLap: 30,
    finished: time >= 0,
  };
}

const room = (connected: string[]): LobbyState =>
  ({ players: connected.map((id) => ({ id, connected: true })) }) as unknown as LobbyState;

describe('estimated finishing times', () => {
  it('extends each kart still racing at its own pace, and keeps the order on track', () => {
    // 100 s in: the winner is home, the others have 2700 m, 2400 m and 1500 m of 3000 m behind them.
    const w = world(100, [3000, 2700, 2400, 1500]);
    const results = [result(0, 1, 100, true), result(1, 2, -1), result(2, 3, -1), result(3, 4, -1)];
    const est = estimateFinishes(w, results, room(['p0']));
    expect(est[0]).toBeUndefined();
    expect(est[1]).toBeCloseTo(100 + 300 / 27, 3);
    expect(est[2]).toBeCloseTo(100 + 600 / 24, 3);
    expect(est[3]).toBeCloseTo(100 + 1500 / 15, 3);
  });

  it('never names a time before the last real finish, nor out of finishing order', () => {
    // The flag fell at 90 s for the world but the last finisher was timed at 95 s; kart 2 is ranked
    // behind kart 1 although its pace would put it ahead.
    const w = world(90, [3000, 2990, 2999]);
    const est = estimateFinishes(w, [result(0, 1, 95, true), result(1, 2, -1), result(2, 3, -1)], null);
    expect(est[1]).toBeGreaterThan(95);
    expect(est[2]).toBeGreaterThan(est[1]!);
  });

  it('leaves "did not finish" to a player who dropped out; a kart that never got going is still racing, without a time', () => {
    const w = world(100, [3000, 2500, 40, 2000]);
    const results = [result(0, 1, 100, true), result(1, 2, -1, true), result(3, 3, -1, true), result(2, 4, -1)];
    const est = estimateFinishes(w, results, room(['p0', 'p3']));
    expect(est[1]).toBeUndefined(); // p1 left the room
    expect(est[2]).toBe(0); // 0.4 m/s: still racing, but there is no honest time to name
    expect(est[3]).toBeGreaterThan(100); // p3 is still there, just slower
  });
});
