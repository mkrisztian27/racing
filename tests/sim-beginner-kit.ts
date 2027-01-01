/**
 * Stand-ins for people who cannot play (a toddler, somebody who only holds the pedal, a phone put
 * down on the sofa …) and a watcher that notes everything a trapped or cheated player would see.
 * Used by tests/sim-beginner*.test.ts. Everything here is seeded: a run is the same every time.
 */
import type { InputState } from '@/core/input';
import { Rng } from '@/core/rng';
import type { KartState, SimEvent } from '@/core/sim';
import { EDGE_WALL, makeFrame, SURF_GAP } from '@/core/track';
import type { CpuLevel, PilotId, SpeedClass, TrackId } from '@/core/types';
import { raceSetup, touchingHazard } from '@/sim/ai/testkit';
import { createWorld, type World } from '@/sim/world';
import { botInput, input, makeWorld, placeKart, seconds, skipCountdown } from './helpers/bot';
import { laneFor, noviceDriver, sensibleDriver, trackOf, type Driver } from './track-drive-kit';

const frame = makeFrame();

function clear(out: InputState): void {
  out.steer = 0;
  out.throttle = 0;
  out.brake = 0;
  out.drift = false;
  out.item = false;
  out.lookBack = false;
}

/** Cosine between the kart's nose and the direction of its road. */
export function facing(world: World, k: KartState): number {
  const f = world.track.frameAt(k.at.ribbon, k.at.s, frame);
  return k.fwd.x * f.t.x + k.fwd.y * f.t.y + k.fwd.z * f.t.z;
}

// ---- the drivers ---------------------------------------------------------------------------------

/** Pedal down and nothing else. */
export function pedalOnly(): Driver {
  return (_w, _k, out) => {
    clear(out);
    out.throttle = 1;
  };
}

/** Pedal down, the wheel held hard over one way for the whole race. */
export function fullLock(side: -1 | 1): Driver {
  return (_w, _k, out) => {
    clear(out);
    out.throttle = 1;
    out.steer = side;
  };
}

/** Pedal down, the wheel thrown from lock to lock every `every` seconds. */
export function weaver(every = 1): Driver {
  return (world, _k, out) => {
    clear(out);
    out.throttle = 1;
    out.steer = Math.floor(Math.max(0, world.time) / every) % 2 === 0 ? -1 : 1;
  };
}

/** A toddler: the wheel somewhere new every 0.3-1.5 s, brake, drift and item buttons at random. */
export function toddler(seed = 1): Driver {
  const rng = new Rng(seed * 7919 + 13);
  let steer = 0;
  let until = 0;
  let brakeUntil = -1;
  let drift = false;
  let item = false;
  let t = 0;
  return (_w, _k, out) => {
    t += 1 / 60;
    if (t >= until) {
      until = t + rng.range(0.3, 1.5);
      steer = rng.range(-1, 1);
      if (rng.chance(0.3)) steer = Math.sign(steer);
      drift = rng.chance(0.3);
      item = rng.chance(0.4);
      if (rng.chance(0.15)) brakeUntil = t + rng.range(0.2, 2);
    }
    clear(out);
    out.steer = steer;
    out.brake = t < brakeUntil ? 1 : 0;
    out.throttle = 1;
    out.drift = drift;
    out.item = item;
  };
}

/** Keeps steering into the nearest wall or edge. */
export function wallHugger(): Driver {
  return (world, kart, out) => {
    const k = world.karts[kart]!;
    clear(out);
    out.throttle = 1;
    const side = k.at.d >= 0 ? 1 : -1;
    out.steer = facing(world, k) >= 0 ? side : -side;
  };
}

/**
 * Drives sensibly, but every `every` seconds turns round and drives back up the track for `back`
 * seconds before carrying on. The test for laps that were not driven.
 */
export function wrongWayDriver(every = 25, back = 10): Driver {
  const good = sensibleDriver();
  return (world, kart, out) => {
    const k = world.karts[kart]!;
    const t = Math.max(0, world.time) % every;
    if (t < every - back) {
      good(world, kart, out);
      // facing backwards after the excursion: turn round first
      if (facing(world, k) < 0.2) {
        out.steer = 1;
        out.throttle = 1;
        out.brake = 0;
      }
      return;
    }
    clear(out);
    out.throttle = 1;
    const f = facing(world, k);
    if (f > -0.8) out.steer = 1;
    else {
      // keep to the middle of the road while going back up it
      out.steer = Math.max(-1, Math.min(1, -k.at.d * 0.15));
      out.steer = -out.steer;
    }
  };
}

