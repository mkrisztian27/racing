/**
 * Race measurements for the computer-driver tests (tests/sim-ai*.test.ts). Not used by the game.
 *
 * Runs a whole race and counts what a player would notice: who finished, falls, stops, wall and
 * hazard contacts, bumps, lap times, what happened to every item, which shortcuts were taken.
 */
import { gateBlockedSide, geyserPhase, sweeperActive, sweeperD } from '@/core/hazards';
import type { InputState } from '@/core/input';
import { neutralInput } from '@/core/input';
import type { KartSetup, RaceSetup } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import { PILOT_IDS, type CpuLevel, type SpeedClass } from '@/core/types';
import { DT, KART, TOP_SPEED } from '../tuning';
import { createWorld, type World } from '../world';

/** Fills `out` with one tick of input for a kart that stands in for a person. */
export type StandIn = (world: World, kartId: number, out: InputState) => void;

export interface RaceOptions {
  cpu: CpuLevel;
  seed: number;
  karts?: number;
  laps?: number;
  speed?: SpeedClass;
  /** Kart ids driven by a stand-in human instead of a computer driver. */
  humans?: Record<number, StandIn>;
  /** Stop when the stand-in humans have finished (the rest are ranked by progress), as the game does. */
  untilHumansFinish?: boolean;
  /** Seconds after which the race is abandoned. */
  timeLimit?: number;
  /** Called after every tick (for probes). */
  each?: (world: World) => void;
}

export interface RaceStats {
  karts: number;
  finished: number;
  /** Kart ids in finishing order (unfinished karts last, by progress). */
  order: number[];
  /** Finish time of the first and the last computer driver, seconds. */
  firstTime: number;
  lastTime: number;
  /** Falls off the track and rescues asked for by a stuck driver. */
  falls: number;
  /** Where each fall happened: ribbon and s, for finding the place. */
  fallPlaces: { ribbon: number; s: number }[];
  /** Times a kart stayed almost stopped for more than 2 s, and the longest such time. */
  longStops: number;
  longestStop: number;
  stopPlaces: { ribbon: number; s: number }[];
  wallHits: number;
  wallPlaces: { ribbon: number; s: number }[];
  /** Times a kart drove into a pillar, a closed gate half, an erupting geyser or a sweeper. */
  hazardTouches: number;
  hazardPlaces: { ribbon: number; s: number }[];
  bumps: number;
  /** Changes of position after the first ten seconds, and slipstream boosts earned. */
  passes: number;
  slipBoosts: number;
  /** Seconds any kart spent pointing the wrong way. */
  wrongWay: number;
  bestLap: number;
  meanLap: number;
  /** Mean over the karts of their best lap. */
  meanBestLap: number;
  laps: number;
  driftStarts: number;
  driftsEnded: number;
  driftsPaid: number;
  /** Per item id: pickups, uses, and the longest time one was held, seconds. */
  got: number[];
  used: number[];
  longestHold: number[];
  /** Times a kart drove onto each branch ribbon (index = ribbon). */
  branchEntries: number[];
  /** Highest speed / the kart's own top speed seen with no boost running or just run. */
  topSpeedShare: number;
}

/** Whether a kart's centre at (ribbon, s, d) is inside a hazard right now, judged from the geometry. */
export function touchingHazard(world: World, ribbon: number, s: number, d: number): boolean {
  const track = world.track;
  for (const f of track.features) {
    if (f.type === 'boostPad' || f.ribbon !== ribbon) continue;
    let ds = s - f.s;
    if (ribbon === 0) {
      if (ds > track.length / 2) ds -= track.length;
      if (ds < -track.length / 2) ds += track.length;
    }
    if (Math.abs(ds) > 6) continue;
    if (f.type === 'pillar' && Math.hypot(ds, d - f.d) < f.radius + KART.radius) return true;
    if (f.type === 'gate' && Math.abs(ds) < 0.5 + KART.radius) {
      if (gateBlockedSide(f, world.time) < 0 ? d < KART.radius : d > -KART.radius) return true;
    }
    if (f.type === 'geyser' && geyserPhase(f, world.time) === 2 && Math.hypot(ds, d - f.d) < f.radius) {
      return true;
    }
    if (
      f.type === 'sweeper' &&
      sweeperActive(f, world.time) &&
      Math.hypot(ds, d - sweeperD(f, world.time)) < f.radius + KART.radius
    ) {
      return true;
    }
  }
  return false;
}

