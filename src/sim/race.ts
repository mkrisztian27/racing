/** Race bookkeeping: lap progress, laps, live ranking, finishing and results (design §6.4, §8.5). */
import { wrapDelta } from '@/core/math';
import type { KartState, NetEvent, RaceResult } from '@/core/sim';
import { DT } from './tuning';
import type { World } from './world';

interface RaceScratch {
  mainS?: number;
}

function finish(world: World, k: KartState, time: number): void {
  k.finished = true;
  k.finishTime = time;
  if (k.setup.human && world.firstHumanFinish < 0) world.firstHumanFinish = time;
}

function rankKarts(world: World): void {
  const order = world.karts.slice().sort((a, b) => {
    if (a.finished !== b.finished) return a.finished ? -1 : 1;
    if (a.finished) return a.finishTime - b.finishTime || a.id - b.id;
    return b.progress - a.progress || a.id - b.id;
  });
  order.forEach((k, i) => {
    const rank = i + 1;
    if (k.rank !== rank) {
      if (world.phase === 'racing') world.emit({ type: 'rankChange', kart: k.id, from: k.rank, to: rank });
      k.rank = rank;
    }
  });
}

export function stepRace(world: World, _dt: number): void {
  const L = world.track.length;
  const laps = world.setup.laps;
  for (const k of world.karts) {
    if (!world.owns(k)) continue; // remote karts report their own progress, laps and finish
    const memo = world.scratch[k.id] as RaceScratch;
    const ms = world.track.mainS(k.at.ribbon, k.at.s);
    if (memo.mainS !== undefined) {
      const delta = wrapDelta(ms - memo.mainS, L);
      if (Math.abs(delta) < L / 4) k.progress += delta;
    }
    memo.mainS = ms;
    if (k.progress > k.maxProgress) k.maxProgress = k.progress;

    if (world.phase !== 'racing' || k.finished) continue;
    while (!k.finished && k.progress >= k.lap * L) {
      const over = k.progress - k.lap * L;
      const now = world.time + DT - over / Math.max(1, Math.abs(k.speed));
      const lapTime = now - k.lapStartTime;
      const best = k.bestLapTime === 0 || lapTime < k.bestLapTime;
      if (best) k.bestLapTime = lapTime;
      k.lastLapTime = lapTime;
      k.lapStartTime = now;
      world.emit({ type: 'lap', kart: k.id, lap: k.lap, lapTime, best });
      world.emitNet({ e: 'lap', kart: k.id, lap: k.lap, lapTime });
      k.lap++;
      if (k.lap > laps) {
        finish(world, k, now);
        world.emitNet({ e: 'finish', kart: k.id, time: now });
      } else if (k.lap === laps) {
        world.emit({ type: 'finalLap', kart: k.id });
      }
    }
  }
  rankKarts(world);
  for (const k of world.karts) {
    const memo = world.scratch[k.id] as RaceScratch & { announced?: boolean };
    if (k.finished && !memo.announced) {
      memo.announced = true;
      world.emit({ type: 'finish', kart: k.id, time: k.finishTime, rank: k.rank });
    }
  }
}

/** Laps and finishes reported by the device that owns a remote kart. */
export function applyRaceEvent(world: World, ev: NetEvent): boolean {
  if (ev.e === 'lap') {
    const k = world.karts[ev.kart];
    if (k && !world.owns(k)) {
      const best = k.bestLapTime === 0 || ev.lapTime < k.bestLapTime;
      if (best) k.bestLapTime = ev.lapTime;
      k.lastLapTime = ev.lapTime;
      k.lap = Math.max(k.lap, ev.lap + 1);
      world.emit({ type: 'lap', kart: k.id, lap: ev.lap, lapTime: ev.lapTime, best });
      if (k.lap === world.setup.laps) world.emit({ type: 'finalLap', kart: k.id });
    }
    return true;
  }
  if (ev.e === 'finish') {
    const k = world.karts[ev.kart];
    if (k && !world.owns(k) && !k.finished) {
      k.lap = world.setup.laps + 1;
      finish(world, k, ev.time);
    }
    return true;
  }
  return false;
}

/** Finishing order: finishers by time, then everyone else by distance covered. */
export function computeResults(world: World): RaceResult[] {
  rankKarts(world);
  return world.karts
    .slice()
    .sort((a, b) => a.rank - b.rank)
    .map((k) => ({
      kart: k.id,
      entrant: k.setup.entrant,
      name: k.setup.name,
      pilot: k.setup.pilot,
      seat: k.setup.seat,
      human: k.setup.human,
      rank: k.rank,
      time: k.finished ? k.finishTime : -1,
      bestLap: k.bestLapTime,
      finished: k.finished,
    }));
}

/** The race is being ended now: freeze the order as it stands. */
export function finishEveryone(world: World): void {
  rankKarts(world);
}