/** Holds the brake (which reverses) for `back` seconds out of every `every`, from the grid on. */
export function reverser(every = 14, back = 8): Driver {
  const good = sensibleDriver();
  return (world, kart, out) => {
    const t = Math.max(0, world.time) % every;
    if (t < back) {
      clear(out);
      out.brake = 1;
      return;
    }
    good(world, kart, out);
  };
}

/** Nobody at the controls. */
export function idle(): Driver {
  return (_w, _k, out) => clear(out);
}

/** Drives, puts the device down at `from` for `gap` seconds, then drives again. */
export function idleThenDrive(from = 20, gap = 30): Driver {
  const good = sensibleDriver();
  return (world, kart, out) => {
    if (world.time >= from && world.time < from + gap) clear(out);
    else good(world, kart, out);
  };
}

/**
 * A phone player with auto-accelerate: never touches a pedal (the input layer holds it down),
 * steers `lag` seconds late and `gain` times too much.
 */
export function phonePlayer(seed = 1, lag = 0.3, gain = 2.2): Driver {
  const late: number[] = [];
  const n = Math.max(1, Math.round(lag * 60));
  let t = 0;
  return (world, kart, out) => {
    t += 1 / 60;
    const wander = 1.5 * Math.sin(t * 1.3 + seed);
    botInput(world, kart, out, { lane: laneFor(world, kart, 0.9, wander) });
    late.push(Math.max(-1, Math.min(1, out.steer * gain)));
    const steer = late.length > n ? late.shift()! : 0;
    clear(out);
    out.steer = steer;
    out.throttle = 1; // what applyAutoAccel() does with no brake held
  };
}

export const STAND_INS: Record<string, (seed: number) => Driver> = {
  pedal: () => pedalOnly(),
  left: () => fullLock(-1),
  right: () => fullLock(1),
  weave: () => weaver(1),
  toddler: (seed) => toddler(seed),
  hugger: () => wallHugger(),
  wrongWay: () => wrongWayDriver(),
  reverser: () => reverser(),
  idle: () => idle(),
  idleMid: () => idleThenDrive(),
  phone: (seed) => phonePlayer(seed),
  novice: (seed) => noviceDriver(seed),
  sensible: () => sensibleDriver(),
};

/** The stand-ins that keep the pedal down the whole time, whatever else they do. */
export const PEDAL_DOWN = ['pedal', 'left', 'right', 'weave', 'hugger', 'phone', 'novice', 'sensible'] as const;

// ---- the watcher ---------------------------------------------------------------------------------

export interface Place {
  t: number;
  ribbon: number;
  s: number;
  d: number;
}

export interface Report {
  label: string;
  finished: boolean;
  laps: number;
  time: number;
  progress: number;
  /** Where each rescue picked the kart up, and where it put it down. */
  rescues: Place[];
  setDowns: Place[];
  /** Longest time (s) without 5 m of new ground, and where it ended. */
  longestStall: number;
  stallAt: Place | null;
  /** Least new ground (m) gained in any 30 s with the pedal down throughout (Infinity: no such window). */
  worst30: number;
  worst30At: Place | null;
  longestOffRoad: number;
  falls: number;
  /** Faults: each is a short sentence with the time and place. Empty is good. */
  nan: string[];
  lost: string[];
  badSetDowns: string[];
  repeats: string[];
  cheats: string[];
  rankFaults: string[];
}

const SECTORS = 24;

function where(world: World, k: KartState): Place {
  return { t: +world.time.toFixed(2), ribbon: k.at.ribbon, s: +k.at.s.toFixed(1), d: +k.at.d.toFixed(1) };
}

function say(p: Place): string {
  return `t ${p.t} ribbon ${p.ribbon} s ${p.s} d ${p.d}`;
}