export function raceSetup(track: TrackRuntime, options: RaceOptions): RaceSetup {
  const list: KartSetup[] = [];
  const n = options.karts ?? 8;
  for (let i = 0; i < n; i++) {
    const human = options.humans?.[i] !== undefined;
    list.push({
      id: i,
      seat: i,
      name: `K${i}`,
      pilot: PILOT_IDS[i % PILOT_IDS.length]!,
      human,
      entrant: human ? `p${i}` : `cpu:${i}`,
      upgrades: [],
    });
  }
  return {
    raceId: 1,
    trackId: track.def.id,
    laps: options.laps ?? 3,
    speed: options.speed ?? 'race',
    cpu: options.cpu,
    seed: options.seed,
    karts: list,
  };
}

export function runRace(track: TrackRuntime, options: RaceOptions): RaceStats {
  const setup = raceSetup(track, options);
  const n = setup.karts.length;
  const world = createWorld(setup, track);
  const humans = options.humans ?? {};
  for (const id of Object.keys(humans)) world.setControl(Number(id), 'local');
  const stats: RaceStats = {
    karts: n,
    finished: 0,
    order: [],
    firstTime: 0,
    lastTime: 0,
    falls: 0,
    fallPlaces: [],
    longStops: 0,
    longestStop: 0,
    stopPlaces: [],
    wallHits: 0,
    wallPlaces: [],
    hazardTouches: 0,
    hazardPlaces: [],
    bumps: 0,
    passes: 0,
    slipBoosts: 0,
    wrongWay: 0,
    bestLap: Infinity,
    meanLap: 0,
    meanBestLap: 0,
    laps: 0,
    driftStarts: 0,
    driftsEnded: 0,
    driftsPaid: 0,
    got: new Array<number>(10).fill(0),
    used: new Array<number>(10).fill(0),
    longestHold: new Array<number>(10).fill(0),
    branchEntries: track.ribbons.map(() => 0),
    topSpeedShare: 0,
  };
  const stopped = new Array<number>(n).fill(0);
  const inside = new Array<boolean>(n).fill(false);
  const heldSince = new Array<number>(n).fill(0);
  const heldItem = new Array<number>(n).fill(0);
  const onRibbon = new Array<number>(n).fill(0);
  const sinceBoost = new Array<number>(n).fill(0);
  const inp = neutralInput();
  const vmax = TOP_SPEED[setup.speed];
  let lapSum = 0;
  const limit = (options.timeLimit ?? 300) / DT;
  // A race with people in it ends when they finish; here every kart is driven to the line.
  const humanIds = Object.keys(humans).map(Number);
  const done = (): boolean =>
    humanIds.length > 0 && options.untilHumansFinish
      ? humanIds.every((id) => world.karts[id]!.finished)
      : world.karts.every((k) => k.finished);
  for (let tick = 0; tick < limit && !done(); tick++) {
    for (const id of Object.keys(humans)) {
      const kid = Number(id);
      humans[kid]!(world, kid, inp);
      world.setInput(kid, inp);
    }
    world.step();
    options.each?.(world);
    for (const k of world.karts) {
      if (k.finished) continue;
      const ai = humans[k.id] === undefined;
      if (k.item !== heldItem[k.id]) {
        heldItem[k.id] = k.item;
        heldSince[k.id] = world.time;
      } else if (k.item !== 0 && k.rouletteT <= 0 && ai) {
        stats.longestHold[k.item] = Math.max(stats.longestHold[k.item]!, world.time - heldSince[k.id]!);
      }
      if (!ai) continue;
      if (world.time > 3 && Math.abs(k.speed) < 2 && k.respawnT <= 0) {
        stopped[k.id] = stopped[k.id]! + DT;
        if (stopped[k.id]! > 2 && stopped[k.id]! - DT <= 2) {
          stats.longStops++;
          stats.stopPlaces.push({ ribbon: k.at.ribbon, s: Math.round(k.at.s) });
        }
        stats.longestStop = Math.max(stats.longestStop, stopped[k.id]!);
      } else stopped[k.id] = 0;
      const hit = k.respawnT <= 0 && touchingHazard(world, k.at.ribbon, k.at.s, k.at.d);
      if (hit && !inside[k.id]) {
        stats.hazardTouches++;
        stats.hazardPlaces.push({ ribbon: k.at.ribbon, s: Math.round(k.at.s) });
      }
      inside[k.id] = hit;
      if (k.wrongWay) stats.wrongWay += DT;
      if (k.at.ribbon !== onRibbon[k.id]) {
        onRibbon[k.id] = k.at.ribbon;
        if (k.at.ribbon !== 0 && k.respawnT <= 0) stats.branchEntries[k.at.ribbon]!++;
      }
      sinceBoost[k.id] = k.boostT > 0 || k.warpT > 0 || k.slipT > 0 || !k.grounded ? 0 : sinceBoost[k.id]! + DT;
      if (sinceBoost[k.id]! > 3)
        stats.topSpeedShare = Math.max(stats.topSpeedShare, k.speed / (vmax * k.mods.topSpeed));
    }
    for (const e of world.drainEvents()) {
      if ('kart' in e && humans[e.kart] !== undefined) {
        if (e.type === 'bump') stats.bumps++;
        continue;
      }
      switch (e.type) {
        case 'fall': {
          stats.falls++;
          const k = world.karts[e.kart]!;
          stats.fallPlaces.push({ ribbon: k.at.ribbon, s: Math.round(k.at.s) });
          break;
        }
        case 'wallHit': {
          stats.wallHits++;
          const k = world.karts[e.kart]!;
          stats.wallPlaces.push({ ribbon: k.at.ribbon, s: Math.round(k.at.s) });
          break;
        }
        case 'bump':
          stats.bumps++;
          break;
        case 'rankChange':
          if (world.time > 10 && e.to < e.from) stats.passes++;
          break;
        case 'boost':
          if (e.kind === 'slip') stats.slipBoosts++;
          break;
        case 'driftStart':
          stats.driftStarts++;
          break;
        case 'driftEnd':
          stats.driftsEnded++;
          if (e.tier > 0) stats.driftsPaid++;
          break;
        case 'itemGot':
          stats.got[e.item]!++;
          break;
        case 'itemUsed':
          stats.used[e.item]!++;
          break;
        case 'lap':
          stats.laps++;
          lapSum += e.lapTime;
          stats.bestLap = Math.min(stats.bestLap, e.lapTime);
          break;
        default:
          break;
      }
    }
  }
  const cpus = world.karts.filter((k) => humans[k.id] === undefined);
  stats.finished = world.karts.filter((k) => k.finished).length;
  stats.order = world.karts
    .slice()
    .sort((a, b) =>
      a.finished && b.finished
        ? a.finishTime - b.finishTime
        : a.finished !== b.finished
          ? a.finished
            ? -1
            : 1
          : b.progress - a.progress,
    )
    .map((k) => k.id);
  const times = cpus.filter((k) => k.finished).map((k) => k.finishTime);
  stats.firstTime = times.length > 0 ? Math.min(...times) : 0;
  stats.lastTime = times.length > 0 ? Math.max(...times) : 0;
  stats.meanLap = stats.laps > 0 ? lapSum / stats.laps : 0;
  stats.meanBestLap = cpus.reduce((sum, k) => sum + k.bestLapTime, 0) / Math.max(1, cpus.length);
  return stats;
}
