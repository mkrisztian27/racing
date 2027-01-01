/**
 * The input manager as the game uses it (createInput), with a stand-in page: real key events, a fake
 * navigator.getGamepads and a fake motion sensor. What is checked here is how the devices combine.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { neutralInput } from '@/core/input';
import type { InputManager } from '@/core/view';
import { PAD, type PadLike } from '@/input/gamepad';
import { createInput, detectTouch, type TouchAwareInput } from '@/input';

type Listener = (event: Record<string, unknown>) => void;

class FakeTarget {
  private readonly listeners = new Map<string, Set<Listener>>();
  addEventListener(type: string, listener: Listener, options?: { signal?: AbortSignal } | boolean): void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(listener);
    const signal = typeof options === 'object' ? options.signal : undefined;
    signal?.addEventListener('abort', () => set.delete(listener));
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }
  count(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
  fire(type: string, event: Record<string, unknown> = {}): Record<string, unknown> {
    const full = {
      type,
      target: null,
      defaultPrevented: false,
      preventDefault: () => void (full.defaultPrevented = true),
      ...event,
    };
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(full);
    return full;
  }
}

class FakeElement extends FakeTarget {
  className = '';
  tagName = 'DIV';
  isContentEditable = false;
  textContent = '';
  innerHTML = '';
  hidden = false;
  readonly dataset: Record<string, string> = {};
  readonly children: FakeElement[] = [];
  readonly style = { setProperty: () => {}, transform: '', left: '', top: '', width: '', height: '' };
  readonly classList = {
    toggle: (name: string, on?: boolean): void => {
      const names = new Set(this.className.split(' ').filter(Boolean));
      if (on ?? !names.has(name)) names.add(name);
      else names.delete(name);
      this.className = [...names].join(' ');
    },
    contains: (name: string): boolean => this.className.split(' ').includes(name),
  };
  setAttribute(): void {}
  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }
  remove(): void {}
  setPointerCapture(): void {}
  getBoundingClientRect(): {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  } {
    return { left: 0, top: 0, right: 750, bottom: 340, width: 750, height: 340 };
  }
  find(className: string): FakeElement | null {
    if (this.className.split(' ').includes(className)) return this;
    for (const child of this.children) {
      const hit = child.find(className);
      if (hit) return hit;
    }
    return null;
  }
}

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

interface Page {
  window: FakeTarget & Record<string, unknown>;
  document: FakeTarget & Record<string, unknown>;
  root: FakeElement;
  pads: (PadLike | null)[];
  key(type: 'keydown' | 'keyup', code: string, extra?: Record<string, unknown>): Record<string, unknown>;
}

function fakePage(options: { touch: boolean; motion?: 'open' | 'prompt' | 'none' }): Page {
  const window = new FakeTarget() as FakeTarget & Record<string, unknown>;
  const document = new FakeTarget() as FakeTarget & Record<string, unknown>;
  const pads: (PadLike | null)[] = [];
  window.matchMedia = (query: string) => ({
    matches: options.touch && (query.includes('coarse') || query.includes('hover: none')),
  });
  window.devicePixelRatio = 1;
  document.hidden = false;
  document.createElement = () => new FakeElement();
  if (options.motion && options.motion !== 'none') window.DeviceMotionEvent = {};
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  vi.stubGlobal('navigator', { maxTouchPoints: options.touch ? 5 : 0, getGamepads: () => pads });
  vi.stubGlobal('screen', { orientation: { angle: 90 } });
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal(
    'DeviceMotionEvent',
    options.motion === 'prompt'
      ? { requestPermission: () => Promise.reject(new Error('not from a tap')) }
      : undefined,
  );
  return {
    window,
    document,
    root: new FakeElement(),
    pads,
    key: (type, code, extra = {}) =>
      window.fire(type, {
        code,
        key: '',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        repeat: false,
        ...extra,
      }),
  };
}

const FRAME = 1 / 60;
function settle(input: InputManager, frames = 30): ReturnType<typeof neutralInput> {
  const out = neutralInput();
  for (let i = 0; i < frames; i++) input.read(out, FRAME);
  return out;
}

let input: TouchAwareInput | null = null;
beforeEach(() => {
  input = null;
});
afterEach(() => {
  input?.dispose();
  vi.unstubAllGlobals();
});

describe('input manager on a laptop', () => {
  it('drives from the keyboard, and does not accelerate by itself', () => {
    const page = fakePage({ touch: false });
    input = createInput(page.root as unknown as HTMLElement);
    expect(input.isTouch).toBe(false);
    expect(settle(input)).toEqual(neutralInput());
    page.key('keydown', 'ArrowUp');
    page.key('keydown', 'KeyA');
    page.key('keydown', 'Space');
    page.key('keydown', 'KeyE');
    page.key('keydown', 'KeyQ');
    expect(settle(input)).toEqual({
      steer: -1,
      throttle: 1,
      brake: 0,
      drift: true,
      item: true,
      lookBack: true,
    });
    for (const code of ['ArrowUp', 'KeyA', 'Space', 'KeyE', 'KeyQ']) page.key('keyup', code);
    page.key('keydown', 'KeyD');
    page.key('keydown', 'KeyS');
    page.key('keydown', 'ShiftLeft');
    page.key('keydown', 'Enter');
    expect(settle(input)).toEqual({
      steer: 1,
      throttle: 0,
      brake: 1,
      drift: true,
      item: true,
      lookBack: false,
    });
  });

  it('lets go of every key when the window loses focus or the page is hidden', () => {
    const page = fakePage({ touch: false });
    input = createInput(page.root as unknown as HTMLElement);
    page.key('keydown', 'ArrowUp');
    page.key('keydown', 'ArrowRight');
    expect(settle(input).throttle).toBe(1);
    page.window.fire('blur');
    expect(settle(input, 1)).toEqual(neutralInput());
    page.key('keydown', 'ArrowUp');
    page.document.hidden = true;
    page.document.fire('visibilitychange');
    expect(settle(input, 1)).toEqual(neutralInput());
  });

  it('takes the keys for itself only during a race, and never a browser shortcut', () => {
    const page = fakePage({ touch: false });
    input = createInput(page.root as unknown as HTMLElement);
    let pauses = 0;
    input.onPause = () => void pauses++;
    // In the menus Space and the arrows keep their normal meaning.
    expect(page.key('keydown', 'Space').defaultPrevented).toBe(false);
    page.key('keyup', 'Space');
    input.setRaceControlsVisible(true);
    for (const code of ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'KeyQ']) {
      expect(page.key('keydown', code).defaultPrevented, code).toBe(true);
      page.key('keyup', code);
    }
    // Unbound keys and shortcuts are the browser's: Ctrl+W, Cmd+R, Alt+Left, F5, Tab.
    for (const [code, extra] of [
      ['KeyW', { ctrlKey: true }],
      ['KeyR', { metaKey: true }],
      ['ArrowLeft', { altKey: true }],
      ['F5', {}],
      ['Tab', {}],
      ['ControlLeft', {}],
    ] as const) {
      expect(page.key('keydown', code, extra).defaultPrevented, code).toBe(false);
    }
    expect(settle(input)).toEqual(neutralInput());
    // Esc and P pause once per press, not once per key repeat.
    page.key('keydown', 'Escape');
    page.key('keydown', 'Escape', { repeat: true });
    page.key('keyup', 'Escape');
    page.key('keydown', 'KeyP');
    expect(pauses).toBe(2);
  });

  it('does not drive while a name is being typed', () => {
    const page = fakePage({ touch: false });
    input = createInput(page.root as unknown as HTMLElement);
    const field = new FakeElement();
    field.tagName = 'INPUT';
    page.key('keydown', 'KeyW', { target: field });
    page.key('keydown', 'Space', { target: field });
    expect(settle(input)).toEqual(neutralInput());
  });

  it('removes its listeners when disposed', () => {
    const page = fakePage({ touch: false });
    const manager = createInput(page.root as unknown as HTMLElement);
    expect(page.window.count('keydown')).toBe(1);
    manager.dispose();
    expect(page.window.count('keydown') + page.window.count('keyup') + page.window.count('blur')).toBe(0);
    expect(page.document.count('visibilitychange')).toBe(0);
  });
});

describe('input manager with a gamepad', () => {
  it('ignores a pad that is plugged in but idle, even with a resting stick that is off-centre', () => {
    const page = fakePage({ touch: false });
    input = createInput(page.root as unknown as HTMLElement);
    page.pads.push(pad({}, [-0.6, 0, 0, 0]));
    expect(settle(input)).toEqual(neutralInput());
    page.key('keydown', 'ArrowRight');
    page.key('keydown', 'ArrowUp');
    expect(settle(input)).toMatchObject({ steer: 1, throttle: 1, brake: 0, drift: false });
  });

  it('maps the standard layout once a button has been pressed', () => {
    const page = fakePage({ touch: false });
    input = createInput(page.root as unknown as HTMLElement);
    let pauses = 0;
    input.onPause = () => void pauses++;
    page.pads.push(null, pad({ [PAD.A]: 1 }));
    expect(settle(input, 1)).toMatchObject({ throttle: 1, steer: 0 });
    page.pads[1] = pad({ [PAD.RT]: 0.6, [PAD.RB]: 1, [PAD.Y]: 1 }, [1, 0, 0, 0]);
    expect(settle(input, 1)).toEqual({
      steer: 1,
      throttle: 0.6,
      brake: 0,
      drift: true,
      item: true,
      lookBack: false,
    });
    page.pads[1] = pad({ [PAD.LT]: 1, [PAD.LEFT]: 1, [PAD.X]: 1, [PAD.LB]: 1 });
    expect(settle(input, 1)).toEqual({
      steer: -1,
      throttle: 0,
      brake: 1,
      drift: true,
      item: true,
      lookBack: false,
    });
    page.pads[1] = pad({ [PAD.START]: 1 });
    settle(input, 5);
    expect(pauses).toBe(1);
  });

  it('leaves the keyboard in charge while an adopted pad rests', () => {
    const page = fakePage({ touch: false });
    input = createInput(page.root as unknown as HTMLElement);
    page.pads.push(pad({ [PAD.A]: 1 }));
    settle(input, 1);
    // Let go: sticks and triggers at rest report a little noise.
    page.pads[0] = pad({ [PAD.RT]: 0.04, [PAD.LT]: 0.05 }, [0.12, -0.1, 0.05, 0]);
    expect(settle(input)).toEqual(neutralInput());
    page.key('keydown', 'ArrowLeft');
    page.key('keydown', 'KeyW');
    page.key('keydown', 'ShiftRight');
    expect(settle(input)).toEqual({
      steer: -1,
      throttle: 1,
      brake: 0,
      drift: true,
      item: false,
      lookBack: false,
    });
  });

  it('survives a browser that blocks or lacks the Gamepad API', () => {
    const page = fakePage({ touch: false });
    vi.stubGlobal('navigator', {
      maxTouchPoints: 0,
      getGamepads: () => {
        throw new Error('blocked by permissions policy');
      },
    });
    input = createInput(page.root as unknown as HTMLElement);
    page.key('keydown', 'ArrowUp');
    expect(settle(input).throttle).toBe(1);
    input.dispose();
    vi.stubGlobal('navigator', { maxTouchPoints: 0 });
    input = createInput(page.root as unknown as HTMLElement);
    expect(settle(input)).toEqual(neutralInput());
  });
});

describe('input manager on a phone', () => {
  it('is a touch device, accelerates by itself, and shows the controls only when asked', () => {
    const page = fakePage({ touch: true });
    expect(detectTouch()).toBe(true);
    input = createInput(page.root as unknown as HTMLElement);
    const layer = page.root.find('nd-touch')!;
    expect(input.isTouch).toBe(true);
    expect(layer.classList.contains('is-on')).toBe(false);
    expect(settle(input, 1)).toMatchObject({ throttle: 1, brake: 0, steer: 0 });
    input.setRaceControlsVisible(true);
    expect(layer.classList.contains('is-on')).toBe(true);
    expect(layer.classList.contains('has-accel')).toBe(false);
    input.setOptions({ autoAccel: false, touchScheme: 'buttons' });
    expect(layer.dataset.scheme).toBe('buttons');
    expect(layer.classList.contains('has-accel')).toBe(true);
    expect(settle(input, 1).throttle).toBe(0);
    input.setRaceControlsVisible(false);
    expect(layer.classList.contains('is-on')).toBe(false);
  });

  it('holds a button for as long as a finger is on it, and lets go when the controls hide', () => {
    const page = fakePage({ touch: true });
    input = createInput(page.root as unknown as HTMLElement);
    input.setRaceControlsVisible(true);
    const drift = page.root.find('nd-tbtn-drift')!;
    const brake = page.root.find('nd-tbtn-brake')!;
    drift.fire('pointerdown', { pointerId: 7, pointerType: 'touch', button: 0 });
    brake.fire('pointerdown', { pointerId: 8, pointerType: 'touch', button: 0 });
    expect(settle(input, 1)).toMatchObject({ drift: true, brake: 1, throttle: 0 });
    brake.fire('pointercancel', { pointerId: 8 });
    expect(settle(input, 1)).toMatchObject({ drift: true, brake: 0, throttle: 1 });
    // The pause menu opens with the thumb still on Drift: it must not stay held underneath.
    input.setRaceControlsVisible(false);
    expect(settle(input, 1)).toMatchObject({ drift: false });
    expect(drift.classList.contains('is-down')).toBe(false);
  });

  it('follows a thumb that slides from one steering arrow to the other', () => {
    const page = fakePage({ touch: true });
    input = createInput(page.root as unknown as HTMLElement);
    input.setOptions({ touchScheme: 'buttons' });
    input.setRaceControlsVisible(true);
    const left = page.root.find('nd-tbtn-left')!;
    const right = page.root.find('nd-tbtn-right')!;
    left.getBoundingClientRect = () => ({
      left: 24,
      top: 200,
      right: 108,
      bottom: 284,
      width: 84,
      height: 84,
    });
    right.getBoundingClientRect = () => ({
      left: 126,
      top: 200,
      right: 210,
      bottom: 284,
      width: 84,
      height: 84,
    });
    left.fire('pointerdown', { pointerId: 3, pointerType: 'touch', button: 0, clientX: 60 });
    left.fire('pointermove', { pointerId: 3, clientX: 110 });
    expect(settle(input, 1).steer).toBe(-1);
    left.fire('pointermove', { pointerId: 3, clientX: 130 });
    expect(settle(input, 1).steer).toBe(1);
    expect(right.classList.contains('is-down')).toBe(true);
    expect(left.classList.contains('is-down')).toBe(false);
    left.fire('pointermove', { pointerId: 3, clientX: 90 });
    expect(settle(input, 1).steer).toBe(-1);
    left.fire('pointerup', { pointerId: 3 });
    expect(settle(input, 1).steer).toBe(0);
    left.fire('pointermove', { pointerId: 3, clientX: 130 }); // a mouse passing over holds nothing
    expect(settle(input, 1).steer).toBe(0);
  });

  it('a laptop with a touch screen stays a keyboard device', () => {
    const page = fakePage({ touch: false });
    vi.stubGlobal('navigator', { maxTouchPoints: 10, getGamepads: () => [] });
    expect(detectTouch()).toBe(false);
    input = createInput(page.root as unknown as HTMLElement);
    input.setRaceControlsVisible(true);
    expect(page.root.find('nd-touch')!.classList.contains('is-on')).toBe(false);
    expect(settle(input, 1).throttle).toBe(0);
  });

  it('knows a phone by its name when its pointer claims to be a mouse', () => {
    fakePage({ touch: false });
    const phone =
      'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';
    vi.stubGlobal('navigator', { maxTouchPoints: 5, userAgent: phone });
    expect(detectTouch()).toBe(true);
    vi.stubGlobal('navigator', { maxTouchPoints: 0, userAgent: phone }); // a television box
    expect(detectTouch()).toBe(false);
    const laptop = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36';
    vi.stubGlobal('navigator', { maxTouchPoints: 10, userAgent: laptop });
    expect(detectTouch()).toBe(false);
  });

  it('brings up the touch controls at the first finger on a device taken for a laptop', () => {
    const page = fakePage({ touch: false });
    input = createInput(page.root as unknown as HTMLElement);
    const changes: boolean[] = [];
    input.onTouchChange = (on) => void changes.push(on);
    input.setRaceControlsVisible(true);
    const layer = page.root.find('nd-touch')!;
    page.window.fire('pointerdown', { pointerId: 1, pointerType: 'mouse' });
    expect(input.isTouch).toBe(false);
    expect(layer.classList.contains('is-on')).toBe(false);

    page.window.fire('pointerdown', { pointerId: 2, pointerType: 'touch' });
    page.window.fire('pointerdown', { pointerId: 3, pointerType: 'touch' });
    expect(input.isTouch).toBe(true);
    expect(layer.classList.contains('is-on')).toBe(true);
    expect(layer.classList.contains('has-accel')).toBe(true); // a way to go, whatever the setting
    expect(changes).toEqual([true]);

    // Driving with the keys works at once, and takes the buttons off the screen again.
    page.key('keydown', 'Escape');
    expect(input.isTouch).toBe(true);
    page.key('keydown', 'ArrowUp');
    expect(settle(input, 1).throttle).toBe(1);
    expect(input.isTouch).toBe(false);
    expect(layer.classList.contains('is-on')).toBe(false);
    expect(changes).toEqual([true, false]);
  });

  it('keeps the touch controls of a real phone when a key is pressed', () => {
    const page = fakePage({ touch: true });
    input = createInput(page.root as unknown as HTMLElement);
    input.setRaceControlsVisible(true);
    page.key('keydown', 'ArrowLeft');
    expect(settle(input).steer).toBe(-1);
    expect(input.isTouch).toBe(true);
    expect(page.root.find('nd-touch')!.classList.contains('is-on')).toBe(true);
  });
});

describe('tilt steering in the input manager', () => {
  const motion = (x: number, y: number, z: number, timeStamp: number): Record<string, unknown> => ({
    accelerationIncludingGravity: { x, y, z },
    timeStamp,
  });

  it('steers from motion readings, with the arrows as a stand-in until they arrive', () => {
    const page = fakePage({ touch: true, motion: 'open' });
    input = createInput(page.root as unknown as HTMLElement);
    input.setOptions({ touchScheme: 'tilt' });
    const layer = page.root.find('nd-touch')!;
    expect(page.window.count('devicemotion')).toBe(0); // not listening outside a race
    input.setRaceControlsVisible(true);
    expect(page.window.count('devicemotion')).toBe(1);
    expect(layer.classList.contains('tilt-on')).toBe(false);
    expect(layer.classList.contains('tilt-ask')).toBe(false);
    // Phone on its side (screen angle 90), screen facing the player, level: no steering.
    page.window.fire('devicemotion', motion(9.81, 0, 0, 1000));
    expect(layer.classList.contains('tilt-on')).toBe(true);
    expect(settle(input, 1).steer).toBe(0);
    // Rolled well over one way and then the other: full lock in opposite directions.
    for (let i = 1; i <= 30; i++) page.window.fire('devicemotion', motion(7, 6.9, 0, 1000 + i * 16));
    const one = settle(input, 1).steer;
    for (let i = 31; i <= 60; i++) page.window.fire('devicemotion', motion(7, -6.9, 0, 1000 + i * 16));
    const other = settle(input, 1).steer;
    expect(Math.abs(one)).toBe(1);
    expect(other).toBe(-one);
    // A broken reading changes nothing; leaving the race stops listening and steering.
    page.window.fire('devicemotion', { accelerationIncludingGravity: null, timeStamp: 3000 });
    expect(settle(input, 1).steer).toBe(other);
    input.setRaceControlsVisible(false);
    expect(page.window.count('devicemotion')).toBe(0);
    expect(settle(input, 1).steer).toBe(0);
  });

  it('asks for permission where the browser wants a tap, and a refusal breaks nothing', async () => {
    const page = fakePage({ touch: true, motion: 'prompt' });
    input = createInput(page.root as unknown as HTMLElement);
    input.setOptions({ touchScheme: 'tilt' });
    input.setRaceControlsVisible(true);
    const layer = page.root.find('nd-touch')!;
    expect(layer.classList.contains('tilt-ask')).toBe(true);
    expect(() => page.root.find('nd-touch-tilt')!.fire('click')).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(layer.classList.contains('tilt-ask')).toBe(true);
    expect(settle(input, 1)).toMatchObject({ steer: 0, throttle: 1 });
    // The arrows still steer while tilt is unavailable.
    page.root.find('nd-tbtn-left')!.fire('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0 });
    expect(settle(input, 1).steer).toBe(-1);
  });

  it('does nothing on a device without a motion sensor', () => {
    const page = fakePage({ touch: true, motion: 'none' });
    input = createInput(page.root as unknown as HTMLElement);
    input.setOptions({ touchScheme: 'tilt' });
    expect(() => input!.setRaceControlsVisible(true)).not.toThrow();
    expect(page.window.count('devicemotion')).toBe(0);
    expect(settle(input, 1).steer).toBe(0);
  });
});

describe('quick taps', () => {
  it('does not lose a key that goes down and up between two frames', () => {
    const page = fakePage({ touch: false });
    input = createInput(page.root as unknown as HTMLElement);
    const out = neutralInput();
    input.read(out, FRAME);
    page.key('keydown', 'KeyE');
    page.key('keyup', 'KeyE');
    page.key('keydown', 'Space');
    page.key('keyup', 'Space');
    // Held for the next frames (a frame on a fast screen may run no simulation tick at all) …
    expect(input.read(out, 1 / 120)).toMatchObject({ item: true, drift: true });
    expect(input.read(out, 1 / 120)).toMatchObject({ item: true, drift: true });
    // … and let go again a moment later.
    for (let i = 0; i < 12; i++) input.read(out, 1 / 120);
    expect(out).toMatchObject({ item: false, drift: false });
  });

  it('reports a quick tap for at least one frame however slow the frame rate', () => {
    const page = fakePage({ touch: false });
    input = createInput(page.root as unknown as HTMLElement);
    const out = neutralInput();
    page.key('keydown', 'Enter');
    page.key('keyup', 'Enter');
    expect(input.read(out, 0.2).item).toBe(true);
    expect(input.read(out, 0.2).item).toBe(false);
  });

  it('does not stretch steering, throttle or brake taps, and forgets a tap on blur', () => {
    const page = fakePage({ touch: false });
    input = createInput(page.root as unknown as HTMLElement);
    const out = neutralInput();
    for (const code of ['ArrowUp', 'ArrowDown', 'ArrowLeft']) {
      page.key('keydown', code);
      page.key('keyup', code);
    }
    expect(input.read(out, FRAME)).toEqual(neutralInput());
    page.key('keydown', 'KeyE');
    page.key('keyup', 'KeyE');
    page.window.fire('blur');
    expect(input.read(out, FRAME).item).toBe(false);
  });

  it('does not lose a finger that taps Item or Drift between two frames', () => {
    const page = fakePage({ touch: true });
    input = createInput(page.root as unknown as HTMLElement);
    input.setRaceControlsVisible(true);
    const out = neutralInput();
    input.read(out, FRAME);
    const item = page.root.find('nd-tbtn-item')!;
    item.fire('pointerdown', { pointerId: 3, pointerType: 'touch', button: 0 });
    item.fire('pointerup', { pointerId: 3 });
    expect(item.classList.contains('is-down')).toBe(false);
    expect(input.read(out, FRAME).item).toBe(true);
    for (let i = 0; i < 6; i++) input.read(out, FRAME);
    expect(out.item).toBe(false);
    // Hiding the controls drops a pending tap with everything else.
    const drift = page.root.find('nd-tbtn-drift')!;
    drift.fire('pointerdown', { pointerId: 4, pointerType: 'touch', button: 0 });
    drift.fire('pointerup', { pointerId: 4 });
    input.setRaceControlsVisible(false);
    expect(input.read(out, FRAME).drift).toBe(false);
  });

  it('takes no for an answer: says so, and leaves the arrows to steer', async () => {
    const page = fakePage({ touch: true, motion: 'prompt' });
    vi.stubGlobal('DeviceMotionEvent', { requestPermission: () => Promise.resolve('denied') });
    input = createInput(page.root as unknown as HTMLElement);
    input.setOptions({ touchScheme: 'tilt' });
    input.setRaceControlsVisible(true);
    const layer = page.root.find('nd-touch')!;
    const ask = page.root.find('nd-touch-tilt')!;
    expect(layer.classList.contains('tilt-refused')).toBe(false);
    ask.fire('click');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(layer.classList.contains('tilt-refused')).toBe(true);
    expect(ask.textContent).toContain('arrows');
    page.root.find('nd-tbtn-left')!.fire('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0 });
    expect(settle(input, 1).steer).toBe(-1);
  });
});
