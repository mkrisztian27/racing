/**
 * What a driver does about the things in its way: pillars, sweepers, gates, geysers, mines and
 * slower karts. Each becomes a stretch of road width that must not be used when the kart gets
 * there; the driver shifts its line to the nearest free side, or slows down when there is none.
 *
 * Moving hazards are pure functions of race time (core/hazards.ts), so the driver asks where
 * they will be at the moment it arrives, not where they are now.
 */
import { gateBlockedSide, gateTimeToSwap, geyserPhase, sweeperActive, sweeperD } from '@/core/hazards';
import { clamp } from '@/core/math';
import type { KartState } from '@/core/sim';
import type { FeatureRuntime } from '@/core/track';
import { KART } from '../tuning';
import { AI, CPU_RUBBER_BAND, RUBBER_BAND } from '../tuning-ai';
import type { World } from '../world';
import { sampleAt, signedDistance, type BakedTrack } from './line';
import type { AiMemory } from './memory';
import { distanceAhead } from './route';

export interface Plan {
  /** Sideways shift from the racing line the driver should move to, metres. */
  shift: number;
  /** How fast to get there, m/s sideways. */
  rate: number;
  /** Speed not to exceed, m/s (Infinity = no limit). */
  speedCap: number;
  /** True while something is being avoided (the driver should not start a drift now). */
  busy: boolean;
}

interface Obstacle {
  dist: number;
  ribbon: number;
  s: number;
  /** The kart's centre must stay out of (a, b). */
  a: number;
  b: number;
  /** Speed to drop to when neither side is free. */
  slowTo: number;
  /** Where to wait while neither side is free (NaN = wherever there is more room). */
  waitAt: number;
}

const MAX_OBSTACLES = 24;
const pool: Obstacle[] = Array.from({ length: MAX_OBSTACLES }, () => ({
  dist: 0,
  ribbon: 0,
  s: 0,
  a: 0,
  b: 0,
  slowTo: 0,
  waitAt: NaN,
}));
let count = 0;

function push(
  dist: number,
  ribbon: number,
  s: number,
  a: number,
  b: number,
  slowTo: number,
  waitAt = NaN,
): void {
  if (count >= MAX_OBSTACLES) return;
  const o = pool[count++]!;
  o.dist = dist;
  o.ribbon = ribbon;
  o.s = s;
  o.a = a;
  o.b = b;
  o.slowTo = slowTo;
  o.waitAt = waitAt;
}

/** Seconds of slack around the predicted arrival: the driver cannot time itself better than this. */
function slack(eta: number): number {
  return 0.22 + 0.12 * eta;
}

function addFeature(f: FeatureRuntime, dist: number, now: number, speed: number): void {
  const clear = KART.radius + AI.hazardMargin;
  const v = Math.max(speed, 6);
  const eta = Math.max(0, dist) / v;
  const at = now + eta;
  const m = slack(eta);
  switch (f.type) {
    case 'pillar': {
      // A little less than the baked line keeps, so a line that already clears it is left alone.
      const r = f.radius + clear - 0.25;
      push(dist, f.ribbon, f.s, f.d - r, f.d + r, 8);
      break;
    }
    case 'sweeper': {
      // Everywhere the sweeper can be while the kart may be passing.
      let a = Infinity;
      let b = -Infinity;
      for (let i = -2; i <= 2; i++) {
        const t = at + (i / 2) * (m + f.radius / v);
        if (!sweeperActive(f, t)) continue;
        const d = sweeperD(f, t);
        a = Math.min(a, d);
        b = Math.max(b, d);
      }
      if (a <= b)
        push(dist, f.ribbon, f.s, a - f.radius - clear, b + f.radius + clear, Math.max(6, speed * 0.55));
      break;
    }
    case 'gate': {
      const before = gateBlockedSide(f, at - m);
      const after = gateBlockedSide(f, at + m);
      if (before === after) {
        if (before < 0) push(dist, f.ribbon, f.s, -Infinity, clear, 8);
        else push(dist, f.ribbon, f.s, -clear, Infinity, 8);
      } else {
        // The gate swaps about when the kart would arrive: hold back until it has.
        const untilSwap = gateTimeToSwap(f, at - m) + eta - m;
        const openSide = after < 0 ? 1 : -1;
        push(
          dist,
          f.ribbon,
          f.s,
          -Infinity,
          Infinity,
          clamp(dist / (Math.max(0, untilSwap) + 0.3), 5, Math.max(5, speed)),
          openSide * (clear + 0.6),
        );
      }
      break;
    }
    case 'geyser': {
      let erupting = false;
      for (let i = -2; i <= 2 && !erupting; i++) {
        erupting = geyserPhase(f, at + (i / 2) * (m + f.radius / v) + 0.05) === 2;
      }
      if (erupting)
        push(dist, f.ribbon, f.s, f.d - f.radius - clear, f.d + f.radius + clear, Math.max(6, speed * 0.6));
      break;
    }
    case 'boostPad':
      break;
  }
}

