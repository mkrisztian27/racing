import { describe, expect, it } from 'vitest';
import { neutralInput } from '@/core/input';
import { GamepadSource, PAD, readPad, neutralPad, shapeStick, type PadLike } from '@/input/gamepad';
import { KeyboardState, STEER_RAMP_S, keyAction } from '@/input/keyboard';
import { MIN_PRESS_S, PressLatch } from '@/input/latch';
import { applyAutoAccel, strongest } from '@/input/merge';

function pad(buttons: Partial<Record<number, number>> = {}, axes: number[] = [0, 0, 0, 0]): PadLike {
  return {
    axes,
    connected: true,
    buttons: Array.from({ length: 17 }, (_, i) => {
      const value = buttons[i] ?? 0;
      return { pressed: value > 0.5, value };
    }),
  };
}

describe('keyboard bindings', () => {
  it('binds both key sets by physical key', () => {
    expect(keyAction('ArrowLeft', 'ArrowLeft')).toBe('left');
    expect(keyAction('KeyA', 'q')).toBe('left'); // AZERTY: the key in the A position types q
    expect(keyAction('KeyD', 'd')).toBe('right');
    expect(keyAction('ArrowUp', '')).toBe('accel');
    expect(keyAction('KeyW', 'w')).toBe('accel');
    expect(keyAction('KeyS', 's')).toBe('brake');
    expect(keyAction('ShiftRight', 'Shift')).toBe('drift');
    expect(keyAction('Space', ' ')).toBe('drift');
    expect(keyAction('KeyE', 'e')).toBe('item');
    expect(keyAction('Enter', 'Enter')).toBe('item');
    expect(keyAction('KeyQ', 'q')).toBe('lookBack');
    expect(keyAction('Escape', 'Escape')).toBe('pause');
    expect(keyAction('KeyP', 'p')).toBe('pause');
  });

  it('never binds Ctrl', () => {
    expect(keyAction('ControlLeft', 'Control')).toBeNull();
    expect(keyAction('ControlRight', 'Control')).toBeNull();
    expect(keyAction('', 'Control')).toBeNull();
  });

  it('falls back to the key name when the code is empty', () => {
    expect(keyAction('', 'A')).toBe('left');
    expect(keyAction('', 'ArrowRight')).toBe('right');
    expect(keyAction('', ' ')).toBe('drift');
    expect(keyAction('', 'Shift')).toBe('drift');
    expect(keyAction('', 'Enter')).toBe('item');
    expect(keyAction('', 'x')).toBeNull();
  });
});

describe('keyboard state', () => {
  it('ramps the steering to full lock in 0.2 s', () => {
    const keys = new KeyboardState();
    const out = neutralInput();
    keys.press('ArrowRight', 'ArrowRight');
    keys.read(out, STEER_RAMP_S / 4);
    expect(out.steer).toBeCloseTo(0.25, 5);
    keys.read(out, STEER_RAMP_S / 4);
    expect(out.steer).toBeCloseTo(0.5, 5);
    keys.read(out, STEER_RAMP_S);
    expect(out.steer).toBe(1);
  });

  it('steers only gently on a short tap and centres quickly afterwards', () => {
    const keys = new KeyboardState();
    const out = neutralInput();
    keys.press('KeyA', 'a');
    keys.read(out, 1 / 60);
    keys.read(out, 1 / 60);
    expect(out.steer).toBeLessThan(0);
    expect(out.steer).toBeGreaterThan(-0.2);
    keys.release('KeyA', 'a');
    for (let i = 0; i < 6; i++) keys.read(out, 1 / 60);
    expect(out.steer).toBe(0);
  });

  it('starts from the centre when the direction flips', () => {
    const keys = new KeyboardState();
    const out = neutralInput();
    keys.press('ArrowLeft', '');
    keys.read(out, 1);
    expect(out.steer).toBe(-1);
    keys.release('ArrowLeft', '');
    keys.press('ArrowRight', '');
    keys.read(out, 0.05);
    expect(out.steer).toBeCloseTo(0.25, 5);
  });

  it('cancels out when both directions are held', () => {
    const keys = new KeyboardState();
    const out = neutralInput();
    keys.press('ArrowLeft', '');
    keys.press('KeyD', 'd');
    keys.read(out, 0.1);
    expect(out.steer).toBe(0);
  });

  it('keeps an action held while either of its keys is down', () => {
    const keys = new KeyboardState();
    const out = neutralInput();
    keys.press('ArrowUp', '');
    keys.press('KeyW', 'w');
    keys.release('ArrowUp', '');
    expect(keys.read(out, 0.016).throttle).toBe(1);
    keys.release('KeyW', 'w');
    expect(keys.read(out, 0.016).throttle).toBe(0);
  });

  it('reads every action and lets go of all of them on blur', () => {
    const keys = new KeyboardState();
    const out = neutralInput();
    for (const code of ['ArrowDown', 'ShiftLeft', 'KeyE', 'KeyQ', 'KeyD']) keys.press(code, '');
    keys.read(out, 1);
    expect(out).toEqual({ steer: 1, throttle: 0, brake: 1, drift: true, item: true, lookBack: true });
    keys.clear();
    keys.read(out, 0.016);
    expect(out).toEqual(neutralInput());
  });

  it('releases a key that was pressed without a code', () => {
    const keys = new KeyboardState();
    const out = neutralInput();
    expect(keys.press('', 'W')).toBe('accel');
    expect(keys.read(out, 0.016).throttle).toBe(1);
    keys.release('', 'w'); // Shift was let go in between: same key, other case
    expect(keys.read(out, 0.016).throttle).toBe(0);
  });

  it('ignores keys that are not bound', () => {
    const keys = new KeyboardState();
    expect(keys.press('ControlLeft', 'Control')).toBeNull();
    expect(keys.press('KeyZ', 'z')).toBeNull();
    expect(keys.read(neutralInput(), 0.1)).toEqual(neutralInput());
  });
});

