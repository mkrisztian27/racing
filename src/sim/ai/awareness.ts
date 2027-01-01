/**
 * What a driver does about the things in its way: pillars, sweepers, gates, geysers, mines and
 * slower karts. Each becomes a stretch of road width that must not be used when the kart gets
 * there; the driver shifts its line to the nearest free side, or slows down when there is none.
 *
 * Moving hazards are pure functions of race time (core/hazards.ts), so the driver asks where
 * they will be at the moment it arrives, not where they are now.
 */
import { gateBlockedSide, geyserPhase, sweeperActive, sweeperD } from '@/core/hazards';
import { clamp } from '@/core/math';
import type { KartState } from '@/core/sim';
import type { FeatureRuntime } from '@/core/track';
import { KART, TOP_SPEED } from '../tuning';
import { onRunUp } from './jumps';
import { AI, CPU, CPU_RUBBER_BAND, RUBBER_BAND, type CpuProfile } from '../tuning-ai';
import type { World } from '../world';
import { GATE_REACH, gateGroups, planGate, type GatePlan } from './gates';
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
  /** Metres of the wall margin the driver may use for this (hazards only). */
  squeeze: number;
  /** True while the driver is holding back for a gate: standing still now is not being stuck. */
  waiting: boolean;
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
  /** Seconds until the kart reaches it. */
  eta: number;
  /** Where the racing line runs at its place along the road. */
  line: number;
  /** A track hazard or a mine (not another kart): worth using some of the wall margin to get by. */
  hazard: boolean;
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
  eta: 0,
  line: 0,
  hazard: true,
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
  o.eta = 0;
  o.hazard = true;
}

/** Seconds of slack around the predicted arrival: the driver cannot time itself better than this. */
function slack(eta: number): number {
  return 0.22 + 0.12 * eta;
}

function addFeature(
  f: FeatureRuntime,
  dist: number,
  now: number,
  speed: number,
  top: number,
  baked: BakedTrack,
): void {
  // Waiting for a moving hazard means easing off, not stopping: the gap comes round quickly.
  const easeTo = top * AI.hazardEase;
  // With no way past something that will not move: the speed from which the kart can still stop short of it.
  const stopShort = Math.max(6, Math.sqrt(2 * AI.brakeDecel * 0.7 * Math.max(0, dist - 5)));
  const clear = KART.radius + AI.hazardMargin;
  const v = Math.max(speed, 6);
  const eta = Math.max(0, dist) / v;
  const at = now + eta;
  const m = slack(eta);
  switch (f.type) {
    case 'pillar': {
      // A little less than the baked line keeps, so a line that already clears it is left alone.
      const r = f.radius + clear - 0.25;
      push(dist, f.ribbon, f.s, f.d - r, f.d + r, stopShort);
      break;
    }
    case 'sweeper': {
      if (dist < -(f.radius + KART.radius)) break;
      // Where the sweeper can be while the kart is passing it. If that leaves no way past on
      // either side, find the first later moment that does and lift so as to arrive then.
      const rb = baked.ribbons[f.ribbon]!;
      const lo = sampleAt(rb.lo, rb, f.s) - AI.dodgeSqueeze;
      const hi = sampleAt(rb.hi, rb, f.s) + AI.dodgeSqueeze;
      const keep = f.radius + clear;
      const half = AI.sweeperSlack + AI.sweeperSlackPerSecond * eta + f.radius / v;
      let a = Infinity;
      let b = -Infinity;
      let wait = 0;
      for (; wait <= f.period; wait += 0.1) {
        a = Infinity;
        b = -Infinity;
        for (let i = -2; i <= 2; i++) {
          const t = at + wait + (i / 2) * half;
          if (!sweeperActive(f, t)) continue;
          const d = sweeperD(f, t);
          a = Math.min(a, d);
          b = Math.max(b, d);
        }
        if (a > b || a - keep >= lo || b + keep <= hi) break;
      }
      if (a > b) {
        if (wait === 0) break;
        a = f.from < f.to ? f.from : f.to;
        b = f.from < f.to ? f.to : f.from;
      }
      // (Right on top of it there is nothing left to time: get past.)
      if (wait > 0.05 && wait <= f.period && dist > 6)
        timingCap = Math.min(timingCap, Math.max(5, dist / (eta + wait)));
      push(dist, f.ribbon, f.s, a - keep, b + keep, easeTo);
      break;
    }
    case 'gate':
      // Gates are timed as groups: see addGates().
      break;
    case 'geyser': {
      let erupting = false;
      for (let i = -2; i <= 2 && !erupting; i++) {
        erupting = geyserPhase(f, at + (i / 2) * (m + f.radius / v) + 0.05) === 2;
      }
      if (erupting) push(dist, f.ribbon, f.s, f.d - f.radius - clear, f.d + f.radius + clear, easeTo);
      break;
    }
    case 'boostPad':
      break;
  }
}