function badNumbers(k: KartState): string | null {
  const nums: Record<string, number> = {
    'pos.x': k.pos.x, 'pos.y': k.pos.y, 'pos.z': k.pos.z,
    'vel.x': k.vel.x, 'vel.y': k.vel.y, 'vel.z': k.vel.z,
    'fwd.x': k.fwd.x, 'fwd.y': k.fwd.y, 'fwd.z': k.fwd.z,
    'up.x': k.up.x, 'up.y': k.up.y, 'up.z': k.up.z,
    'at.s': k.at.s, 'at.d': k.at.d, 'at.h': k.at.h, 'at.ribbon': k.at.ribbon,
    speed: k.speed, steer: k.steer, yawRate: k.yawRate, airTime: k.airTime,
    driftCharge: k.driftCharge, hopT: k.hopT, boostT: k.boostT, boostMul: k.boostMul,
    spinT: k.spinT, invulnT: k.invulnT, shieldT: k.shieldT, stallT: k.stallT, warpT: k.warpT,
    respawnT: k.respawnT, slipT: k.slipT, rouletteT: k.rouletteT, itemCount: k.itemCount,
    progress: k.progress, maxProgress: k.maxProgress, lap: k.lap, rank: k.rank,
    lapStartTime: k.lapStartTime, lastLapTime: k.lastLapTime, bestLapTime: k.bestLapTime,
    finishTime: k.finishTime, 'lastSafe.s': k.lastSafe.s, 'lastSafe.d': k.lastSafe.d,
  }; // prettier-ignore
  for (const key of Object.keys(nums)) if (!Number.isFinite(nums[key])) return `${key} = ${nums[key]}`;
  return null;
}

