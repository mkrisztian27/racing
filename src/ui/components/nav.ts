/**
 * Menus without a mouse: arrow keys and a gamepad's d-pad or stick move the focus to the nearest
 * control in that direction, Enter / A presses it, Esc / B goes back.
 */

export interface MenuNavOptions {
  /** The layer that currently takes input (the open overlay, else the screen), or null for none. */
  scope(): HTMLElement | null;
  /** Esc / B. Returns true when the view on show had something to go back from. */
  back(): boolean;
  /** Enter with nothing focused. */
  enter(): void;
}

export interface MenuNav {
  dispose(): void;
}

type Direction = 'up' | 'down' | 'left' | 'right';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), textarea, [tabindex="0"]';
const REPEAT_MS = 220;
const STICK_THRESHOLD = 0.6;

function visible(node: HTMLElement): boolean {
  return node.getClientRects().length > 0 && !node.closest('[hidden], [inert]');
}

/** The control nearest to `from` in the given direction; distance sideways counts double. */
function nearest(scope: HTMLElement, from: HTMLElement, direction: Direction): HTMLElement | null {
  const a = from.getBoundingClientRect();
  const ax = a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const node of scope.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (node === from || !visible(node)) continue;
    const b = node.getBoundingClientRect();
    const dx = b.left + b.width / 2 - ax;
    const dy = b.top + b.height / 2 - ay;
    const along = direction === 'left' ? -dx : direction === 'right' ? dx : direction === 'up' ? -dy : dy;
    const across = direction === 'left' || direction === 'right' ? Math.abs(dy) : Math.abs(dx);
    if (along < 4) continue;
    const score = along + across * 2;
    if (score < bestScore) {
      bestScore = score;
      best = node;
    }
  }
  return best;
}

export function createMenuNav(options: MenuNavOptions): MenuNav {
  function move(direction: Direction): boolean {
    const scope = options.scope();
    if (!scope) return false;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !scope.contains(active)) {
      const first = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE)).find(visible);
      first?.focus({ preventScroll: true });
      return first !== undefined;
    }
    const target = nearest(scope, active, direction);
    target?.focus({ preventScroll: true });
    return target !== null;
  }

  function onKey(event: KeyboardEvent): void {
    const scope = options.scope();
    if (!scope || event.altKey || event.ctrlKey || event.metaKey) return;
    const active = document.activeElement;
    const inField = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement;
    switch (event.key) {
      case 'Escape':
        // One Esc, one step back. Where a view took it (Settings opened from the pause menu closes
        // to the pause menu) the driving keys' listener on the window must not see the same press
        // and toggle the pause menu as well.
        if (options.back()) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      case 'Enter':
        // A focused button presses itself; this is for Enter on a bare screen.
        if (!(active instanceof HTMLElement) || active === document.body) {
          event.preventDefault();
          options.enter();
        }
        return;
      case 'ArrowLeft':
      case 'ArrowRight':
        if (inField) return; // the caret and the slider thumb own these
        if (move(event.key === 'ArrowLeft' ? 'left' : 'right')) event.preventDefault();
        return;
      case 'ArrowUp':
      case 'ArrowDown':
        if (active instanceof HTMLTextAreaElement) return;
        if (move(event.key === 'ArrowUp' ? 'up' : 'down')) event.preventDefault();
        return;
      default:
    }
  }
  document.addEventListener('keydown', onKey);

  // Gamepads have no events for buttons: poll, and act on presses (not on held buttons).
  let frame = 0;
  let held = new Set<string>();
  let lastMove = 0;
  function poll(now: number): void {
    frame = requestAnimationFrame(poll);
    const scope = options.scope();
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    const down = new Set<string>();
    let direction: Direction | null = null;
    for (const pad of pads) {
      if (!pad) continue;
      if (pad.buttons[0]?.pressed) down.add('a');
      if (pad.buttons[1]?.pressed) down.add('b');
      const x = pad.axes[0] ?? 0;
      const y = pad.axes[1] ?? 0;
      if (pad.buttons[12]?.pressed || y < -STICK_THRESHOLD) direction = 'up';
      else if (pad.buttons[13]?.pressed || y > STICK_THRESHOLD) direction = 'down';
      else if (pad.buttons[14]?.pressed || x < -STICK_THRESHOLD) direction = 'left';
      else if (pad.buttons[15]?.pressed || x > STICK_THRESHOLD) direction = 'right';
    }
    if (scope) {
      if (direction && now - lastMove > REPEAT_MS) {
        lastMove = now;
        move(direction);
      }
      if (down.has('a') && !held.has('a')) {
        const active = document.activeElement;
        if (active instanceof HTMLElement && scope.contains(active)) active.click();
        else options.enter();
      }
      if (down.has('b') && !held.has('b')) options.back();
    }
    held = down;
  }
  frame = requestAnimationFrame(poll);

  return {
    dispose() {
      document.removeEventListener('keydown', onKey);
      cancelAnimationFrame(frame);
    },
  };
}
