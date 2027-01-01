/**
 * Shared fixtures for the real-physics track tests (tests/track-drive*.test.ts): built runtimes
 * for the three tracks, a lap runner for the yardstick bot, and a few ways to count what happened.
 */
import type { InputState } from '@/core/input';
import { cross, dot, sub, vec3 } from '@/core/math';
import type { RaceSetup, SimEvent } from '@/core/sim';
import { gateBlockedSide, geyserPhase, sweeperActive, sweeperD } from '@/core/hazards';
import { makeFrame, type TrackRuntime } from '@/core/track';
import type { CpuLevel, PilotId, SpeedClass, TrackId } from '@/core/types';
import { buildTrack } from '@/sim/track/build';
import { TOP_SPEED } from '@/sim/tuning';
import { createWorld, type World } from '@/sim/world';
import { TRACK_DEFS } from '@/tracks';
import { botInput, input, makeWorld, placeKart, seconds, skipCountdown, type BotOptions } from './helpers/bot';

export const TRACK_IDS: readonly TrackId[] = ['megacity', 'orbital', 'alien'];
export const PILOT_BY_WEIGHT = { light: 'pix', medium: 'nova', heavy: 'rook' } as const satisfies Record<string, PilotId>;
export const WEIGHTS = ['light', 'medium', 'heavy'] as const;
export const SPEEDS: readonly SpeedClass[] = ['cruise', 'race', 'hyper'];

const frame = makeFrame();
const runtimes = new Map<TrackId, TrackRuntime>();

export function trackOf(id: TrackId): TrackRuntime {
  let rt = runtimes.get(id);
  if (!rt) {
    rt = buildTrack(TRACK_DEFS[id]);
    runtimes.set(id, rt);
  }
  return rt;
}

export interface Tally {
  laps: number[];
  falls: number;
  wallHits: number;
  hazardHits: number;
  /** Main-road distance at each fall. */
  fallAt: number[];
  ticks: number;
  finished: boolean;
}

export function tally(): Tally {
  return { laps: [], falls: 0, wallHits: 0, hazardHits: 0, fallAt: [], ticks: 0, finished: false };
}

export function count(world: World, events: readonly SimEvent[], kart: number, into: Tally): void {
  for (const e of events) {
    if (!('kart' in e) || e.kart !== kart) continue;
    if (e.type === 'lap') into.laps.push(e.lapTime);
    else if (e.type === 'fall') {
      into.falls++;
      const k = world.karts[kart]!;
      into.fallAt.push(Math.round(world.track.mainS(k.at.ribbon, k.at.s)));
    } else if (e.type === 'wallHit') into.wallHits++;
    else if (e.type === 'hit') into.hazardHits++;
    else if (e.type === 'finish') into.finished = true;
  }
}

export type Driver = (world: World, kart: number, out: InputState) => void;

export function botDriver(options: BotOptions = {}): Driver {
  return (world, kart, out) => void botInput(world, kart, out, options);
}

/**
 * The lane a sensible driver would pick for what is coming up on its road within `look` seconds:
 * the open half of a gate, the wider side of a pillar, away from a sweeper or an erupting vent.
 */
export function laneFor(world: World, kart: number, look = 1.6, base = 0): number {
  const k = world.karts[kart]!;
  const track = world.track;
  const rb = track.ribbons[k.at.ribbon]!;
  const v = Math.max(8, k.speed);
  let lane = base;
  let nearest = Infinity;
  for (const f of track.features) {
    if (f.type === 'boostPad' || f.ribbon !== k.at.ribbon) continue;
    let ahead = f.s - k.at.s;
    if (rb.closed) ahead = ((ahead % rb.length) + rb.length) % rb.length;
    if (ahead < -1 || ahead > v * look || ahead > nearest) continue;
    const when = world.time + ahead / v;
    const half = track.frameAt(f.ribbon, f.s, frame).halfWidth;
    let pick = lane;
    if (f.type === 'gate') pick = -gateBlockedSide(f, when) * half * 0.5;
    else if (f.type === 'pillar') {
      if (Math.abs(base - f.d) > f.radius + 2.2) continue;
      pick = f.d > 0 ? f.d - f.radius - 2.6 : f.d + f.radius + 2.6;
    } else if (f.type === 'sweeper') {
      if (!sweeperActive(f, when) && !sweeperActive(f, when + 0.3)) continue;
      const at = sweeperD(f, when);
      if (Math.abs(base - at) > f.radius + 3) continue;
      pick = at > 0 ? at - f.radius - 3.2 : at + f.radius + 3.2;
      if (Math.abs(pick) > half - 1.4) pick = -Math.sign(pick) * (half - 1.6);
    } else {
      if (geyserPhase(f, when) === 0 || Math.abs(base - f.d) > f.radius + 1.6) continue;
      pick = f.d > 0 ? f.d - f.radius - 2 : f.d + f.radius + 2;
    }
    nearest = ahead;
    lane = pick;
  }
  return lane;
}

