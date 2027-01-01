/**
 * Where the moving hazards are at a given race time. Pure functions of (feature, time) so every
 * device — and the renderer — agrees without any network traffic. Time may be negative (countdown).
 */
import type { GateRuntime, GeyserRuntime, SweeperRuntime } from './track';

function fract(x: number): number {
  return x - Math.floor(x);
}

/** True while a sweeper is on the road (always for 'pingpong'; only during its pass for 'cross'). */
export function sweeperActive(f: SweeperRuntime, time: number): boolean {
  if (f.motion === 'pingpong') return true;
  return fract(time / f.period + f.phase) < f.duty;
}

/** Lateral position (d) of a sweeper's centre. Meaningful only while sweeperActive(). */
export function sweeperD(f: SweeperRuntime, time: number): number {
  const u = fract(time / f.period + f.phase);
  if (f.motion === 'pingpong') {
    const k = 0.5 - 0.5 * Math.cos(u * Math.PI * 2);
    return f.from + (f.to - f.from) * k;
  }
  const k = Math.min(1, u / f.duty);
  return f.from + (f.to - f.from) * k;
}

/** Which half of the road a gate blocks right now: -1 = left half (d < 0), +1 = right half. */
export function gateBlockedSide(f: GateRuntime, time: number): -1 | 1 {
  return fract(time / f.period + f.phase) < 0.5 ? -1 : 1;
}

/** Seconds until the gate swaps sides (for warning lights). */
export function gateTimeToSwap(f: GateRuntime, time: number): number {
  const u = fract(time / f.period + f.phase);
  return (u < 0.5 ? 0.5 - u : 1 - u) * f.period;
}

export const GEYSER_ERUPT_TIME = 0.5;

/** 0 idle, 1 warning, 2 erupting. Each period ends with the warning followed by the eruption. */
export function geyserPhase(f: GeyserRuntime, time: number): 0 | 1 | 2 {
  const t = fract(time / f.period + f.phase) * f.period;
  if (t >= f.period - GEYSER_ERUPT_TIME) return 2;
  if (t >= f.period - GEYSER_ERUPT_TIME - f.warn) return 1;
  return 0;
}