const gatePlan: GatePlan = { time: 0, side: 0, delay: 0, eta: 0 };
/** Speed limit from timing the gates ahead, m/s (Infinity = none), set by addGates(). */
let gateCap = Infinity;
/** The same for sweepers that leave no way past at the moment the kart would arrive. */
let timingCap = Infinity;
/** Speed limit from keeping a following distance to the kart ahead in the same lane. */
let followCap = Infinity;

/**
 * Gates: be in the half that is open when the kart gets there, and if the doors swap just then,
 * lift now so as to arrive when they have (far cheaper than braking at the door).
 */
function addGates(
  world: World,
  k: KartState,
  mem: AiMemory,
  baked: BakedTrack,
  speed: number,
  top: number,
  level: CpuProfile,
  horizon: number,
): void {
  gateCap = Infinity;
  const groups = gateGroups(world.track);
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi]!;
    const dist = distanceAhead(baked, k.at.ribbon, k.at.s, mem.branch, g.ribbon, g.s);
    if (dist > horizon || dist + g.span < -GATE_REACH - 1) {
      if (mem.gateGroup === gi && dist !== Infinity) mem.gateGroup = -1;
      continue;
    }
    let side: -1 | 0 | 1;
    if (
      mem.gateGroup === gi &&
      mem.gateSide !== 0 &&
      (dist < GATE_REACH + 0.5 || world.time < mem.gateGoUntil)
    ) {
      // On its run at the doors, or between two of them: the half is chosen, no second thoughts.
      side = mem.gateSide;
      // Unless it has ended up nose to a shut door (shoved there, or late): then it sits and
      // waits for it to open, which is sooner than backing out and round.
      for (const gate of g.gates) {
        const d = dist + gate.s - g.s;
        if (d > GATE_REACH + 0.5 || d < GATE_REACH - 0.2) continue;
        if (gateBlockedSide(gate, world.time) * k.at.d > 0.5) {
          gateCap = 0;
          mem.gateGoUntil = 0;
        }
      }
    } else {
      const slack = AI.gateSlack + 0.5 * level.reaction;
      planGate(g, dist, k.at.d, speed, top * Math.min(1, level.speed), world.time, slack, gatePlan);
      side = gatePlan.side;
      mem.gateGroup = gi;
      mem.gateSide = side;
      if (side === 0) gateCap = Math.min(gateCap, dist > GATE_REACH + AI.gateHold ? 8 : 0);
      else if (gatePlan.delay <= 0.03) {
        if (gatePlan.eta < AI.gateCommit) mem.gateGoUntil = world.time + gatePlan.eta + 0.3;
      } else {
        // Hold a steady speed that gets there on time; close to a door that is still shut, stop.
        gateCap = Math.min(
          gateCap,
          dist < GATE_REACH + AI.gateHold && gatePlan.delay > 0.15 ? 0 : dist / (gatePlan.time - world.time),
        );
      }
    }
    // Aim well into the open half, not along the end of the barrier; in a narrow tube, its middle.
    const room = Math.min(KART.radius + AI.hazardMargin + AI.gateClear, g.halfWidth / 2);
    // Already clear of the barrier's end, the kart goes through where it is: the lane is only the
    // aim. Still in the shut half, it must slow enough to get across first.
    const stopShort =
      side * k.at.d >= KART.radius + 0.3
        ? Infinity
        : Math.max(0, Math.sqrt(2 * AI.brakeDecel * 0.7 * Math.max(0, dist - 5)));
    for (const gate of g.gates) {
      const d = dist + gate.s - g.s;
      if (side > 0) push(d, g.ribbon, gate.s, -Infinity, room, stopShort);
      else if (side < 0) push(d, g.ribbon, gate.s, -room, Infinity, stopShort);
      else push(d, g.ribbon, gate.s, -Infinity, Infinity, stopShort, mem.offset);
      pool[count - 1]!.eta = Math.max(0, d) / Math.max(speed, 6);
    }
  }
}

