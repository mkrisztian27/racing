/** Race bookkeeping: lap progress, laps, live ranking, finishing and results (design §6.4, §8.5). */
import { wrapDelta } from '@/core/math';
import type { KartState, NetEvent, RaceResult } from '@/core/sim';
import { EDGE_WALL, makeFrame, SURF_GAP, SURF_LAUNCH } from '@/core/track';
import { DT, KART, RACE } from './tuning';
import type { World } from './world';

interface RaceScratch {
  mainS?: number;
  /** Seconds spent pointing the wrong way. */
  wrongT?: number;
  /** Seconds until the next look for a safe place. */
  safeT?: number;
}

const frame = makeFrame();

/** Shows the wrong-way warning once a kart has been driving against the track for a while. */
function watchWrongWay(world: World, k: KartState, memo: RaceScratch, dt: number): void {
  const f = world.track.frameAt(k.at.ribbon, k.at.s, frame);
  const facing = k.fwd.x * f.t.x + k.fwd.y * f.t.y + k.fwd.z * f.t.z;
  const driving = world.phase === 'racing' && k.grounded && k.spinT <= 0 && k.respawnT <= 0 && k.warpT <= 0 && k.speed > 2;
  if (driving && facing < -0.5) {
    memo.wrongT = (memo.wrongT ?? 0) + dt;
    if (memo.wrongT >= RACE.wrongWayTime) k.wrongWay = true;
  } else if (facing > -0.2 || !driving) {
    memo.wrongT = 0;
    k.wrongWay = false;
  }
}

/**
 * Remembers where the rescue drone should put the kart back: a place it recently drove over, on
 * the road proper, with floor under it and well clear of any open edge.
 */
function rememberSafePlace(world: World, k: KartState, memo: RaceScratch, dt: number): void {
  memo.safeT = (memo.safeT ?? 0) - dt;
  if (memo.safeT > 0) return;
  if (!k.grounded || k.spinT > 0 || k.respawnT > 0 || k.warpT > 0) return;
  const at = k.at;
  if (!Number.isFinite(at.s + at.d)) return;
  const f = world.track.frameAt(at.ribbon, at.s, frame);
  if (f.surface & (SURF_GAP | SURF_LAUNCH)) return;
  if (Math.abs(at.d) > f.halfWidth) return;
  // Next to an open edge the drone sets the kart down further in, so it is not dropped on the brink.
  const inset = f.edgeL === EDGE_WALL && f.edgeR === EDGE_WALL ? KART.radius : Math.min(f.halfWidth, RACE.safeInset);
  const limit = Math.max(0, f.halfWidth - inset);
  k.lastSafe.ribbon = at.ribbon;
  k.lastSafe.s = at.s;
  k.lastSafe.d = Math.max(-limit, Math.min(limit, at.d));
  k.lastSafe.h = 0;
  memo.safeT = RACE.safeInterval;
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

export function stepRace(world: World, dt: number): void {
  const L = world.track.length;
  const laps = world.setup.laps;
  for (const k of world.karts) {
    const memo = world.scratch[k.id] as RaceScratch;
    if (!world.owns(k)) {
      // Remote karts report their own progress, laps and finish. Two things are kept up all the
      // same, so that a kart handed to this device mid-race (its player dropped out, or came back)
      // carries on from where it is: a rescue spot that is not the starting grid, and no stale
      // lap position to measure its next metres from.
      memo.mainS = undefined;
      rememberSafePlace(world, k, memo, dt);
      continue;
    }
    const ms = world.track.mainS(k.at.ribbon, k.at.s);
    if (memo.mainS !== undefined) {
      const delta = wrapDelta(ms - memo.mainS, L);
      if (Math.abs(delta) < L / 4) k.progress += delta;
    }
    memo.mainS = ms;
    if (k.progress > k.maxProgress) k.maxProgress = k.progress;
    watchWrongWay(world, k, memo, dt);
    rememberSafePlace(world, k, memo, dt);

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
