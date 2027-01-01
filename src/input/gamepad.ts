/**
 * Gamepad reading for controllers with the browser's "standard" layout. Free of the DOM: the
 * caller passes in what `navigator.getGamepads()` returned.
 */

/** The parts of a `Gamepad` that are read here. */
export interface PadLike {
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
  readonly connected?: boolean;
}

export interface PadReading {
  steer: number;
  throttle: number;
  brake: number;
  drift: boolean;
  item: boolean;
  /** Start is held (the caller turns this into a press). */
  pause: boolean;
}

/** Button numbers of the standard layout. */
export const PAD = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  START: 9,
  LEFT: 14,
  RIGHT: 15,
} as const;

export const STICK_DEAD_ZONE = 0.18;
/** Above 1: finer control near the centre, full lock still at the rim. */
export const STICK_CURVE = 1.5;
const TRIGGER_DEAD_ZONE = 0.08;

/** Stick position to steering: nothing inside the dead zone, then a mild curve up to full lock. */
export function shapeStick(x: number, deadZone = STICK_DEAD_ZONE, curve = STICK_CURVE): number {
  if (!Number.isFinite(x)) return 0;
  const size = Math.abs(x);
  if (size <= deadZone) return 0;
  const t = Math.min(1, (size - deadZone) / (1 - deadZone));
  return Math.sign(x) * Math.pow(t, curve);
}

function pressed(pad: PadLike, index: number): boolean {
  return pad.buttons[index]?.pressed === true;
}

/** Analogue value of a trigger, 0..1 (a digital trigger gives 0 or 1). */
function trigger(pad: PadLike, index: number): number {
  const button = pad.buttons[index];
  if (!button) return 0;
  // Browsers set `pressed` on an analogue trigger well before it is fully pulled, so the value
  // comes first; `pressed` alone only counts for pads that report no value at all.
  const value = button.value > 0 ? button.value : button.pressed ? 1 : 0;
  return value <= TRIGGER_DEAD_ZONE ? 0 : Math.min(1, value);
}

export function anyButtonPressed(pad: PadLike): boolean {
  return pad.buttons.some((button) => button.pressed);
}

export function readPad(pad: PadLike, out: PadReading): PadReading {
  const dpad = (pressed(pad, PAD.RIGHT) ? 1 : 0) - (pressed(pad, PAD.LEFT) ? 1 : 0);
  out.steer = dpad !== 0 ? dpad : shapeStick(pad.axes[0] ?? 0);
  out.throttle = Math.max(pressed(pad, PAD.A) ? 1 : 0, trigger(pad, PAD.RT));
  out.brake = Math.max(pressed(pad, PAD.B) ? 1 : 0, trigger(pad, PAD.LT));
  out.drift = pressed(pad, PAD.RB) || pressed(pad, PAD.X);
  out.item = pressed(pad, PAD.Y) || pressed(pad, PAD.LB);
  out.pause = pressed(pad, PAD.START);
  return out;
}

export function neutralPad(): PadReading {
  return { steer: 0, throttle: 0, brake: 0, drift: false, item: false, pause: false };
}

/**
 * Chooses which controller drives. Browsers only reveal a pad once a button on it is pressed, and a
 * resting stick or trigger can report noise, so a pad is adopted on its first button press and kept
 * until it disconnects.
 */
export class GamepadSource {
  private active = -1;
  private pauseHeld = false;
  private readonly reading = neutralPad();

  /** True while a controller has been adopted. */
  get connected(): boolean {
    return this.active >= 0;
  }

  /**
   * Reads the adopted pad (adopting one if needed). `onPause` fires once per press of Start.
   * With no pad the reading is neutral.
   */
  poll(pads: readonly (PadLike | null)[], onPause?: () => void): PadReading {
    const current = this.active >= 0 ? pads[this.active] : null;
    if (!current || current.connected === false) {
      this.active = pads.findIndex((pad) => pad !== null && pad.connected !== false && anyButtonPressed(pad));
      this.pauseHeld = false;
    }
    const pad = this.active >= 0 ? pads[this.active] : null;
    if (!pad) {
      this.active = -1;
      return Object.assign(this.reading, neutralPad());
    }
    readPad(pad, this.reading);
    if (this.reading.pause && !this.pauseHeld) onPause?.();
    this.pauseHeld = this.reading.pause;
    return this.reading;
  }
}
