/** Builds the per-frame HUD data from the World (design §5.3). Pure: no DOM, runs in Node. */
import type { HudFrame, MinimapDot, StandingRow } from '@/core/app';
import { clamp01, distance } from '@/core/math';
import type { IWorld, KartState, SimEvent } from '@/core/sim';
import { Item } from '@/core/types';
import { COUNTDOWN, RACE, TOP_SPEED } from '@/sim/tuning';

export function makeHudFrame(): HudFrame {
  return {
    countdown: null,
    rank: 0,
    total: 0,
    lap: 1,
    laps: 1,
    time: 0,
    lastLap: 0,
    bestLap: 0,
    item: Item.None,
    itemCount: 0,
    rolling: false,
    speed: 0,
    topSpeed: 1,
    boosting: false,
    driftTier: 0,
    wrongWay: false,
    warning: 'none',
    warningLevel: 0,
    finalLap: false,
    finished: false,
    spectating: false,
    hostSilent: false,
    endsIn: null,
    track: null,
    dots: [],
    standings: [],
  };
}

export interface Threat {
  warning: 'none' | 'seeker' | 'comet';
  /** 0..1 */
  level: number;
}

/** A Seeker further away than this shows as a warning with level 0. */
const SEEKER_WARN_RANGE = 90;
/** How long a 'targeted' event alone keeps the warning up, when no chasing entity is visible yet. */
const TARGETED_LATCH = 2.5;

/**
 * Tracks what is coming for the local kart. The entities are the truth (a Seeker or a Comet whose
 * target is this kart); the 'targeted' event covers the moment before the entity exists here.
 */
export class ThreatTracker {
  private latched: 'none' | 'seeker' | 'comet' = 'none';
  private latchedUntil = -Infinity;

  reset(): void {
    this.latched = 'none';
    this.latchedUntil = -Infinity;
  }

  onEvents(events: readonly SimEvent[], me: number, raceTime: number): void {
    for (const ev of events) {
      if (ev.type === 'targeted' && ev.kart === me) {
        this.latched = ev.by;
        this.latchedUntil = raceTime + TARGETED_LATCH;
      } else if (ev.type === 'hit' && ev.kart === me && ev.by === this.latched) {
        this.latchedUntil = -Infinity;
      }
    }
  }

  read(world: IWorld, me: number, out: Threat): Threat {
    out.warning = 'none';
    out.level = 0;
    const kart = world.karts[me];
    if (!kart) return out;
    for (const e of world.entities) {
      if (e.target !== me || (e.kind !== 'seeker' && e.kind !== 'comet')) continue;
      const level =
        e.kind === 'seeker'
          ? clamp01(1 - distance(e.pos, kart.pos) / SEEKER_WARN_RANGE)
          : e.ttl > 0
            ? clamp01(e.age / e.ttl)
            : 1;
      if (out.warning === 'none' || level > out.level) {
        out.warning = e.kind;
        out.level = level;
      }
    }
    if (out.warning === 'none' && world.time < this.latchedUntil) {
      out.warning = this.latched;
      out.level = 0.2;
    }
    return out;
  }
}

/** The abandoned-race clock is only worth showing near its end: a slow lap must not look like a threat. */
export const ABANDON_NOTICE = 20;

/**
 * The two clocks that end a race for those still driving (design §6.4), read from what the world
 * shows: the time the others get once the first person has finished (RACE.finishGrace), and the end
 * of a race nobody is driving (every computer driver home, no person on new ground for
 * RACE.abandonTime). The simulation keeps its own books for the second one; this keeps the same
 * books from the outside, frame by frame, so it is an honest estimate rather than the exact tick.
 */
export class EndClock {
  /** The furthest each kart has been seen, and the race time at which it got there. */
  private readonly best: number[] = [];
  private readonly bestAt: number[] = [];

  /** Seconds until the race ends for everyone, or null while no clock is running. */
  read(world: IWorld): number | null {
    const time = world.time;
    let firstFinish = -1;
    let people = 0;
    let stillRacing = 0;
    let computerOut = false;
    let lastGround = 0;
    for (const k of world.karts) {
      const best = this.best[k.id];
      if (best === undefined || k.maxProgress > best + RACE.groundStep || time <= 0) {
        this.best[k.id] = k.maxProgress;
        this.bestAt[k.id] = Math.max(0, time);
      }
      if (k.setup.human) people++;
      if (k.finished) {
        if (k.setup.human && (firstFinish < 0 || k.finishTime < firstFinish)) firstFinish = k.finishTime;
      } else if (k.setup.human) {
        stillRacing++;
        lastGround = Math.max(lastGround, this.bestAt[k.id]!);
      } else {
        computerOut = true;
      }
    }
    if (world.phase !== 'racing') return null;
    let left = Infinity;
    if (firstFinish >= 0) left = firstFinish + RACE.finishGrace - time;
    if (people > 0 && stillRacing > 0 && !computerOut) {
      const abandoned = lastGround + RACE.abandonTime - time;
      if (abandoned <= ABANDON_NOTICE) left = Math.min(left, abandoned);
    }
    return Number.isFinite(left) ? Math.max(0, left) : null;
  }
}