function collect(
  world: World,
  k: KartState,
  mem: AiMemory,
  baked: BakedTrack,
  speed: number,
  level: CpuProfile,
): void {
  count = 0;
  timingCap = Infinity;
  followCap = Infinity;
  const top = TOP_SPEED[world.setup.speed] * k.mods.topSpeed;
  const { ribbon, s } = k.at;
  const horizon = AI.horizonBase + AI.horizonTime * speed;
  const behind = -4;
  addGates(world, k, mem, baked, speed, top, level, Math.max(horizon, top * 3));
  for (const f of world.track.features) {
    if (f.type === 'boostPad' || f.type === 'gate') continue;
    const dist = distanceAhead(baked, ribbon, s, mem.branch, f.ribbon, f.s);
    if (dist < behind || dist > horizon) continue;
    const before = count;
    addFeature(f, dist, world.time, speed, top, baked);
    if (count > before) pool[before]!.eta = Math.max(0, dist) / Math.max(speed, 6);
  }
  for (const e of world.entities) {
    if (e.kind !== 'mine') continue;
    const dist = distanceAhead(baked, ribbon, s, mem.branch, e.at.ribbon, e.at.s);
    if (dist < behind || dist > horizon) continue;
    const r = e.radius + KART.radius + AI.hazardMargin * 0.6;
    push(dist, e.at.ribbon, e.at.s, e.at.d - r, e.at.d + r, top * AI.hazardEase);
    pool[count - 1]!.eta = Math.max(0, dist) / Math.max(speed, 6);
  }
  const L = world.track.length;
  for (const o of world.karts) {
    if (o === k || o.at.ribbon !== ribbon || o.respawnT > 0) continue;
    const dist = ribbon === 0 ? signedDistance(s, o.at.s, L) : o.at.s - s;
    // Following distance: behind a kart in the same lane, close the gap no faster than it can
    // be braked away. Out of its lane (passing) the rule lets go.
    if (dist > 0 && dist < AI.followRange && Math.abs(o.at.d - k.at.d) < AI.followWidth) {
      const gap = dist - 2 * KART.radius;
      const cap = Math.max(0, o.speed) + (gap - AI.followGap) / AI.followTime;
      followCap = Math.min(followCap, Math.max(AI.followCrawl, cap));
    }
    if (dist <= AI.besideFront && dist >= -AI.besideBack) {
      // Alongside: keep a door's width apart without giving up the line altogether.
      push(dist, ribbon, o.at.s, o.at.d - AI.passGap, o.at.d + AI.passGap, Infinity);
      pool[count - 1]!.hazard = false;
      continue;
    }
    const closing = speed - o.speed;
    // A slow or stopped kart needs room to go round: look further the faster the gap closes.
    if (dist < 0 || closing < 0.8 || dist > Math.max(AI.passRange, closing * AI.passTime)) continue;
    push(dist, ribbon, o.at.s, o.at.d - AI.passGap, o.at.d + AI.passGap, Math.max(4, o.speed - 0.5));
    pool[count - 1]!.eta = Math.max(0, dist - 2 * KART.radius) / closing;
    pool[count - 1]!.hazard = false;
  }
}

/**
 * True when holding `shift` from the racing line (to get past `self`) would run the kart into
 * another obstacle: any hazard in view, or another kart on the way there or just beyond.
 */
