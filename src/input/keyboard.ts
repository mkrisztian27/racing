/**
 * Keyboard driving state, free of the DOM so it runs in tests. The caller feeds it key presses and
 * releases (`event.code`, `event.key`) and reads the result once per frame.
 */
import type { InputState } from '@/core/input';
import { PressLatch } from './latch';

export type KeyAction = 'left' | 'right' | 'accel' | 'brake' | 'drift' | 'item' | 'lookBack' | 'pause';

/** Seconds a held steering key takes to reach full lock, so that a tap only nudges the kart. */
export const STEER_RAMP_S = 0.2;
/** Seconds to centre again after letting go: quick, or the kart would keep turning. */
export const STEER_RETURN_S = 0.08;

/** Physical keys (`event.code`): the same place on every keyboard layout. Ctrl is deliberately absent. */
const BY_CODE: Record<string, KeyAction> = {
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowUp: 'accel',
  KeyW: 'accel',
  ArrowDown: 'brake',
  KeyS: 'brake',
  ShiftLeft: 'drift',
  ShiftRight: 'drift',
  Space: 'drift',
  KeyE: 'item',
  Enter: 'item',
  NumpadEnter: 'item',
  KeyQ: 'lookBack',
  Escape: 'pause',
  KeyP: 'pause',
};

/** Fallback on `event.key` (lower-cased) for keyboards that send no `code`, as some Android ones do. */
const BY_KEY: Record<string, KeyAction> = {
  arrowleft: 'left',
  a: 'left',
  arrowright: 'right',
  d: 'right',
  arrowup: 'accel',
  w: 'accel',
  arrowdown: 'brake',
  s: 'brake',
  shift: 'drift',
  ' ': 'drift',
  spacebar: 'drift',
  e: 'item',
  enter: 'item',
  q: 'lookBack',
  escape: 'pause',
  esc: 'pause',
  p: 'pause',
};

/** The action a key is bound to, or null. */
export function keyAction(code: string, key: string): KeyAction | null {
  if (code) return BY_CODE[code] ?? null;
  return BY_KEY[key.toLowerCase()] ?? null;
}

/** One name per physical key, so that two keys bound to the same action are tracked separately. */
function keyId(code: string, key: string): string {
  return code || `key:${key.toLowerCase()}`;
}

export class KeyboardState {
  private readonly held = new Map<string, KeyAction>();
  /** Item and Drift act on the press itself, so a tap shorter than a frame must still be seen. */
  private readonly taps = new PressLatch<KeyAction>();
  private steer = 0;

  /** Records a key going down. Returns its action, or null if the key is not bound. */
  press(code: string, key: string): KeyAction | null {
    const action = keyAction(code, key);
    if (!action) return null;
    const id = keyId(code, key);
    // Key repeat sends more key-downs for a key that is already held: those are not new presses.
    if ((action === 'item' || action === 'drift') && !this.held.has(id)) this.taps.press(action);
    this.held.set(id, action);
    return action;
  }

  release(code: string, key: string): void {
    this.held.delete(keyId(code, key));
  }

  /** Lets go of everything: the window lost focus, so the key-up events will never arrive. */
  clear(): void {
    this.held.clear();
    this.taps.clear();
    this.steer = 0;
  }

  isHeld(action: KeyAction): boolean {
    for (const held of this.held.values()) if (held === action) return true;
    return false;
  }

  /** Writes this frame's keyboard input to `out`. `dt` (seconds) advances the steering ramp. */
  read(out: InputState, dt: number): InputState {
    const target = (this.isHeld('right') ? 1 : 0) - (this.isHeld('left') ? 1 : 0);
    if (target === 0) {
      const step = dt / STEER_RETURN_S;
      this.steer = Math.abs(this.steer) <= step ? 0 : this.steer - Math.sign(this.steer) * step;
    } else {
      // Changing direction starts from the centre: the old lock must not delay the new turn.
      if (this.steer * target < 0) this.steer = 0;
      this.steer = Math.max(-1, Math.min(1, this.steer + target * (dt / STEER_RAMP_S)));
    }
    out.steer = this.steer;
    out.throttle = this.isHeld('accel') ? 1 : 0;
    out.brake = this.isHeld('brake') ? 1 : 0;
    out.drift = this.isHeld('drift') || this.taps.active('drift');
    out.item = this.isHeld('item') || this.taps.active('item');
    out.lookBack = this.isHeld('lookBack');
    this.taps.advance(dt);
    return out;
  }
}
