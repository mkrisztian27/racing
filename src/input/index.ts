/**
 * Player input: keyboard, gamepad, touch and tilt, merged into one InputState per frame
 * (design §5.2 and §18.2). The device-specific parts live in the files next to this one.
 */
import type { InputState } from '@/core/input';
import { neutralInput } from '@/core/input';
import type { InputManager, InputOptions, TouchHudState } from '@/core/view';
import { GamepadSource, type PadLike } from './gamepad';
import { KeyboardState } from './keyboard';
import { applyAutoAccel, strongest } from './merge';
import { TiltSensor } from './tilt-sensor';
import { createTouchControls } from './touch';

/**
 * True when fingers are the device's main way in. A laptop with a touch screen has a fine main
 * pointer and stays a keyboard device. Phones and tablets are also known by name: some report a
 * fine pointer that can hover (certain Samsung models, or any with a mouse paired).
 */
export function detectTouch(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  if (window.matchMedia('(pointer: coarse)').matches) return true;
  if (!(navigator.maxTouchPoints > 0)) return false;
  return (
    window.matchMedia('(hover: none)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent ?? '')
  );
}

/** Typing a name must not drive the kart. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT'
  );
}

function readGamepads(): readonly (PadLike | null)[] {
  try {
    return typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
  } catch {
    return []; // blocked by a permissions policy (an embedding page)
  }
}

/** The input manager, plus word of a device that turned out to be used differently than it looked. */
export interface TouchAwareInput extends InputManager {
  /** `isTouch` has changed: a finger drives a device taken for a keyboard one, or its keys do again. */
  onTouchChange: ((isTouch: boolean) => void) | null;
}

export function createInput(root: HTMLElement): TouchAwareInput {
  const detected = detectTouch();
  let isTouch = detected;
  const options: InputOptions = { autoAccel: isTouch, touchScheme: 'pad', steerAssist: false };
  const keys = new KeyboardState();
  const pads = new GamepadSource();
  const tilt = new TiltSensor();
  const touch = createTouchControls(root);
  const fromKeys = neutralInput();
  const listeners = new AbortController();
  const on = { signal: listeners.signal };
  let raceControls = false;
  let pauseButton = false;

  const firePause = (): void => manager.onPause?.();

  window.addEventListener(
    'keydown',
    (event) => {
      // Shortcuts belong to the browser (Ctrl+W, Alt+Left, Cmd+R): never treat them as driving.
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      const action = keys.press(event.code, event.key);
      if (!action) return;
      if (action === 'pause' && !event.repeat) firePause();
      // A laptop whose screen was tapped once: whoever drives with the keys wants no buttons on top.
      if (raceControls && action !== 'pause' && !detected) setTouch(false);
      // During a race the keys are the game's: Space must not press a focused button, arrows must
      // not scroll. In the menus they keep their normal meaning.
      if (raceControls) event.preventDefault();
    },
    on,
  );
  // Whatever the browser said about the device, a finger on the screen is a fact: from the first one
  // on the touch controls are there, in the menus as in a race that is already running.
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (event.pointerType === 'touch') setTouch(true);
    },
    { signal: listeners.signal, capture: true, passive: true },
  );
  window.addEventListener('keyup', (event) => keys.release(event.code, event.key), on);
  // No key-up arrives for keys let go while the window is elsewhere.
  window.addEventListener('blur', () => keys.clear(), on);
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) keys.clear();
    },
    on,
  );

  function setTouch(next: boolean): void {
    if (next === isTouch) return;
    isTouch = next;
    syncTouch();
    manager.onTouchChange?.(next);
  }

  function syncTouch(): void {
    touch.setScheme(options.touchScheme);
    touch.setAutoAccel(options.autoAccel);
    const tilting = options.touchScheme === 'tilt' && raceControls && isTouch;
    if (tilting) tilt.start();
    else tilt.stop();
    touch.setTilt({
      active: tilt.active,
      needsPermission: tilting && tilt.needsPermission,
      refused: tilt.refused,
    });
    touch.setVisible(raceControls && isTouch, (raceControls || pauseButton) && isTouch);
  }
  tilt.onChange = syncTouch;
  touch.onPause = firePause;
  touch.onTiltRequest = () => void tilt.requestPermission();
  syncTouch();

  const manager: TouchAwareInput = {
    get isTouch() {
      return isTouch;
    },
    onPause: null,
    onTouchChange: null,
    setOptions(patch: Partial<InputOptions>) {
      Object.assign(options, patch);
      syncTouch();
    },
    setRaceControlsVisible(visible: boolean) {
      raceControls = visible;
      syncTouch();
    },
    setPauseButtonVisible(visible: boolean) {
      pauseButton = visible;
      syncTouch();
    },
    setTouchHud(state: TouchHudState) {
      touch.setHud(state);
    },
    read(out: InputState, dt: number): InputState {
      keys.read(fromKeys, dt);
      const pad = pads.poll(readGamepads(), firePause);
      const fingers = touch.state;
      out.steer = strongest(fromKeys.steer, pad.steer, fingers.steer(), tilt.steer);
      out.throttle = Math.max(fromKeys.throttle, pad.throttle, fingers.isDown('accel') ? 1 : 0);
      out.brake = Math.max(fromKeys.brake, pad.brake, fingers.isDown('brake') ? 1 : 0);
      out.drift = fromKeys.drift || pad.drift || fingers.held('drift');
      out.item = fromKeys.item || pad.item || fingers.held('item');
      out.lookBack = fromKeys.lookBack;
      fingers.advance(dt);
      return applyAutoAccel(out, options.autoAccel);
    },
    dispose() {
      listeners.abort();
      tilt.onChange = null;
      tilt.stop();
      touch.dispose();
      manager.onPause = null;
      manager.onTouchChange = null;
    },
  };
  return manager;
}