function clashes(self: Obstacle, shift: number): boolean {
  for (let i = 0; i < count; i++) {
    const o = pool[i]!;
    if (o === self) continue;
    // Round a hazard, squeezing in beside another kart beats stopping for it.
    if (self.hazard ? !o.hazard || o.dist > self.dist + 8 : !o.hazard && o.dist > self.dist + 8) continue;
    const d = o.line + shift;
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
  out.busy = false;
  out.squeeze = 0;
  collect(world, k, mem, baked, speed, CPU[world.setup.cpu]);
  out.speedCap = gateCap;
  out.waiting = gateCap < 3;
  avoid(world, k, mem, baked, speed, baseShift, out);
  if (onRunUp(world.track, k.at.ribbon, k.at.s)) out.speedCap = gateCap;
  else out.speedCap = Math.min(out.speedCap, gateCap, timingCap, followCap);
  return out;
}

function avoid(
  world: World,
  k: KartState,
  mem: AiMemory,
  baked: BakedTrack,
  speed: number,
  baseShift: number,
  out: Plan,
): void {

  // The nearest obstacle that the planned line (or the kart on its way there) runs into decides,
  // except that a hazard about to be reached outranks any kart.
  let hazard: Obstacle | undefined;
  let rival: Obstacle | undefined;
  for (let i = 0; i < count; i++) {
    const o = pool[i]!;
    const rb = baked.ribbons[o.ribbon]!;
    o.line = sampleAt(rb.d, rb, o.s);
    const best = o.hazard ? hazard : rival;
    if (best && o.dist >= best.dist) continue;
    const want = clamp(o.line + baseShift, sampleAt(rb.lo, rb, o.s), sampleAt(rb.hi, rb, o.s));
    if (want <= o.a || want >= o.b) {
      // The line is clear of it. The kart itself may not be: is there time to get across?
      const here = k.at.d;
      if (here <= o.a || here >= o.b) continue;
      const across = want <= o.a ? here - o.a : o.b - here;
      if (across / AI.lateralSpeed < o.eta - 0.1) continue;
    }
    if (o.hazard) hazard = o;
    else rival = o;
  }
  const nearest =
    hazard && (!rival || hazard.eta < AI.hazardFirst || hazard.dist <= rival.dist) ? hazard : rival;
  if (!nearest) {
    if (world.time >= mem.avoidUntil) mem.avoidSide = 0;
    return;
  }
  const rbNear = baked.ribbons[nearest.ribbon]!;
  const lineD = nearest.line;
  const lo = sampleAt(rbNear.lo, rbNear, nearest.s);
  const hi = sampleAt(rbNear.hi, rbNear, nearest.s);
  out.busy = true;
  const o = nearest;
  const squeeze = o.hazard ? AI.dodgeSqueeze : 0.3;
  out.squeeze = o.hazard ? AI.dodgeSqueeze : 0;
  const leftOk = o.a >= lo - squeeze && !clashes(o, o.a - lineD);
  const rightOk = o.b <= hi + squeeze && !clashes(o, o.b - lineD);
  let side: -1 | 0 | 1 = 0;
  if (leftOk && rightOk) {
    // Keep a choice once made; otherwise go round on the side the kart is already nearer to.
    // Something already alongside is passed on the side the kart is on, whatever was planned.
    if (mem.avoidSide !== 0 && world.time < mem.avoidUntil && o.dist > 6) side = mem.avoidSide;
    else side = Math.abs(k.at.d - o.a) <= Math.abs(k.at.d - o.b) ? -1 : 1;
  } else if (leftOk) side = -1;
  else if (rightOk) side = 1;

  if (side === 0) {
    out.speedCap = o.slowTo;
    // No room round another kart: stay on the line and sit behind it.
    if (!o.hazard) return;
    // Still drift toward the side with more room, ready for when it opens.
    const roomLeft = o.a - lo;
    const roomRight = hi - o.b;
    if (!Number.isNaN(o.waitAt)) out.shift = clamp(o.waitAt, lo, hi) - lineD;
    else if (Number.isFinite(roomLeft) && Number.isFinite(roomRight))
      out.shift = clamp(roomLeft > roomRight ? o.a : o.b, lo, hi) - lineD;
    return;
  }
  mem.avoidSide = side;
  mem.avoidUntil = world.time + 0.8;
  const target = clamp(side < 0 ? o.a : o.b, lo - out.squeeze, hi + out.squeeze);
  out.shift = target - lineD;
  const eta = Math.max(0, o.dist) / Math.max(speed, 6);
  out.rate = Math.max(AI.offsetRate, Math.abs(out.shift - mem.offset) / Math.max(0.15, eta - 0.35));
  // Not going to make it sideways in time: lift until the gap is reachable.
  const reach = Math.abs(target - k.at.d) / AI.lateralSpeed;
  if (reach > eta + 0.1 && Number.isFinite(o.slowTo)) out.speedCap = Math.max(o.slowTo, o.dist / reach);
  return;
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
