/** Race bookkeeping: lap progress, laps, live ranking, finishing and results (design §6.4, §8.5). */
import { clamp, wrap, wrapDelta } from '@/core/math';
import type { KartState, NetEvent, RaceResult } from '@/core/sim';
import { EDGE_OPEN, EDGE_WALL, makeFrame, SURF_GAP, SURF_LAUNCH } from '@/core/track';
import { DT, KART, RACE } from './tuning';
import type { World } from './world';

interface RaceScratch {
  mainS?: number;
  /** The ribbon the kart was on at the last tick. */
  ribbon?: number;
  /**
   * Lap distance the kart's progress still owes (+) or is ahead by (−) after changing ribbon: the
   * two roads of a junction do not measure a kart off their centre lines quite alike, and the
   * difference is paid over the next few metres instead of in one step.
   */
  slack?: number;
  /** Seconds spent pointing the wrong way. */
  wrongT?: number;
  /** Seconds until the next look for a safe place. */
  safeT?: number;
  /** The furthest the kart has been seen, and the race time at which it got there. */
  best?: number;
  bestAt?: number;
  /** Race time at which a remote kart's snapshots first said it had finished. */
  finishSeen?: number;
  /** The kart was finished from its snapshots alone; its finish event may still correct the time. */
  provisional?: boolean;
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
 * True when the drone may set a kart down at this place: there is road, and no launch span or gap
 * so close ahead that a kart starting from rest here would drop into it.
 */
function canSetDown(world: World, ribbon: number, s: number): boolean {
  for (let ahead = 0; ahead <= RACE.safeRunUp; ahead += RACE.safeLookStep) {
    if (world.track.frameAt(ribbon, s + ahead, frame).surface & (SURF_GAP | SURF_LAUNCH)) return false;
  }
  return true;
}

/**
 * Remembers where the rescue drone should put the kart back: a place it recently drove over, on
 * the road proper, with floor under it, well clear of any open edge and with a run-up to any jump.
 */
function rememberSafePlace(world: World, k: KartState, memo: RaceScratch, dt: number): void {
  memo.safeT = (memo.safeT ?? 0) - dt;
  if (memo.safeT > 0) return;
  if (!k.grounded || k.spinT > 0 || k.respawnT > 0 || k.warpT > 0) return;
  const at = k.at;
  if (!Number.isFinite(at.s + at.d)) return;
  const f = world.track.frameAt(at.ribbon, at.s, frame);
  if (Math.abs(at.d) > f.halfWidth) return;
  // Next to an open edge the drone sets the kart down further in, so it is not dropped on the brink.
  const inset = f.edgeL === EDGE_WALL && f.edgeR === EDGE_WALL ? KART.radius : Math.min(f.halfWidth, RACE.safeInset);
  const limit = Math.max(0, f.halfWidth - inset);
  if (!canSetDown(world, at.ribbon, at.s)) return;
  k.lastSafe.ribbon = at.ribbon;
  k.lastSafe.s = at.s;
  k.lastSafe.d = Math.max(-limit, Math.min(limit, at.d));
  k.lastSafe.h = 0;
  memo.safeT = RACE.safeInterval;
}

/**
 * Moves a kart's last safe place `metres` back along its ribbon (further, if that lands on or just
 * before a jump). For a kart that is stuck where it stands: its last safe place is that very spot.
 */
export function setBackSafePlace(world: World, k: KartState, metres: number): void {
  const rb = world.track.ribbons[k.lastSafe.ribbon];
  if (!rb || !Number.isFinite(k.lastSafe.s)) return;
  for (let back = metres; back <= metres + 2 * RACE.safeRunUp; back += RACE.safeLookStep) {
    const s = rb.closed ? wrap(k.lastSafe.s - back, rb.length) : clamp(k.lastSafe.s - back, 0, rb.length);
    if (canSetDown(world, k.lastSafe.ribbon, s)) {
      k.lastSafe.s = s;
      return;
    }
  }
}

/**
 * Moves a kart's last safe place beyond the pillar or gate it stands in front of (or a short way
 * on, if there is none): for a kart that has been rescued here once already and is stuck again.
 */
export function setSafePlacePast(world: World, k: KartState): void {
  const track = world.track;
  const rb = track.ribbons[k.at.ribbon];
  if (!rb || !Number.isFinite(k.at.s + k.at.d)) return;
  let on: number = KART.stuckPast;
  for (const f of track.features) {
    if (f.ribbon !== k.at.ribbon || (f.type !== 'pillar' && f.type !== 'gate')) continue;
    const ahead = rb.closed ? wrapDelta(f.s - k.at.s, rb.length) : f.s - k.at.s;
    if (ahead > -KART.stuckPast && ahead < 2 * KART.stuckRunUp) on = Math.max(on, ahead + KART.stuckPast);
  }
  for (let more = 0; more <= 2 * RACE.safeRunUp; more += RACE.safeLookStep) {
    const s = rb.closed ? wrap(k.at.s + on + more, rb.length) : clamp(k.at.s + on + more, 0, rb.length);
    if (canSetDown(world, k.at.ribbon, s)) {
      k.lastSafe.ribbon = k.at.ribbon;
      k.lastSafe.s = s;
      k.lastSafe.d = k.at.d;
      k.lastSafe.h = 0;
      return;
    }
  }
}

/** True when a pillar, gate, sweeper or vent stands within a few metres of this place on its ribbon. */
function hazardNear(world: World, ribbon: number, s: number): boolean {
  const rb = world.track.ribbons[ribbon]!;
  for (const f of world.track.features) {
    if (f.type === 'boostPad' || f.ribbon !== ribbon) continue;
    const ahead = rb.closed ? wrapDelta(f.s - s, rb.length) : f.s - s;
    if (ahead > -RACE.fallOverHazard / 2 && ahead < RACE.fallOverHazard) return true;
  }
  return false;
}

/**
 * Moves a kart's last safe place on to where the road has its rails again, beyond any jump on the
 * way: for a kart that has just gone over the side (or into the gap) for the second time running
 * at one place. The drone then carries it over the stretch it cannot manage, instead of handing
 * it the same edge again.
 */
export function setSafePlaceOver(world: World, k: KartState): void {
  const track = world.track;
  const from = Number.isInteger(k.at.ribbon) && track.ribbons[k.at.ribbon] && Number.isFinite(k.at.s) ? k.at : k.lastSafe;
  const rb = track.ribbons[from.ribbon];
  if (!rb || !Number.isFinite(from.s)) return;
  let fallback = -1;
  for (let on: number = RACE.fallOverMin; on <= RACE.fallOverMax; on += RACE.safeLookStep) {
    let ribbon = from.ribbon;
    let s = from.s + on;
    if (rb.closed) s = wrap(s, rb.length);
    else if (s > rb.length) {
      // off the end of a shortcut: carry on along the main road from where it joins
      s = wrap(track.mainS(ribbon, rb.length) + (s - rb.length), track.length);
      ribbon = 0;
    }
    if (!canSetDown(world, ribbon, s)) continue;
    // not with the hole of a jump just behind either: a kart that backs up must not roll into it
    if (track.frameAt(ribbon, s - RACE.fallOverClear, frame).surface & SURF_GAP) continue;
    if (track.frameAt(ribbon, s - RACE.fallOverClear / 2, frame).surface & SURF_GAP) continue;
    if (hazardNear(world, ribbon, s)) continue;
    if (fallback < 0) fallback = on;
    // rails here and for a little way back: a kart that wanders must not be over the side at once
    let railed = true;
    for (let back = 0; back <= RACE.fallOverClear && railed; back += RACE.safeLookStep) {
      const f = track.frameAt(ribbon, s - back, frame);
      railed = f.edgeL !== EDGE_OPEN && f.edgeR !== EDGE_OPEN;
    }
    if (!railed) continue;
    k.lastSafe.ribbon = ribbon;
    k.lastSafe.s = s;
    k.lastSafe.d = 0;
    k.lastSafe.h = 0;
    return;
  }
  // No railed road within reach: at least a good step on from where it fell.
  if (fallback < 0) return;
  let ribbon = from.ribbon;
  let s = from.s + fallback;
  if (rb.closed) s = wrap(s, rb.length);
  else if (s > rb.length) {
    s = wrap(track.mainS(ribbon, rb.length) + (s - rb.length), track.length);
    ribbon = 0;
  }
  k.lastSafe.ribbon = ribbon;
  k.lastSafe.s = s;
  k.lastSafe.d = 0;
  k.lastSafe.h = 0;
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
    if (memo.best === undefined || k.maxProgress > memo.best + RACE.groundStep || world.time <= 0) {
      memo.best = k.maxProgress;
      memo.bestAt = Math.max(0, world.time);
    }
    if (!world.owns(k)) {
      // Remote karts report their own progress, laps and finish. Two things are kept up all the
      // same, so that a kart handed to this device mid-race (its player dropped out, or came back)
      // carries on from where it is: a rescue spot that is not the starting grid, and no stale
      // lap position to measure its next metres from.
      memo.mainS = undefined;
      memo.ribbon = undefined;
      memo.slack = 0;
      rememberSafePlace(world, k, memo, dt);
      continue;
    }
    const ms = world.track.mainS(k.at.ribbon, k.at.s);
    if (memo.mainS !== undefined) {
      let delta = wrapDelta(ms - memo.mainS, L);
      if (Math.abs(delta) < L / 4) {
        let slack = memo.slack ?? 0;
        if (memo.ribbon !== undefined && memo.ribbon !== k.at.ribbon && k.respawnT <= 0 && k.warpT <= 0) {
          // Changed road at a junction: count what was driven this tick, and settle the rest later.
          const driven = clamp(k.speed * dt, -2, 2);
          slack += delta - driven;
          delta = driven;
        }
        if (slack !== 0) {
          const pay = Math.sign(slack) * Math.min(Math.abs(slack), 0.5 * Math.abs(delta));
          delta += pay;
          slack -= pay;
        }
        memo.slack = slack;
        k.progress += delta;
      }
    }
    memo.mainS = ms;
    memo.ribbon = k.at.ribbon;
    if (k.progress > k.maxProgress) k.maxProgress = k.progress;
    watchWrongWay(world, k, memo, dt);
    rememberSafePlace(world, k, memo, dt);

    if (world.phase !== 'racing' || k.finished) continue;
    if (k.lap > laps) {
      // Taken over after its last lap was counted elsewhere, with the finish itself lost on the way.
      finish(world, k, world.time);
      world.emitNet({ e: 'finish', kart: k.id, time: world.time });
      continue;
    }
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

/**
 * A snapshot of a remote kart says it has finished. Normally its finish event has already said
 * so; if that event was lost, the kart is finished here once the flag has been seen for a while.
 */
export function seeRemoteFinished(world: World, k: KartState): void {
  if (k.finished || world.owns(k) || world.phase !== 'racing') return;
  const memo = world.scratch[k.id] as RaceScratch;
  if (memo.finishSeen === undefined) {
    memo.finishSeen = world.time;
  } else if (world.time - memo.finishSeen >= RACE.finishHeal) {
    k.lap = world.setup.laps + 1;
    finish(world, k, Math.max(0, memo.finishSeen));
    memo.provisional = true;
  }
}

function positive(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x) && x > 0;
}

/**
 * Laps and finishes reported by the device that owns a remote kart. Nothing from another device
 * is trusted: an event without usable numbers is dropped (but still counts as handled).
 */
export function applyRaceEvent(world: World, ev: NetEvent): boolean {
  if (ev.e === 'lap') {
    const k = world.karts[ev.kart];
    const sane = Number.isInteger(ev.lap) && ev.lap >= 1 && ev.lap <= world.setup.laps && positive(ev.lapTime);
    if (k && !world.owns(k) && sane) {
      const best = k.bestLapTime === 0 || ev.lapTime < k.bestLapTime;
      if (best) k.bestLapTime = ev.lapTime;
      k.lastLapTime = ev.lapTime;
      // Should this device take the kart over, its next lap is timed from here.
      k.lapStartTime = world.time;
      k.lap = Math.max(k.lap, ev.lap + 1);
      world.emit({ type: 'lap', kart: k.id, lap: ev.lap, lapTime: ev.lapTime, best });
      if (k.lap === world.setup.laps) world.emit({ type: 'finalLap', kart: k.id });
    }
    return true;
  }
  if (ev.e === 'finish') {
    const k = world.karts[ev.kart];
    if (k && !world.owns(k) && positive(ev.time)) {
      const memo = world.scratch[k.id] as RaceScratch;
      if (!k.finished) {
        k.lap = world.setup.laps + 1;
        finish(world, k, ev.time);
      } else if (memo.provisional) {
        k.finishTime = ev.time;
        if (k.setup.human && ev.time < world.firstHumanFinish) world.firstHumanFinish = ev.time;
      }
      memo.provisional = false;
    }
    return true;
  }
  return false;
}

/**
 * True when nobody is racing any more: the computer drivers are all home and no human still on
 * the track has reached new ground for RACE.abandonTime (a phone put down, a player who left the
 * room without leaving the game). Without this a race with nobody at the controls never ends.
 */
export function raceAbandoned(world: World): boolean {
  if (world.time < RACE.abandonTime) return false;
  let people = 0;
  for (const k of world.karts) {
    if (k.finished) continue;
    if (!k.setup.human) return false;
    people++;
    const memo = world.scratch[k.id] as RaceScratch;
    if (memo.bestAt === undefined || world.time - memo.bestAt < RACE.abandonTime) return false;
  }
  return people > 0;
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