/** Watches one kart for a whole run. Call `after()` once per tick, after world.step(). */
export function watchKart(world: World, id: number, label: string): { after(events: readonly SimEvent[]): void; report(): Report } {
  const track = world.track;
  const k = world.karts[id]!;
  const L = track.length;
  const r: Report = {
    label, finished: false, laps: 0, time: 0, progress: 0, rescues: [], setDowns: [],
    longestStall: 0, stallAt: null, worst30: Infinity, worst30At: null, longestOffRoad: 0, falls: 0,
    nan: [], lost: [], badSetDowns: [], repeats: [], cheats: [], rankFaults: [],
  }; // prettier-ignore
  let stallFrom = k.maxProgress;
  let stallT = 0;
  let offT = 0;
  // one sample a second of (new ground, pedal held all second) for the 30 s windows
  const ground: number[] = [];
  const held: boolean[] = [];
  let heldThisSecond = true;
  let ticks = 0;
  // sectors driven, counted apart from the game's own progress: a lap needs the whole loop
  let sector = Math.floor((track.mainS(k.at.ribbon, k.at.s) / L) * SECTORS) % SECTORS;
  let winding = 0;
  // metres of lap distance the kart had when the watch began; sectors are counted on from there
  const progress0 = k.progress;
  let lastLap = k.lap;
  let lastMax = k.maxProgress;
  let wasCarried = false;

  function fault(list: string[], text: string): void {
    if (list.length < 12) list.push(text);
  }

  return {
    after(events) {
      ticks++;
      const here = where(world, k);
      for (const e of events) {
        if (!('kart' in e) || e.kart !== id) continue;
        if (e.type === 'fall') {
          r.falls++;
          r.rescues.push(here);
        }
      }
      // handed back by the drone this tick
      if (wasCarried && k.respawnT <= 0) {
        r.setDowns.push(here);
        const f = track.frameAt(k.at.ribbon, k.at.s, frame);
        const face = k.fwd.x * f.t.x + k.fwd.y * f.t.y + k.fwd.z * f.t.z;
        if (face < 0.9) fault(r.badSetDowns, `facing ${face.toFixed(2)} at ${say(here)}`);
        if (touchingHazard(world, k.at.ribbon, k.at.s, k.at.d)) fault(r.badSetDowns, `inside a hazard at ${say(here)}`);
        const openSide = (k.at.d > 0 ? f.edgeR : f.edgeL) !== EDGE_WALL;
        if (Math.abs(k.at.d) > f.halfWidth - (openSide ? 1.5 : 0.5)) fault(r.badSetDowns, `on the brink (half width ${f.halfWidth.toFixed(1)}) at ${say(here)}`);
        if (f.surface & SURF_GAP) fault(r.badSetDowns, `over a gap at ${say(here)}`);
        const n = r.setDowns.length;
        if (n >= 2) {
          const a = r.setDowns[n - 2]!;
          const near = a.ribbon === here.ribbon && Math.abs(a.s - here.s) < 10;
          if (near && here.t - a.t < 15) fault(r.repeats, `set down twice within ${(here.t - a.t).toFixed(1)} s at ${say(here)}`);
        }
      }
      wasCarried = k.respawnT > 0;

      const bad = badNumbers(k);
      if (bad) fault(r.nan, `${bad} at t ${here.t}`);
      else {
        const f = track.frameAt(k.at.ribbon, k.at.s, frame);
        if (k.respawnT <= 0 && (k.at.h < -20 || Math.abs(k.at.h) > 60 || Math.abs(k.at.d) > f.halfWidth + 60))
          fault(r.lost, `h ${k.at.h.toFixed(1)} at ${say(here)}`);
        const off = k.respawnT <= 0 && (Math.abs(k.at.d) > f.halfWidth || !k.grounded);
        offT = off ? offT + 1 / 60 : 0;
        if (offT > r.longestOffRoad) r.longestOffRoad = offT;
      }

      if (world.phase === 'racing' && !k.finished) {
        if (k.maxProgress - stallFrom >= 5) {
          stallFrom = k.maxProgress;
          stallT = 0;
        } else {
          stallT += 1 / 60;
          if (stallT > r.longestStall) {
            r.longestStall = stallT;
            r.stallAt = here;
          }
        }
        if (!(k.input.throttle > 0.5 && k.input.brake < 0.1)) heldThisSecond = false;
        if (ticks % 60 === 0) {
          ground.push(k.maxProgress);
          held.push(heldThisSecond);
          heldThisSecond = true;
          const n = ground.length;
          if (n > 30) {
            let all = true;
            for (let i = n - 30; i < n; i++) all = all && held[i]!;
            const gain = ground[n - 1]! - ground[n - 31]!;
            if (all && gain < r.worst30) {
              r.worst30 = gain;
              r.worst30At = here;
            }
          }
        }
      }

      // laps and progress against the sectors really driven
      if (Number.isFinite(k.at.s)) {
        const now = Math.floor((track.mainS(k.at.ribbon, k.at.s) / L) * SECTORS) % SECTORS;
        let step = now - sector;
        if (step > SECTORS / 2) step -= SECTORS;
        if (step < -SECTORS / 2) step += SECTORS;
        winding += step;
        sector = now;
      }
      if (k.lap !== lastLap) {
        if (k.lap < lastLap) fault(r.cheats, `lap went back ${lastLap} -> ${k.lap} at ${say(here)}`);
        // laps done = lap - 1; each needs a full turn of sectors past the line (one sector of slack)
        const turns = progress0 / L + (winding + 1) / SECTORS;
        if (k.lap - 1 > turns + 1e-9) fault(r.cheats, `lap ${k.lap - 1} credited after ${turns.toFixed(2)} turns at ${say(here)}`);
        lastLap = k.lap;
      }
      if (k.maxProgress < lastMax - 1e-6) fault(r.cheats, `best progress went back at ${say(here)}`);
      lastMax = k.maxProgress;
      const driven = progress0 + (winding / SECTORS) * L;
      if (Math.abs(k.progress - driven) > L / SECTORS + 130)
        fault(r.cheats, `progress ${k.progress.toFixed(0)} but ${driven.toFixed(0)} m of sectors driven at ${say(here)}`);

      // positions are a permutation of 1..n
      let mask = 0;
      for (const o of world.karts) mask |= 1 << (o.rank - 1);
      if (mask !== (1 << world.karts.length) - 1) fault(r.rankFaults, `ranks ${world.karts.map((o) => o.rank).join(',')} at t ${here.t}`);
    },
    report() {
      r.finished = k.finished;
      r.laps = k.lap - 1;
      r.time = +world.time.toFixed(1);
      r.progress = Math.round(k.progress);
      r.longestStall = +r.longestStall.toFixed(1);
      r.longestOffRoad = +r.longestOffRoad.toFixed(1);
      return r;
    },
  };
}

export function faults(r: Report): string[] {
  return [
    ...r.nan.map((x) => `NaN: ${x}`),
    ...r.lost.map((x) => `lost: ${x}`),
    ...r.badSetDowns.map((x) => `set-down: ${x}`),
    ...r.repeats.map((x) => `repeat: ${x}`),
    ...r.cheats.map((x) => `cheat: ${x}`),
    ...r.rankFaults.map((x) => `rank: ${x}`),
  ];
}

