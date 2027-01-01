/** One frame of driving input, whatever device it came from. Computer drivers produce the same. */
export interface InputState {
  /** -1 = full left, +1 = full right. */
  steer: number;
  /** 0..1 */
  throttle: number;
  /** 0..1 — brakes, then reverses once stopped. */
  brake: number;
  /** Held. Starts a drift when pressed while steering; releasing fires the charged boost. */
  drift: boolean;
  /** Held. The simulation acts on the press edge (use item / stop the roulette). */
  item: boolean;
  lookBack: boolean;
}

export function neutralInput(): InputState {
  return { steer: 0, throttle: 0, brake: 0, drift: false, item: false, lookBack: false };
}

export function copyInput(out: InputState, a: InputState): InputState {
  out.steer = a.steer;
  out.throttle = a.throttle;
  out.brake = a.brake;
  out.drift = a.drift;
  out.item = a.item;
  out.lookBack = a.lookBack;
  return out;
}