/** The yardstick bot with eyes: it drives the lane laneFor() picks. */
export function sensibleDriver(options: BotOptions = {}): Driver {
  return (world, kart, out) =>
    void botInput(world, kart, out, { ...options, lane: laneFor(world, kart, 1.6, options.lane ?? 0) });
}

export interface SoloOptions {
  speed?: SpeedClass;
  pilot?: PilotId;
  laps?: number;
  driver?: Driver;
  /** Give up after this many seconds. */
  limit?: number;
  each?: (world: World) => void;
}

/** One kart alone on a track, driven from the grid until it finishes (or the time runs out). */
export function soloRun(id: TrackId, options: SoloOptions = {}): { world: World; tally: Tally } {
  const world = makeWorld(trackOf(id), {
    karts: 1,
    laps: options.laps ?? 3,
    speed: options.speed ?? 'race',
    pilots: [options.pilot ?? 'nova'],
  });
  const drive = options.driver ?? sensibleDriver();
  const out = input();
  const t = tally();
  skipCountdown(world);
  const limit = seconds(options.limit ?? 300);
  while (!t.finished && t.ticks < limit) {
    drive(world, 0, out);
    world.setInput(0, out);
    options.each?.(world);
    world.step();
    count(world, world.drainEvents(), 0, t);
    t.ticks++;
  }
  return { world, tally: t };
}

/** A full grid of computer drivers at one level. */
export function cpuWorld(id: TrackId, cpu: CpuLevel, speed: SpeedClass = 'race', laps = 3, seed = 7): World {
  const pilots: PilotId[] = ['pix', 'nova', 'rook', 'blip', 'zazz', 'boulder', 'sprocket', 'mimi'];
  const setup: RaceSetup = {
    raceId: 1,
    trackId: id,
    laps,
    speed,
    cpu,
    seed,
    karts: pilots.map((pilot, i) => ({
      id: i,
      seat: i,
      name: `C${i}`,
      pilot,
      human: false,
      entrant: `cpu${i}`,
      upgrades: [],
    })),
  };
  return createWorld(setup, trackOf(id));
}

// ---- jumps ---------------------------------------------------------------------------------------

export interface JumpSpec {
  id: TrackId;
  /** Where the kart is put down, and where the attempt is over (metres on the main road). */
  from: number;
  until: number;
  /** The stretch with no floor, if the jump has one. */
  gapFrom: number;
  gapTo: number;
}

export interface JumpTry {
  /** Approach speed; above the class top speed it is held up by a boost. */
  speed: number;
  d?: number;
  pilot?: PilotId;
  speedClass?: SpeedClass;
  /** Press Drift on take-off (a trick). */
  trick?: boolean;
  /** Steering held while in the air. */
  airSteer?: number;
  /** Hold the approach speed (default) or drive flat out from the placement. */
  flatOut?: boolean;
}

export interface JumpResult {
  fell: boolean;
  /** True when the kart was caught from below the surface (the capture rule), not a clean landing. */
  captured: boolean;
  /** Where it touched down (NaN if it never left the ground or never came back). */
  landS: number;
  landD: number;
  airTime: number;
  wallHits: number;
  /** Speed at take-off (or at the edge of the gap). */
  takeoff: number;
  maxAbsD: number;
  /** The kart left a launch span under its own steam, which opens the trick window. */
  jumped: boolean;
  /** A trick boost was paid out on landing. */
  tricked: boolean;
  world: World;
}