// ---- the runs ------------------------------------------------------------------------------------

export interface RunOptions {
  track: TrackId;
  driver: string;
  speed?: SpeedClass;
  pilot?: PilotId;
  seed?: number;
  /** Seconds of race time after which the run is stopped (default 480). */
  limit?: number;
  laps?: number;
  /** Against seven computer drivers at this level (default: alone). */
  cpu?: CpuLevel;
  /** Start on this branch ribbon, at its mouth, instead of on the grid. */
  branch?: number;
  /** Which kart the stand-in drives in a full grid (default 3, mid-grid). */
  slot?: number;
}

export interface RunResult {
  report: Report;
  world: World;
  /** In a full grid: computer drivers that finished, and their longest stop. */
  cpuFinished: number;
}

/** One stand-in for one race, alone or in a full grid, watched from start to finish. */
export function beginnerRun(o: RunOptions): RunResult {
  const track = trackOf(o.track);
  const seed = o.seed ?? 1;
  const drive = STAND_INS[o.driver]!(seed);
  const label = `${o.driver} ${o.track} ${o.speed ?? 'race'} ${o.pilot ?? 'nova'} seed ${seed}${o.cpu ? ` vs ${o.cpu}` : ' alone'}${o.branch ? ` branch ${o.branch}` : ''}`;
  let world: World;
  let id = 0;
  if (o.cpu) {
    id = o.slot ?? 3;
    const setup = raceSetup(track, { cpu: o.cpu, seed, speed: o.speed ?? 'race', laps: o.laps ?? 3, humans: { [id]: drive } });
    if (o.pilot) setup.karts[id]!.pilot = o.pilot;
    world = createWorld(setup, track);
    world.setControl(id, 'local');
  } else {
    world = makeWorld(track, { karts: 1, laps: o.laps ?? 3, speed: o.speed ?? 'race', pilots: [o.pilot ?? 'nova'], seed });
  }
  const out = input();
  // the countdown is part of the run: some of these drivers hold buttons through it
  while (world.phase === 'countdown' && world.time < -1 / 120) {
    drive(world, id, out);
    world.setInput(id, out);
    world.step();
  }
  world.drainEvents();
  if (o.branch) {
    const k = placeKart(world, id, { ribbon: o.branch, s: 3, d: 0, speed: 12 });
    k.lastSafe.ribbon = o.branch;
    k.lastSafe.s = 3;
    k.lastSafe.d = 0;
    // the lap position it starts from is the branch mouth, not the grid
    const memo = world.scratch[id] as { mainS?: number; ribbon?: number };
    memo.mainS = undefined;
    memo.ribbon = undefined;
    const L = track.length;
    k.progress = (((track.mainS(o.branch, 3) - track.startS) % L) + L) % L;
    k.maxProgress = k.progress;
  }
  const watch = watchKart(world, id, label);
  const limit = seconds(o.limit ?? 480);
  const k = world.karts[id]!;
  for (let i = 0; i < limit && !k.finished && world.phase !== 'over'; i++) {
    drive(world, id, out);
    world.setInput(id, out);
    world.step();
    watch.after(world.drainEvents());
  }
  return {
    report: watch.report(),
    world,
    cpuFinished: world.karts.filter((c) => c.id !== id && c.finished).length,
  };
}

/** A short line for a table of runs. */
export function line(r: Report): string {
  const spots = r.setDowns.slice(0, 6).map((p) => `${p.ribbon}:${Math.round(p.s)}`).join(' ');
  return `${r.label.padEnd(52)} ${r.finished ? 'FIN' : '---'} laps ${r.laps} t ${String(r.time).padStart(5)} resc ${String(r.falls).padStart(3)} stall ${String(r.longestStall).padStart(5)} w30 ${r.worst30 === Infinity ? '    -' : r.worst30.toFixed(0).padStart(5)} off ${String(r.longestOffRoad).padStart(4)} faults ${faults(r).length}${spots ? ` [${spots}]` : ''}`;
}

/** Keeps a helper import alive for tests that build their own worlds on top of this kit. */
export { skipCountdown };