function collect(world: World, k: KartState, mem: AiMemory, baked: BakedTrack, speed: number): void {
  count = 0;
  const { ribbon, s } = k.at;
  const horizon = AI.horizonBase + AI.horizonTime * speed;
  const behind = -4;
  for (const f of world.track.features) {
    if (f.type === 'boostPad') continue;
    const dist = distanceAhead(baked, ribbon, s, mem.branch, f.ribbon, f.s);
    if (dist < behind || dist > horizon) continue;
    addFeature(f, dist, world.time, speed);
  }
  for (const e of world.entities) {
    if (e.kind !== 'mine') continue;
    const dist = distanceAhead(baked, ribbon, s, mem.branch, e.at.ribbon, e.at.s);
    if (dist < behind || dist > horizon) continue;
    const r = e.radius + KART.radius + AI.hazardMargin * 0.6;
    push(dist, e.at.ribbon, e.at.s, e.at.d - r, e.at.d + r, Math.max(6, speed * 0.6));
  }
  const L = world.track.length;
  for (const o of world.karts) {
    if (o === k || o.at.ribbon !== ribbon || o.respawnT > 0) continue;
    const dist = ribbon === 0 ? signedDistance(s, o.at.s, L) : o.at.s - s;
    if (dist <= 2.4 && dist >= -2.4) {
      // Alongside: keep a door's width apart without giving up the line altogether.
      if (Math.abs(o.at.d - k.at.d) < 2.6) push(dist, ribbon, o.at.s, o.at.d - 2.3, o.at.d + 2.3, Infinity);
      continue;
    }
    const closing = speed - o.speed;
    // A slow or stopped kart needs room to go round: look further the faster the gap closes.
    if (dist < 0 || closing < 0.8 || dist > Math.max(AI.passRange, closing * AI.passTime)) continue;
    push(dist, ribbon, o.at.s, o.at.d - AI.passGap, o.at.d + AI.passGap, Math.max(4, o.speed - 0.5));
  }
}

/** True when a kart centred on d would touch any obstacle other than `self` within `reach` metres of it. */
function clashes(self: Obstacle, d: number, reach: number): boolean {
  for (let i = 0; i < count; i++) {
    const o = pool[i]!;
    if (o === self || Math.abs(o.dist - self.dist) > reach) continue;
    if (d > o.a + 0.05 && d < o.b - 0.05) return true;
  }
  return false;
}

/**
 * Decides the sideways shift and speed limit for this tick. `baseShift` is the shift the driver
 * wants anyway (normally 0; a mistake may put it wide).
 */
export function planAround(
  world: World,
  k: KartState,
  mem: AiMemory,
  baked: BakedTrack,
  speed: number,
  baseShift: number,
  out: Plan,
): Plan {
  out.shift = baseShift;
  out.rate = AI.offsetRate;
  out.speedCap = Infinity;
  out.busy = false;
  collect(world, k, mem, baked, speed);

  // The nearest obstacle that the planned line runs into decides.
  let nearest: Obstacle | undefined;
  let lineD = 0;
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < count; i++) {
    const o = pool[i]!;
    if (nearest && o.dist >= nearest.dist) continue;
    const rb = baked.ribbons[o.ribbon]!;
    const line = sampleAt(rb.d, rb, o.s);
    const oLo = sampleAt(rb.lo, rb, o.s);
    const oHi = sampleAt(rb.hi, rb, o.s);
    const want = clamp(line + baseShift, oLo, oHi);
    if (want <= o.a || want >= o.b) continue;
    nearest = o;
    lineD = line;
    lo = oLo;
    hi = oHi;
  }
  if (!nearest) {
    if (world.time >= mem.avoidUntil) mem.avoidSide = 0;
    return out;
  }
  out.busy = true;
  const o = nearest;
  const leftOk = o.a >= lo - 0.3 && !clashes(o, o.a, 8);
  const rightOk = o.b <= hi + 0.3 && !clashes(o, o.b, 8);
  let side: -1 | 0 | 1 = 0;
  if (leftOk && rightOk) {
    // Keep a choice once made; otherwise go round on the side the kart is already nearer to.
    if (mem.avoidSide !== 0 && world.time < mem.avoidUntil) side = mem.avoidSide;
    else side = Math.abs(k.at.d - o.a) <= Math.abs(k.at.d - o.b) ? -1 : 1;
  } else if (leftOk) side = -1;
  else if (rightOk) side = 1;

  if (side === 0) {
    out.speedCap = o.slowTo;
    // Still drift toward the side with more room, ready for when it opens.
    const roomLeft = o.a - lo;
    const roomRight = hi - o.b;
    if (!Number.isNaN(o.waitAt)) out.shift = clamp(o.waitAt, lo, hi) - lineD;
    else if (Number.isFinite(roomLeft) && Number.isFinite(roomRight))
      out.shift = clamp(roomLeft > roomRight ? o.a : o.b, lo, hi) - lineD;
    return out;
  }
  mem.avoidSide = side;
  mem.avoidUntil = world.time + 0.8;
  const target = clamp(side < 0 ? o.a : o.b, lo, hi);
  out.shift = target - lineD;
  const eta = Math.max(0, o.dist) / Math.max(speed, 6);
  out.rate = Math.max(AI.offsetRate, Math.abs(out.shift - mem.offset) / Math.max(0.15, eta - 0.35));
  // Not going to make it sideways in time: lift until the gap is reachable.
  const reach = Math.abs(target - k.at.d) / AI.lateralSpeed;
  if (reach > eta + 0.1 && Number.isFinite(o.slowTo)) out.speedCap = Math.max(o.slowTo, o.dist / reach);
  return out;
}

/**
 * Rubber band: a change to the driver's speed share, at most ±CPU_RUBBER_BAND, that nudges it
 * toward the humans still racing. Zero without humans and for the first seconds of the race.
 */
export function rubberBand(world: World, k: KartState): number {
  if (world.time < RUBBER_BAND.delay) return 0;
  let sum = 0;
  let n = 0;
  for (const o of world.karts) {
    if (!o.setup.human || o.finished) continue;
    sum += o.progress;
    n++;
  }
  if (n === 0) return 0;
  const gap = k.progress - sum / n;
  const t = clamp((Math.abs(gap) - RUBBER_BAND.near) / (RUBBER_BAND.far - RUBBER_BAND.near), 0, 1);
  if (t === 0) return 0;
  return gap > 0 ? -CPU_RUBBER_BAND * t : CPU_RUBBER_BAND * t;
}