/** One attempt at a jump: put the kart down before it, drive over with the bot, watch what happens. */
export function tryJump(spec: JumpSpec, t: JumpTry): JumpResult {
  const track = trackOf(spec.id);
  const world = makeWorld(track, {
    karts: 1,
    speed: t.speedClass ?? 'cruise',
    pilots: [t.pilot ?? 'nova'],
  });
  skipCountdown(world);
  const k = placeKart(world, 0, { s: spec.from, d: t.d ?? 0, speed: t.flatOut ? 0 : t.speed });
  k.lastSafe.ribbon = 0;
  k.lastSafe.s = spec.from;
  k.lastSafe.d = t.d ?? 0;
  const out = input();
  const res: JumpResult = {
    fell: false,
    captured: false,
    landS: NaN,
    landD: NaN,
    airTime: 0,
    wallHits: 0,
    takeoff: 0,
    maxAbsD: 0,
    jumped: false,
    tricked: false,
    world,
  };
  let wasGrounded = true;
  let hBefore = 0;
  let air = 0;
  for (let i = 0; i < seconds(14); i++) {
    const s = track.mainS(k.at.ribbon, k.at.s);
    if (s > spec.until || s < spec.from - 30) break;
    botInput(world, 0, out, { lane: t.d ?? 0 });
    out.brake = 0;
    if (!t.flatOut) {
      const top = TOP_SPEED[t.speedClass ?? 'cruise'] * k.mods.topSpeed;
      if (t.speed > top * 1.001) {
        k.boostMul = t.speed / top;
        k.boostT = 1;
        out.throttle = 1;
      } else {
        out.throttle = k.speed < t.speed ? 1 : 0;
        if (k.grounded && k.speed > t.speed + 0.3) out.brake = 0.4;
      }
    } else out.throttle = 1;
    if (!k.grounded) {
      out.steer = t.airSteer ?? out.steer;
      out.drift = t.trick === true;
    }
    world.setInput(0, out);
    hBefore = k.at.h;
    if (k.grounded) res.takeoff = k.speed;
    world.step();
    for (const e of world.drainEvents()) {
      if (e.type === 'fall') res.fell = true;
      else if (e.type === 'wallHit') res.wallHits++;
      else if (e.type === 'jump') res.jumped = true;
      else if (e.type === 'boost' && e.kind === 'trick') res.tricked = true;
    }
    // past an open edge and under the road: as good as fallen, whatever the rescue timer says
    if (!k.grounded && k.respawnT <= 0 && k.at.h < -3) res.fell = true;
    if (res.fell) break;
    res.maxAbsD = Math.max(res.maxAbsD, Math.abs(k.at.d));
    if (!k.grounded) air++;
    if (k.grounded && !wasGrounded && Number.isNaN(res.landS)) {
      res.landS = k.at.s;
      res.landD = k.at.d;
      res.captured = hBefore < -0.02 && k.at.s > spec.gapFrom;
      res.airTime = air / 60;
    }
    wasGrounded = k.grounded;
  }
  return res;
}

export interface RetryResult {
  /** Falls in all, the forced first one included. */
  falls: number;
  cleared: boolean;
  /** Where the rescue put the kart after the first fall. */
  respawnS: number;
  /** Seconds from the first fall until the kart is past the jump. */
  lost: number;
}

/**
 * The soft-lock check: crawl into the gap at `crawl` m/s, get rescued, then hold the pedal down
 * and nothing else (the bot steers). A fair jump is cleared at the first retry.
 */
export function fallThenRetry(
  spec: JumpSpec,
  crawl: number,
  pilot: PilotId = 'nova',
  speedClass: SpeedClass = 'cruise',
  d = 0,
): RetryResult {
  const track = trackOf(spec.id);
  const world = makeWorld(track, { karts: 1, speed: speedClass, pilots: [pilot] });
  skipCountdown(world);
  const k = placeKart(world, 0, { s: spec.from, d, speed: crawl });
  k.lastSafe.ribbon = 0;
  k.lastSafe.s = spec.from;
  k.lastSafe.d = d;
  const out = input();
  const res: RetryResult = { falls: 0, cleared: false, respawnS: NaN, lost: NaN };
  let fellAt = -1;
  for (let i = 0; i < seconds(40); i++) {
    const s = track.mainS(k.at.ribbon, k.at.s);
    if (k.grounded && k.respawnT <= 0 && s > spec.gapTo + 1) {
      res.cleared = true;
      res.lost = fellAt < 0 ? 0 : (i - fellAt) / 60;
      break;
    }
    botInput(world, 0, out, { lane: d });
    out.brake = res.falls === 0 && k.speed > crawl + 0.3 ? 1 : 0;
    out.throttle = res.falls === 0 ? (k.speed < crawl ? 1 : 0) : 1;
    world.setInput(0, out);
    const carried = k.respawnT > 0;
    world.step();
    for (const e of world.drainEvents()) {
      if (e.type === 'fall') {
        res.falls++;
        if (fellAt < 0) fellAt = i;
      }
    }
    if (carried && k.respawnT <= 0 && Number.isNaN(res.respawnS)) res.respawnS = k.at.s;
    if (res.falls > 4) break;
  }
  return res;
}