describe('gamepad', () => {
  it('has a dead zone and reaches full lock at the rim', () => {
    expect(shapeStick(0)).toBe(0);
    expect(shapeStick(0.1)).toBe(0);
    expect(shapeStick(-0.17)).toBe(0);
    expect(shapeStick(1)).toBe(1);
    expect(shapeStick(-1)).toBe(-1);
    expect(shapeStick(NaN)).toBe(0);
  });

  it('curves mildly: half stick gives less than half steering, and it never reverses', () => {
    const half = shapeStick(0.6);
    expect(half).toBeGreaterThan(0.2);
    expect(half).toBeLessThan(0.5);
    let previous = 0;
    for (let x = 0; x <= 1.0001; x += 0.05) {
      const y = shapeStick(x);
      expect(y).toBeGreaterThanOrEqual(previous);
      expect(shapeStick(-x)).toBeCloseTo(-y, 10);
      previous = y;
    }
  });

  it('maps the standard layout', () => {
    const out = neutralPad();
    expect(readPad(pad({ [PAD.A]: 1 }), out).throttle).toBe(1);
    expect(readPad(pad({ [PAD.RT]: 0.6 }), out).throttle).toBeCloseTo(0.6);
    expect(readPad(pad({ [PAD.B]: 1 }), out).brake).toBe(1);
    expect(readPad(pad({ [PAD.LT]: 0.4 }), out).brake).toBeCloseTo(0.4);
    expect(readPad(pad({ [PAD.RB]: 1 }), out).drift).toBe(true);
    expect(readPad(pad({ [PAD.X]: 1 }), out).drift).toBe(true);
    expect(readPad(pad({ [PAD.Y]: 1 }), out).item).toBe(true);
    expect(readPad(pad({ [PAD.LB]: 1 }), out).item).toBe(true);
    expect(readPad(pad({ [PAD.START]: 1 }), out).pause).toBe(true);
    expect(readPad(pad({}, [0.05, 0]), out)).toEqual(neutralPad());
  });

  it('steers with the stick or the d-pad, the d-pad winning', () => {
    const out = neutralPad();
    expect(readPad(pad({}, [1, 0]), out).steer).toBe(1);
    expect(readPad(pad({ [PAD.LEFT]: 1 }), out).steer).toBe(-1);
    expect(readPad(pad({ [PAD.RIGHT]: 1 }, [-1, 0]), out).steer).toBe(1);
  });

  it('copes with a pad that has too few buttons or axes', () => {
    expect(readPad({ axes: [], buttons: [] }, neutralPad())).toEqual(neutralPad());
  });

  it('adopts a pad only after a button press, and fires pause once per press', () => {
    const source = new GamepadSource();
    let pauses = 0;
    const onPause = (): void => void pauses++;
    // A drifting stick alone does not adopt the pad.
    expect(source.poll([pad({}, [0.9, 0])], onPause).steer).toBe(0);
    expect(source.connected).toBe(false);
    expect(source.poll([null, pad({ [PAD.A]: 1 }, [0.9, 0])], onPause).throttle).toBe(1);
    expect(source.connected).toBe(true);
    expect(source.poll([null, pad({}, [1, 0])], onPause).steer).toBe(1);
    source.poll([null, pad({ [PAD.START]: 1 })], onPause);
    source.poll([null, pad({ [PAD.START]: 1 })], onPause);
    expect(pauses).toBe(1);
    source.poll([null, pad({})], onPause);
    source.poll([null, pad({ [PAD.START]: 1 })], onPause);
    expect(pauses).toBe(2);
  });

  it('goes neutral when the pad is unplugged and adopts another on its next press', () => {
    const source = new GamepadSource();
    source.poll([pad({ [PAD.A]: 1 })]);
    expect(source.poll([null]).throttle).toBe(0);
    expect(source.connected).toBe(false);
    expect(source.poll([null, pad({ [PAD.B]: 1 })]).brake).toBe(1);
  });
});

describe('merging', () => {
  it('takes the steering source pushed furthest', () => {
    expect(strongest(0, 0.3, -0.8)).toBe(-0.8);
    expect(strongest(0.2, 0, 0)).toBe(0.2);
    expect(strongest(0, 0, 0)).toBe(0);
    expect(strongest(3)).toBe(1);
  });

  it('holds the throttle with auto-accelerate, and the brake overrides it', () => {
    const state = neutralInput();
    expect(applyAutoAccel(state, true).throttle).toBe(1);
    state.brake = 1;
    expect(applyAutoAccel(state, true).throttle).toBe(0);
    expect(state.brake).toBe(1);
    state.brake = 0;
    state.throttle = 0;
    expect(applyAutoAccel(state, false).throttle).toBe(0);
  });
});

describe('press latch', () => {
  it('keeps a press alive for a minimum time, and for at least one read', () => {
    const latch = new PressLatch<'item' | 'drift'>();
    expect(latch.active('item')).toBe(false);
    latch.press('item');
    expect(latch.active('item')).toBe(true);
    expect(latch.active('drift')).toBe(false);
    latch.advance(MIN_PRESS_S / 2);
    expect(latch.active('item')).toBe(true);
    latch.advance(MIN_PRESS_S / 2 + 1e-9);
    expect(latch.active('item')).toBe(false);
    latch.press('drift');
    latch.advance(10);
    expect(latch.active('drift')).toBe(false);
    latch.press('item');
    latch.clear();
    expect(latch.active('item')).toBe(false);
  });
});
