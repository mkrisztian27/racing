/** Combining the input devices into one InputState. Free of the DOM so it runs in tests. */
import type { InputState } from '@/core/input';

/** Of several steering sources, the one pushed furthest wins: whichever device is in use. */
export function strongest(...values: number[]): number {
  let best = 0;
  for (const value of values) if (Math.abs(value) > Math.abs(best)) best = value;
  return Math.max(-1, Math.min(1, best));
}

/**
 * Auto-accelerate: the throttle is held for the player, and braking lets go of it (otherwise the
 * kart would fight its own brake).
 */
export function applyAutoAccel(state: InputState, autoAccel: boolean): InputState {
  if (autoAccel) state.throttle = state.brake > 0 ? 0 : 1;
  return state;
}