// ---- a full grid, watched ------------------------------------------------------------------------

export interface RaceWatch {
  finished: number;
  falls: number;
  fallAt: number[];
  hazardHits: number;
  /** A kart's track position moved further in one tick than driving can explain. */
  teleports: string[];
  /** Lap progress ran backwards by more than a bump can explain, outside a rescue. */
  backwards: string[];
  /** Hops between ribbons that are not joined by a junction where the kart was. */
  badHops: string[];
  wrongWayTicks: number;
  laps: number[][];
  bestLap: number;
  raceTime: number;
}

/** Runs a world to the end of the race (or `limit` seconds) and notes everything odd about where karts were. */
export function watchRace(world: World, limit = 260, drive?: (world: World) => void): RaceWatch {
  const track = world.track;
  const L = track.length;
  const w: RaceWatch = {
    finished: 0,
    falls: 0,
    fallAt: [],
    hazardHits: 0,
    teleports: [],
    backwards: [],
    badHops: [],
    wrongWayTicks: 0,
    laps: world.karts.map(() => []),
    bestLap: Infinity,
    raceTime: 0,
  };
  const prev = world.karts.map((k) => ({ ribbon: k.at.ribbon, ms: track.mainS(k.at.ribbon, k.at.s), progress: k.progress, busy: 0 }));
  skipCountdown(world);
  for (let i = 0; i < seconds(limit) && world.phase !== 'over'; i++) {
    drive?.(world);
    world.step();
    for (const e of world.drainEvents()) {
      if (e.type === 'fall') {
        w.falls++;
        const k = world.karts[e.kart]!;
        w.fallAt.push(Math.round(track.mainS(k.at.ribbon, k.at.s)));
      } else if (e.type === 'hit' && e.by === 'hazard') w.hazardHits++;
      else if (e.type === 'lap') {
        w.laps[e.kart]!.push(e.lapTime);
        w.bestLap = Math.min(w.bestLap, e.lapTime);
      }
    }
    for (const k of world.karts) {
      const p = prev[k.id]!;
      const ms = track.mainS(k.at.ribbon, k.at.s);
      // a rescue or a warp moves the kart on purpose; give the bookkeeping a moment to settle
      if (k.respawnT > 0 || k.warpT > 0) p.busy = 30;
      else if (p.busy > 0) p.busy--;
      if (p.busy === 0 && !k.finished) {
        let d = ms - p.ms;
        if (d > L / 2) d -= L;
        if (d < -L / 2) d += L;
        const where = `kart ${k.id} t ${world.time.toFixed(2)} ribbon ${p.ribbon}->${k.at.ribbon} s ${p.ms.toFixed(1)}->${ms.toFixed(1)}`;
        if (Math.abs(d) > 6) w.teleports.push(where);
        if (k.progress < p.progress - 3) w.backwards.push(where);
        if (k.at.ribbon !== p.ribbon) {
          const rb = track.ribbons[p.ribbon]!;
          const linked = rb.links.some((l) => l.other === k.at.ribbon);
          if (!linked) w.badHops.push(where);
        }
        if (k.wrongWay) w.wrongWayTicks++;
      }
      p.ribbon = k.at.ribbon;
      p.ms = ms;
      p.progress = k.progress;
    }
  }
  w.finished = world.karts.filter((k) => k.finished).length;
  w.raceTime = world.time;
  return w;
}

// ---- shortcuts -----------------------------------------------------------------------------------

const aim = vec3();
const to = vec3();
const right = vec3();

/**
 * A driver that takes the branch `ribbon` (or stays on the main road when `ribbon` is 0): pure
 * pursuit along whichever road it is on, slowing for the bends of that road.
 */
