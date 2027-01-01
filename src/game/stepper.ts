/**
 * Time alignment between the race clock and the simulation (design §7.3, §9.3, §18.5).
 *
 * The race clock is the host's clock: race time = (hostNow - goAt) / 1000, negative before GO.
 * Each frame the world is stepped in fixed ticks until world.time catches up with it. This file
 * only decides HOW MANY ticks to run and whether the frame is worth drawing.
 */
import { DT } from '@/sim/tuning';

/** Catch-up steps in an ordinary frame: enough for a display running at 12 frames a second. */
export const MAX_STEPS_PER_FRAME = 5;
/** Further behind than this is not a slow frame but a gap (the page was hidden, a late join). */
export const FAR_BEHIND_SECONDS = 0.5;
/** Upper bound on one catch-up burst, so a long gap is worked off over several frames. */
export const MAX_CATCH_UP_STEPS = 600;

export interface StepPlan {
  steps: number;
  /** False while catching up: drawing would only slow the catch-up down. */
  draw: boolean;
}

/** Race time in seconds at host time `hostNowMs` for a race whose GO is at `goAtMs`. */
export function raceTimeAt(hostNowMs: number, goAtMs: number): number {
  return (hostNowMs - goAtMs) / 1000;
}

/**
 * How many fixed ticks to run now. `hidden` lifts the per-frame cap: nothing is being drawn, and
 * the ticks come from a timer that may be late.
 */
export function planSteps(targetTime: number, worldTime: number, hidden: boolean): StepPlan {
  const behind = targetTime - worldTime;
  if (!(behind > 0)) return { steps: 0, draw: !hidden };
  // The small bias keeps a tick that is due "now" from being lost to rounding.
  const due = Math.floor(behind / DT + 1e-6);
  if (hidden) return { steps: Math.min(due, MAX_CATCH_UP_STEPS), draw: false };
  if (behind > FAR_BEHIND_SECONDS) return { steps: Math.min(due, MAX_CATCH_UP_STEPS), draw: false };
  return { steps: Math.min(due, MAX_STEPS_PER_FRAME), draw: true };
}

/** How far the display is between the previous tick and the current one, in [0, 1). */
export function interpolationAlpha(targetTime: number, worldTime: number): number {
  const alpha = (targetTime - worldTime) / DT;
  if (!(alpha > 0)) return 0;
  return alpha >= 1 ? 0.999 : alpha;
}
