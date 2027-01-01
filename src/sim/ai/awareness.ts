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
import type { FeatureRuntime, SweeperRuntime } from '@/core/track';
import { HAZARD } from '../hazards/tuning';
import { KART, TOP_SPEED } from '../tuning';
import { onRunUp } from './jumps';
import { AI, CPU_RUBBER_BAND, RUBBER_BAND, type CpuProfile } from '../tuning-ai';
import type { World } from '../world';
import { GATE_REACH, gateGroups, planGate, timeToCover, type GatePlan } from './gates';
import { raceLevel } from './level';
import { sampleAt, signedDistance, type BakedTrack } from './line';
import type { AiMemory } from './memory';
import { distanceAhead } from './route';
import { paceToDoors } from './shortcut';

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
  /**
   * While a track hazard is being avoided: how far away it is, and where the racing line runs at
   * its place (the shift is measured from there, not from the line where the kart is now).
   * aimDist = Infinity otherwise.
   */
  aimDist: number;
  aimLine: number;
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
  /** A gate: the half to be in is known long before the kart gets there, so it is sorted out early. */
  gate: boolean;
  /** Seconds away at which it is dealt with before any kart. */
  first: number;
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
  gate: false,
  first: 0,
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
  o.gate = false;
  o.first = AI.hazardFirst;
}

/** Seconds of slack around the predicted arrival: the driver cannot time itself better than this. */
function slack(eta: number): number {
  return 0.22 + 0.12 * eta;
}

let sweepA = 0;
let sweepB = 0;

/** Sets sweepA..sweepB to where a sweeper's centre can be between the times t0 and t1. */
function sweeperRange(f: SweeperRuntime, t0: number, t1: number): void {
  sweepA = Infinity;
  sweepB = -Infinity;
  for (let i = 0; i <= 6; i++) {
    const ti = t0 + (i / 6) * (t1 - t0);
    if (!sweeperActive(f, ti)) continue;
    const d = sweeperD(f, ti);
    if (d < sweepA) sweepA = d;
    if (d > sweepB) sweepB = d;
  }
}