export function routeDriver(ribbon: number, cornerSpeed = 1): Driver {
  return (world, kart, out) => {
    const k = world.karts[kart]!;
    const track = world.track;
    const v = Math.max(0, k.speed);
    const look = 6 + 0.35 * v;
    const br = track.ribbons[ribbon]!;
    let on = 0;
    let s = track.mainS(k.at.ribbon, k.at.s);
    if (ribbon !== 0) {
      if (k.at.ribbon === ribbon) {
        on = k.at.s + look <= br.length ? ribbon : 0;
        s = on ? k.at.s : br.mainTo + (k.at.s - br.length);
      } else {
        let along = k.at.s - br.mainFrom;
        if (along < -track.length / 2) along += track.length;
        if (along > -look && along < br.length / 2) {
          on = ribbon;
          s = along;
        }
      }
    }
    // a door on the way: take the half that will be open on arrival
    let lane = 0;
    for (const f of track.features) {
      if (f.type !== 'gate' || f.ribbon !== on || f.s < s - 1 || f.s - s > 70) continue;
      const half = track.frameAt(on, f.s, frame).halfWidth;
      lane = -gateBlockedSide(f, world.time + (f.s - s) / Math.max(v, 8)) * half * 0.5;
    }
    track.toWorld(on, s + look, lane, 0, aim);
    sub(to, aim, k.pos);
    cross(right, k.fwd, k.up);
    const angle = Math.atan2(dot(to, right), dot(to, k.fwd));
    let tightest = 0;
    for (let ahead = 0; ahead < 12 + v * 1.3; ahead += 4) {
      const at = on && s + ahead > br.length ? br.length : s + ahead;
      tightest = Math.max(tightest, Math.abs(track.frameAt(on, at, frame).curvature));
    }
    const radius = 1 / Math.max(tightest, 1e-4);
    const limit = ((1.9 * radius) / (1 + radius / 63)) * cornerSpeed;
    out.steer = Math.max(-1, Math.min(1, angle * 2.5));
    out.throttle = v > limit ? 0 : 1;
    out.brake = v > limit * 1.08 ? 1 : 0;
    out.drift = false;
    out.item = false;
    out.lookBack = false;
  };
}

const padlessRuntimes = new Map<TrackId, TrackRuntime>();

function padless(id: TrackId): TrackRuntime {
  let rt = padlessRuntimes.get(id);
  if (!rt) {
    const def = TRACK_DEFS[id];
    rt = buildTrack({ ...def, features: def.features.filter((f) => f.type !== 'boostPad') });
    padlessRuntimes.set(id, rt);
  }
  return rt;
}

export interface RouteTiming {
  time: number;
  falls: number;
  wallHits: number;
  usedBranch: boolean;
}

/**
 * Times one pass from 60 m before a branch leaves the main road to 40 m after it rejoins, arriving
 * at the class top speed. `delay` seconds are run off first (to meet a gate at another phase);
 * `boost` fires a turbo 12 m before the junction.
 */
export function timeRoute(
  id: TrackId,
  ribbon: number,
  options: {
    delay?: number;
    boost?: boolean;
    speed?: SpeedClass;
    pilot?: PilotId;
    lane?: number;
    driver?: Driver;
    /** Race on a copy of the track without its boost pads. */
    noPads?: boolean;
  } = {},
): RouteTiming {
  const track = options.noPads ? padless(id) : trackOf(id);
  const br = track.ribbons[1]!;
  const world = makeWorld(track, { karts: 1, speed: options.speed ?? 'race', pilots: [options.pilot ?? 'nova'] });
  skipCountdown(world);
  for (let i = 0; i < seconds(options.delay ?? 0); i++) world.step();
  world.drainEvents();
  const L = track.length;
  const from = (br.mainFrom - 60 + L) % L;
  const top = TOP_SPEED[options.speed ?? 'race'];
  const k = placeKart(world, 0, { s: from, d: options.lane ?? 0, speed: top });
  k.lastSafe.ribbon = 0;
  k.lastSafe.s = from;
  k.lastSafe.d = 0;
  const drive = options.driver ?? routeDriver(ribbon);
  const out = input();
  const res: RouteTiming = { time: NaN, falls: 0, wallHits: 0, usedBranch: false };
  let boosted = false;
  for (let i = 0; i < seconds(40); i++) {
    const ms = track.mainS(k.at.ribbon, k.at.s);
    let past = ms - br.mainTo;
    if (past < -L / 2) past += L;
    if (past > L / 2) past -= L;
    if (k.at.ribbon === 0 && past >= 40 && past < 120) {
      res.time = i / 60;
      break;
    }
    if (k.at.ribbon !== 0) res.usedBranch = true;
    drive(world, 0, out);
    let before = ms - br.mainFrom;
    if (before < -L / 2) before += L;
    if (options.boost && !boosted && before > -12 && before < 0) {
      boosted = true;
      k.boostMul = 1.3;
      k.boostT = 1.8;
    }
    world.setInput(0, out);
    world.step();
    for (const e of world.drainEvents()) {
      if (e.type === 'fall') res.falls++;
      else if (e.type === 'wallHit') res.wallHits++;
    }
  }
  return res;
}

