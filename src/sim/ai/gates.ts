/**
 * Gates as a driver sees them: doors that stand close together count as one, because a kart
 * cannot change halves between them. A group can be driven through only while the same half is
 * open at every door, so the question is always "when is the next such moment, and which half?".
 *
 * Gates are pure functions of race time (core/hazards.ts), so the answer is exact.
 */
import { gateBlockedSide, gateTimeToSwap } from '@/core/hazards';
import type { GateRuntime, TrackRuntime } from '@/core/track';
import { KART } from '../tuning';
import { AI } from '../tuning-ai';

export interface GateGroup {
  ribbon: number;
  /** Place of the first door and distance from it to the last. */
  s: number;
  span: number;
  gates: GateRuntime[];
  /** Road half-width at the doors. */
  halfWidth: number;
  /** Longest period among the doors: how far ahead it is worth looking for an opening. */
  period: number;
}

/** Doors closer together than this are passed in one go. */
const GROUP_GAP = 8;
const SCAN_STEP = 0.05;

const cache = new WeakMap<TrackRuntime, GateGroup[]>();

export function gateGroups(track: TrackRuntime): readonly GateGroup[] {
  let groups = cache.get(track);
  if (groups) return groups;
  groups = [];
  const gates = track.features
    .filter((f): f is GateRuntime => f.type === 'gate')
    .sort((a, b) => a.ribbon - b.ribbon || a.s - b.s);
  for (const g of gates) {
    const last = groups[groups.length - 1];
    if (last && last.ribbon === g.ribbon && g.s - (last.s + last.span) <= GROUP_GAP) {
      last.gates.push(g);
      last.span = g.s - last.s;
      last.period = Math.max(last.period, g.period);
    } else {
      const rb = track.ribbons[g.ribbon]!;
      const i = Math.min(rb.n - 1, Math.max(0, Math.round(g.s / rb.step)));
      groups.push({
        ribbon: g.ribbon,
        s: g.s,
        span: 0,
        gates: [g],
        halfWidth: rb.halfWidth[i]!,
        period: g.period,
      });
    }
  }
  cache.set(track, groups);
  return groups;
}

/** The half that stays open at every door from t0 to t1: -1 left, +1 right, 0 if there is none. */
export function openSide(group: GateGroup, t0: number, t1: number): -1 | 0 | 1 {
  let blocked = 0;
  for (const g of group.gates) {
    const b = gateBlockedSide(g, t0);
    if (blocked !== 0 && b !== blocked) return 0;
    if (gateTimeToSwap(g, t0) <= t1 - t0) return 0;
    blocked = b;
  }
  return blocked === 0 ? 0 : blocked < 0 ? 1 : -1;
}

export interface GateWindow {
  /** Race time at which to reach the first door, and the half to be in. side 0 = none found. */
  time: number;
  side: -1 | 0 | 1;
}

/**
 * The first moment from `earliest` on at which a kart can reach the first door and get through
 * in the half `want` (0 = either): that half must be open from `before` seconds ahead of that
 * moment to `after` seconds past it.
 */
export function nextWindow(
  group: GateGroup,
  earliest: number,
  before: number,
  after: number,
  want: -1 | 0 | 1,
  out: GateWindow,
): GateWindow {
  const end = earliest + group.period + SCAN_STEP;
  for (let t = earliest; t <= end; t += SCAN_STEP) {
    const side = openSide(group, t - before, t + after);
    if (side !== 0 && (want === 0 || side === want)) {
      out.time = t;
      out.side = side;
      return out;
    }
  }
  out.time = earliest;
  out.side = 0;
  return out;
}

/** How far before and after a door's own place a kart's centre is still in its way. */
export const GATE_REACH = 0.5 + KART.radius;

/** Seconds to cover `dist` from speed v0 with the pedal down, for a kart that cruises at `cruise`. */
export function timeToCover(dist: number, v0: number, cruise: number): number {
  if (dist <= 0) return 0;
  if (v0 >= cruise - 0.5) return dist / Math.max(v0, 1);
  // The kart closes on its top speed exponentially (KART.accelGain), so it loses a fixed distance to it.
  let t = dist / cruise;
  for (let i = 0; i < 3; i++)
    t = (dist + ((cruise - v0) * (1 - Math.exp(-KART.accelGain * t))) / KART.accelGain) / cruise;
  return t;
}

export interface GatePlan extends GateWindow {
  /** Seconds the kart has to lose on the way so that it arrives as the doors open (0 = none). */
  delay: number;
  /** Seconds to the first door with the pedal down. */
  eta: number;
}

const other: GateWindow = { time: 0, side: 0 };

/**
 * When and in which half a kart `dist` metres short of a group's first door should go through.
 * `d` is where the kart is across the road: the half it is in can be used as soon as it opens,
 * the other one only once the kart has had time to get across. `slack` is how well this driver
 * can time itself, seconds.
 */
export function planGate(
  group: GateGroup,
  dist: number,
  d: number,
  speed: number,
  cruise: number,
  now: number,
  slack: number,
  out: GatePlan,
): GatePlan {
  const eta = timeToCover(dist, speed, cruise);
  const margin = slack + AI.gateSlackPerSecond * eta;
  // The speed it will have at the doors (a kart starting from a hold is quick by the time it is there).
  const v = Math.max(9, Math.min(cruise, Math.sqrt(speed * speed + 2 * KART.accel * Math.max(0, dist))));
  const before = GATE_REACH / v + margin;
  const after = (group.span + GATE_REACH) / v + margin;
  const own = d < 0 ? -1 : 1;
  // A slow kart cannot move sideways quickly: it turns its speed, it does not slide. What counts
  // is the speed it will have on the way there, or a kart pulling away would wait for nothing.
  const sideways = Math.min(AI.lateralSpeed, 0.3 * Math.max(speed, dist / Math.max(eta, 0.1), 1));
  // To use the other half it has to get past the end of the barrier, not all the way to its lane.
  const across = (Math.abs(d) + KART.radius + 0.5) / sideways;
  nextWindow(group, now + eta, before, after, own, out);
  nextWindow(group, now + Math.max(eta, across), before, after, own < 0 ? 1 : -1, other);
  if (other.side !== 0 && (out.side === 0 || other.time < out.time - 0.05)) {
    out.time = other.time;
    out.side = other.side;
  }
  out.delay = out.time - (now + eta);
  out.eta = eta;
  return out;
}
