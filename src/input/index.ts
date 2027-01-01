/**
 * Input entry point. PLACEHOLDER: keyboard only. The real module (design §5.2 — keyboard, gamepad
 * and touch controls) replaces this file's body; keep the factory.
 */
import type { InputState } from '@/core/input';
import type { InputManager, InputOptions, TouchHudState } from '@/core/view';

export function createInput(_root: HTMLElement): InputManager {
  const down = new Set<string>();
  const onDown = (e: KeyboardEvent): void => {
    down.add(e.code);
    if (e.code === 'Escape') manager.onPause?.();
  };
  const onUp = (e: KeyboardEvent): void => {
    down.delete(e.code);
  };
  const onBlur = (): void => down.clear();
  window.addEventListener('keydown', onDown);
  window.addEventListener('keyup', onUp);
  window.addEventListener('blur', onBlur);

  const has = (...codes: string[]): boolean => codes.some((c) => down.has(c));
  const manager: InputManager = {
    isTouch: false,
    setOptions(_options: Partial<InputOptions>) {},
    setRaceControlsVisible(_visible: boolean) {},
    setTouchHud(_state: TouchHudState) {},
    read(out: InputState, _dt: number): InputState {
      out.steer = (has('ArrowRight', 'KeyD') ? 1 : 0) - (has('ArrowLeft', 'KeyA') ? 1 : 0);
      out.throttle = has('ArrowUp', 'KeyW') ? 1 : 0;
      out.brake = has('ArrowDown', 'KeyS') ? 1 : 0;
      out.drift = has('ShiftLeft', 'ShiftRight', 'Space');
      out.item = has('KeyE', 'Enter');
      out.lookBack = has('KeyQ');
      return out;
    },
    onPause: null,
    dispose() {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    },
  };
  return manager;
}