function addFeature(
  mem: AiMemory,
  index: number,
  f: FeatureRuntime,
  dist: number,
  now: number,
  speed: number,
  top: number,
  baked: BakedTrack,
  here: number,
  cruise: number,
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
      if (dist < -(f.radius + KART.radius)) {
        mem.sweeperSide[index] = 0;
        break;
      }
      // One side of it is picked early and kept (like the half of a gate): the side that is free
      // when the kart gets there, the nearer one if both are. Picking afresh every tick flipped
      // sides on the last metres whenever a change of speed moved the predicted arrival, and
      // drove the kart across the sweeper's path. If the sweeper will be in the way on the chosen
      // side after all, the driver lifts so as to arrive when it has gone.
      const rb = baked.ribbons[f.ribbon]!;
      const lo = sampleAt(rb.lo, rb, f.s) - AI.dodgeSqueeze;
      const hi = sampleAt(rb.hi, rb, f.s) + AI.dodgeSqueeze;
      const keep = f.radius + clear;
      // A kart below its pace gets there sooner than its speed now says (out of the hairpin it
      // doubles its speed on the way): the arrival is timed with the pedal down, and if the
      // driver has to hold back, the speed limit below keeps it to that time.
      const soon = Math.min(eta, timeToCover(Math.max(0, dist), speed, cruise));
      const half = AI.sweeperSlack + AI.sweeperSlackPerSecond * soon + f.radius / v;
      const t0 = now + soon - half;
      const t1 = now + soon + half;
      sweeperRange(f, t0, t1);
      if (sweepA > sweepB) break;
      const middle = (sweepA + sweepB) / 2;
      // How long the kart would have to hold back to pass on each side: until the sweeper has
      // left that side and the kart has had time to get across to it.
      const sideways = Math.min(AI.lateralSpeed, 0.3 * v);
      const waitFor = (side: number): number => {
        for (let w = 0; w <= f.period; w += 0.1) {
          sweeperRange(f, t0 + w, t1 + w);
          const reach = sideways * Math.max(0, soon + w - 0.2);
          if (
            side < 0
              ? sweepA - keep >= lo && here - (sweepA - keep) <= reach
              : sweepB + keep <= hi && sweepB + keep - here <= reach
          )
            return w;
        }
        return Infinity;
      };
      // (what is remembered per sweeper: 0 nothing yet, ±1 the side, ±2 that side for good)
      const known = mem.sweeperSide[index]!;
      let side = known < 0 ? -1 : known > 0 ? 1 : 0;
      const final = known === 2 || known === -2;
      let wait: number;
      if (side === 0) {
        // First sight: the side that is open sooner; the nearer one if there is nothing in it.
        const left = waitFor(-1);
        const right = waitFor(1);
        side = left < right - 0.05 ? -1 : right < left - 0.05 ? 1 : here < middle ? -1 : 1;
        wait = side < 0 ? left : right;
      } else {
        wait = waitFor(side);
        if (wait > 0.05 && (!final || wait > AI.sweeperRethink)) {
          // Afterwards the other side has to be clearly sooner.
          const other = waitFor(-side);
          if (other < wait - 0.4) {
            side = -side;
            wait = other;
          }
        }
      }
      mem.sweeperSide[index] = side * (final || soon <= AI.sweeperCommit ? 2 : 1);
      const held = wait <= f.period ? wait : 0;
      sweeperRange(f, t0 + held, t1 + held);
      // (Right on top of it there is nothing left to time: get past.)
      if (held > 0.05 && dist > f.radius + KART.radius + 1)
        timingCap = Math.min(timingCap, Math.max(AI.sweeperCrawl, dist / (soon + held)));
      if (side < 0) push(dist, f.ribbon, f.s, sweepA - keep, Infinity, easeTo, lo);
      else push(dist, f.ribbon, f.s, -Infinity, sweepB + keep, easeTo, hi);
      pool[count - 1]!.first = AI.sweeperFirst;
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
/** True while the driver is leaning on a shut door to be carried along it to the open half. */
let gateLean = false;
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
  gateLean = false;
  const groups = gateGroups(world.track);
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi]!;
    const dist = distanceAhead(baked, k.at.ribbon, k.at.s, mem.branch, g.ribbon, g.s);
    if (dist > horizon || dist + g.span < -GATE_REACH - 1) {
      if (mem.gateGroup === gi && dist !== Infinity) mem.gateGroup = -1;
      continue;
    }
    let side: -1 | 0 | 1 = 0;
    // Close to a door with the kart's own half shut (late, shoved there, or let down by the pack).
    // A lone door carries a kart that leans on it along to its open half (hazards/solid.ts), so
    // unless it is about to open anyway the driver rolls up to it and lets it: standing still
    // until it opens can take half a cycle. Doors in a row cannot be passed that way: wait.
    const first = g.gates[0]!;
    const own = k.at.d < 0 ? -1 : 1;
    const shut = gateBlockedSide(first, world.time) === own;
    const close = dist < GATE_REACH + AI.gateHold && dist > GATE_REACH - 0.3;
    // (A kart pressing from a standstill touches the door every second tick or so, which is
    // what carries it: it gets along at under half the slide speed.)
    const carried = (Math.abs(k.at.d) + KART.radius) / (HAZARD.slideSpeed * AI.gateLeanShare);
    if (
      close &&
      shut &&
      g.gates.length === 1 &&
      gateTimeToSwap(first, world.time) > carried + AI.gateLeanGain
    ) {
      side = own < 0 ? 1 : -1;
      mem.gateGroup = gi;
      mem.gateSide = side;
      mem.gateGoUntil = 0;
      // Up to the door gently, then the pedal down: the harder it presses the faster it is carried.
      gateCap = Math.min(gateCap, dist > GATE_REACH + 0.15 ? AI.gateLeanSpeed : top);
      gateLean = true;
    } else if (
      mem.gateGroup === gi &&
      mem.gateSide !== 0 &&
      mem.gateSide * k.at.d > 0 &&
      (dist < GATE_REACH + 0.5 || world.time < mem.gateGoUntil)
    ) {
      // On its run at the doors, or between two of them: the half is chosen, no second thoughts.
      // (Only in the half it chose: a kart that never got across, spun on the way or held up,
      // thinks again, or it sits at the wrong door while its own stands open.)
      side = mem.gateSide;
      // Unless it has ended up nose to a shut door: then it waits the moment it takes to open.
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
      const cruise = top * Math.min(1, level.speed);
      const pace = paceToDoors(world, k, mem, g.ribbon, g.s, dist, cruise);
      planGate(
        g,
        dist,
        k.at.d,
        pace < cruise ? Math.min(speed, pace) : speed,
        pace,
        world.time,
        slack,
        gatePlan,
      );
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
      pool[count - 1]!.gate = true;
      pool[count - 1]!.first = AI.gateFirst;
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
  const features = world.track.features;
  for (let i = 0; i < features.length; i++) {
    const f = features[i]!;
    if (f.type === 'boostPad' || f.type === 'gate') continue;
    const dist = distanceAhead(baked, ribbon, s, mem.branch, f.ribbon, f.s);
    if (dist < behind || dist > horizon) {
      if (f.type === 'sweeper') mem.sweeperSide[i] = 0;
      continue;
    }
    const before = count;
    addFeature(mem, i, f, dist, world.time, speed, top, baked, k.at.d, top * Math.min(1, level.speed));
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
  // Where two karts do not fit side by side with room to spare (the Glowmoss canyon, its bridge
  // and hairpins) the drivers go single file: nobody pulls out to pass a kart that is going
  // nearly as fast as the driver would go there alone, and a kart that finds itself alongside
  // another drops in behind it. Passing there put one of the two in the wall most of the time.
  const rbHere = baked.ribbons[ribbon]!;
  const single = sampleAt(rbHere.hi, rbHere, s) - sampleAt(rbHere.lo, rbHere, s) < AI.singleFile;
  for (const o of world.karts) {
    if (o === k || o.at.ribbon !== ribbon || o.respawnT > 0) continue;
    const dist = ribbon === 0 ? signedDistance(s, o.at.s, L) : o.at.s - s;
    const file = single && o.speed > Math.max(AI.singleFileSlow, AI.singleFileShare * mem.ownSpeed);
    // Following distance: behind a kart in the same lane, close the gap no faster than it can
    // be braked away. Out of its lane (passing) the rule lets go.
    if (dist > 0 && dist < AI.followRange && (file || Math.abs(o.at.d - k.at.d) < AI.followWidth)) {
      const gap = dist - 2 * KART.radius;
      const cap = Math.max(0, o.speed) + (gap - AI.followGap) / AI.followTime;
      followCap = Math.min(followCap, Math.max(AI.followCrawl, cap));
    }
    if (file) continue;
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
  out.aimDist = Infinity;
  out.aimLine = 0;
  collect(world, k, mem, baked, speed, raceLevel(world));
  out.speedCap = gateCap;
  out.waiting = gateCap < 3 || gateLean;
  avoid(world, k, mem, baked, speed, baseShift, out);
  if (gateLean || onRunUp(world.track, k.at.ribbon, k.at.s)) out.speedCap = gateCap;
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
    hazard && (!rival || hazard.eta < hazard.first || hazard.dist <= rival.dist) ? hazard : rival;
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
  if (o.hazard) {
    out.aimDist = o.dist;
    out.aimLine = lineD;
  }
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
  let target = clamp(side < 0 ? o.a : o.b, lo - out.squeeze, hi + out.squeeze);
  // A gate just beyond this hazard may want more of the same: go there now, or the kart comes
  // back toward its line between the two and into the shut half (a mine dropped before a gate).
  if (o.hazard) {
    for (let i = 0; i < count; i++) {
      const p = pool[i]!;
      if (p === o || !p.gate || p.dist <= o.dist || p.dist > o.dist + AI.chainReach) continue;
      if (target <= p.a || target >= p.b) continue;
      const further = side < 0 ? p.a : p.b;
      if (further >= lo - out.squeeze && further <= hi + out.squeeze) target = further;
    }
  }
  out.shift = target - lineD;
  const eta = Math.max(0, o.dist) / Math.max(speed, 6);
  out.rate = Math.max(AI.offsetRate, Math.abs(out.shift - mem.offset) / Math.max(0.15, eta - 0.35));
  // Not going to make it sideways in time: lift until the gap is reachable.
  // (At a gate it is enough to be clear of the end of the barrier; the lane beyond is only the aim.)
  const across = o.gate ? Math.max(0, KART.radius + 0.3 - side * k.at.d) : Math.abs(target - k.at.d);
  const reach = across / AI.lateralSpeed;
  if (reach > eta + 0.1 && Number.isFinite(o.slowTo)) out.speedCap = Math.max(o.slowTo, o.dist / reach);
  return;
}

/**
 * Rubber band: a change to the driver's speed share, at most ±CPU_RUBBER_BAND, that keeps it near
 * the people still racing: a driver ahead of every one of them eases off, one behind them all
 * pushes, one between two of them is left alone. Zero without humans and for the first seconds
 * of the race.
 */
export function rubberBand(world: World, k: KartState): number {
  if (world.time < RUBBER_BAND.delay) return 0;
  let first = -Infinity;
  let last = Infinity;
  for (const o of world.karts) {
    if (!o.setup.human || o.finished) continue;
    if (o.progress > first) first = o.progress;
    if (o.progress < last) last = o.progress;
  }
  if (last === Infinity) return 0;
  const gap = k.progress > first ? k.progress - first : k.progress < last ? k.progress - last : 0;
  const t = clamp((Math.abs(gap) - RUBBER_BAND.near) / (RUBBER_BAND.far - RUBBER_BAND.near), 0, 1);
  if (t === 0) return 0;
  return gap > 0 ? -CPU_RUBBER_BAND * t : CPU_RUBBER_BAND * t;
}