// ---- a first-time player -------------------------------------------------------------------------

/**
 * A stand-in for someone on their first lap: brakes early, steers a quarter of a second late,
 * wanders across the road, never drifts and notices hazards late.
 */
export function noviceDriver(seed = 1, cornerSpeed = 0.8): Driver {
  const late: number[] = [];
  let t = 0;
  return (world, kart, out) => {
    t += 1 / 60;
    const wander = 2.2 * Math.sin(t * 1.9 + seed) + 1.1 * Math.sin(t * 4.3 + seed * 2.7);
    botInput(world, kart, out, { cornerSpeed, lane: laneFor(world, kart, 0.9, wander) });
    late.push(out.steer);
    if (late.length > 15) out.steer = late.shift()!;
    else out.steer = 0;
  };
}

// ---- falling off ---------------------------------------------------------------------------------

export interface EdgeFall {
  fell: boolean;
  /** Where the rescue set the kart down. */
  ribbon: number;
  s: number;
  d: number;
  /** Cosine between the kart's nose and the road direction when it is handed back. */
  facing: number;
  /** Seconds lost against driving the same stretch without falling. */
  lost: number;
  /** Distance to the nearest hazard when handed back. */
  hazard: number;
}

function stretchTime(id: TrackId, from: number, fallAt: { d: number; angle: number } | null): { time: number; fall: EdgeFall } {
  const track = trackOf(id);
  const world = makeWorld(track, { karts: 1, speed: 'race' });
  skipCountdown(world);
  const k = placeKart(world, 0, { s: from, d: 0, speed: 20 });
  k.lastSafe.ribbon = 0;
  k.lastSafe.s = from;
  k.lastSafe.d = 0;
  const out = input();
  const fall: EdgeFall = { fell: false, ribbon: 0, s: NaN, d: NaN, facing: NaN, lost: NaN, hazard: Infinity };
  const L = track.length;
  let pushed = fallAt === null;
  let time = NaN;
  for (let i = 0; i < seconds(25); i++) {
    let gone = track.mainS(k.at.ribbon, k.at.s) - from;
    if (gone < -L / 2) gone += L;
    if (gone > 90 && k.grounded) {
      time = i / 60;
      break;
    }
    sensibleDriver()(world, 0, out);
    if (!pushed && gone >= 12 && fallAt) {
      // a shove: the kart suddenly finds itself by the edge, pointing out
      pushed = true;
      const here = k.at.s;
      placeKart(world, 0, { s: here, d: fallAt.d, angle: fallAt.angle, speed: 16 });
    }
    if (pushed && !fall.fell && fallAt) {
      out.steer = 0;
      out.throttle = 1;
      out.brake = 0;
    }
    world.setInput(0, out);
    const carried = k.respawnT > 0;
    world.step();
    for (const e of world.drainEvents()) if (e.type === 'fall') fall.fell = true;
    if (carried && k.respawnT <= 0 && Number.isNaN(fall.s)) {
      fall.ribbon = k.at.ribbon;
      fall.s = k.at.s;
      fall.d = k.at.d;
      const f = track.frameAt(k.at.ribbon, k.at.s, frame);
      fall.facing = dot(k.fwd, f.t);
      for (const feat of track.features) {
        if (feat.type === 'boostPad' || feat.ribbon !== k.at.ribbon) continue;
        fall.hazard = Math.min(fall.hazard, Math.abs(feat.s - k.at.s));
      }
    }
  }
  return { time, fall };
}

/**
 * Shoves a kart off the road 12 m after `from` on the given side (`wrongWay`: while pointing
 * back up the track) and reports where the rescue put it and what the fall cost.
 */
export function edgeFall(id: TrackId, from: number, side: -1 | 1, wrongWay = false): EdgeFall {
  const track = trackOf(id);
  const half = track.frameAt(0, from + 12, frame).halfWidth;
  const clean = stretchTime(id, from, null);
  const angle = wrongWay ? Math.PI - side * 0.6 : side * 0.6;
  const run = stretchTime(id, from, { d: side * (half - 1.5), angle });
  run.fall.lost = run.time - clean.time;
  return run.fall;
}