export interface HudContext {
  /** Kart driven (or watched) on this device, -1 for a spectator. */
  myKart: number;
  /** The flyover is still running: the countdown has not started. */
  intro: boolean;
  threat: Threat;
  hostSilent: boolean;
  /** EndClock.read(): seconds until the race ends for everyone still driving, if a clock is running. */
  endsIn?: number | null;
}

const mapPoint: [number, number] = [0, 0];

function countdownNumber(world: IWorld, intro: boolean): number | null {
  if (intro || world.phase === 'over') return null;
  if (world.time < 0) return Math.min(COUNTDOWN, Math.max(1, Math.ceil(-world.time - 1e-6)));
  return world.time < 1 ? 0 : null;
}

function fillDot(dot: MinimapDot, world: IWorld, k: KartState, me: number): void {
  world.track.minimap.project(k.at.ribbon, k.at.s, k.at.d, mapPoint);
  dot.x = mapPoint[0];
  dot.y = mapPoint[1];
  dot.seat = k.setup.seat;
  dot.me = k.id === me;
  dot.human = k.setup.human;
}

function fillRow(row: StandingRow, k: KartState, me: number): void {
  row.name = k.setup.name;
  row.seat = k.setup.seat;
  row.rank = k.rank;
  row.me = k.id === me;
  row.human = k.setup.human;
  row.finished = k.finished;
  row.time = k.finished ? k.finishTime : -1;
}

/**
 * Fills `out` for this frame. The frame and its dot and row objects are reused from call to call
 * (the HUD reads them immediately), so a race allocates nothing per frame here.
 */
export function buildHudFrame(out: HudFrame, world: IWorld, ctx: HudContext): HudFrame {
  const karts = world.karts;
  const order = world.ranking();
  const mine = karts[ctx.myKart];
  // A spectator's lap counter and clock follow the leader.
  const subject = mine ?? karts[order[0] ?? 0];
  const laps = world.setup.laps;

  out.countdown = countdownNumber(world, ctx.intro);
  out.total = karts.length;
  out.laps = laps;
  out.spectating = !mine;
  out.hostSilent = ctx.hostSilent;
  out.track = world.track;
  out.rank = mine ? mine.rank : 0;
  out.lap = subject ? Math.min(laps, Math.max(1, subject.lap)) : 1;
  out.time = mine?.finished ? mine.finishTime : Math.max(0, world.time);
  out.lastLap = subject ? subject.lastLapTime : 0;
  out.bestLap = subject ? subject.bestLapTime : 0;
  out.item = mine ? mine.item : Item.None;
  out.itemCount = mine ? mine.itemCount : 0;
  out.rolling = !!mine && mine.rouletteT > 0;
  out.speed = mine ? Math.abs(mine.speed) : 0;
  out.topSpeed = TOP_SPEED[world.setup.speed] * (mine ? mine.mods.topSpeed : 1);
  out.boosting = !!mine && mine.boostT > 0;
  out.driftTier = mine ? mine.driftTier : 0;
  out.finished = !!mine && mine.finished;
  out.wrongWay = !!mine && mine.wrongWay && !mine.finished && world.phase === 'racing';
  out.warning = out.finished ? 'none' : ctx.threat.warning;
  out.warningLevel = out.finished ? 0 : ctx.threat.level;
  out.endsIn = mine && !mine.finished && world.phase === 'racing' ? (ctx.endsIn ?? null) : null;
  out.finalLap = !!subject && laps > 1 && subject.lap === laps && !subject.finished && world.phase === 'racing';

  out.dots.length = Math.min(out.dots.length, karts.length);
  out.standings.length = Math.min(out.standings.length, karts.length);
  for (let i = 0; i < karts.length; i++) {
    const dot = (out.dots[i] ??= { x: 0, y: 0, seat: 0, me: false, human: false });
    fillDot(dot, world, karts[i]!, ctx.myKart);
    const row = (out.standings[i] ??= { name: '', seat: 0, rank: 0, me: false, human: false, finished: false, time: -1 });
    const k = karts[order[i] ?? i];
    if (k) fillRow(row, k, ctx.myKart);
  }
  return out;
}
