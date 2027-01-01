/**
 * The on-screen driving controls. Pointer Events throughout: every finger is captured by the
 * control it lands on and tracked by its pointer id, so two thumbs never disturb each other.
 */
import type { TouchScheme } from '@/core/app';
import { ITEMS } from '@/core/catalog';
import { itemIconSvg } from '@/core/item-icons';
import { Item } from '@/core/types';
import type { TouchHudState } from '@/core/view';
import { SLIDER_RANGE, TouchState, clampSliderOrigin, steerZone, type TouchControl } from './touch-state';
import './touch.css';

const ARROW_LEFT =
  '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M30 8L13 24l17 16" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ARROW_RIGHT =
  '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M18 8l17 16-17 16" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PAUSE_ICON =
  '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M17 12v24M31 12v24" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round"/></svg>';

export interface TouchControls {
  readonly state: TouchState;
  onPause: (() => void) | null;
  /** The "allow tilt" button was tapped (this runs inside the click, as the permission prompt needs). */
  onTiltRequest: (() => void) | null;
  setScheme(scheme: TouchScheme): void;
  /** With auto-accelerate off, an Accelerate button joins the others. */
  setAutoAccel(on: boolean): void;
  /**
   * Tilt scheme only: whether to show the arrows (no tilt data yet) and the permission button, which
   * after a refusal only says so for a moment.
   */
  setTilt(tilt: { active: boolean; needsPermission: boolean; refused: boolean }): void;
  /**
   * `visible`: the driving controls. `pause`: the pause button, which can stay up without them
   * (defaults to the same as `visible`).
   */
  setVisible(visible: boolean, pause?: boolean): void;
  setHud(hud: TouchHudState): void;
  dispose(): void;
}

function el(className: string, label?: string): HTMLDivElement {
  const node = document.createElement('div');
  node.className = className;
  if (label) node.setAttribute('aria-label', label);
  return node;
}

export function createTouchControls(root: HTMLElement): TouchControls {
  const state = new TouchState();
  const listeners = new AbortController();
  const on = { signal: listeners.signal };

  const layer = el('nd-touch');
  layer.dataset.scheme = 'pad';
  layer.dataset.tier = '0';

  const zone = el('nd-touch-zone');
  const slider = el('nd-touch-slider');
  const knob = el('nd-touch-knob');
  knob.innerHTML = ARROW_LEFT + ARROW_RIGHT;
  slider.append(knob);

  const left = el('nd-tbtn nd-tbtn-left', 'Steer left');
  left.innerHTML = ARROW_LEFT;
  const right = el('nd-tbtn nd-tbtn-right', 'Steer right');
  right.innerHTML = ARROW_RIGHT;
  const drift = el('nd-tbtn nd-tbtn-drift', 'Drift');
  drift.textContent = 'DRIFT';
  const item = el('nd-tbtn nd-tbtn-item', 'Use item');
  const itemIcon = el('nd-tbtn-icon');
  const itemCount = el('nd-tbtn-count');
  item.append(itemIcon, itemCount);
  const brake = el('nd-tbtn nd-tbtn-brake', 'Brake');
  brake.textContent = 'BRAKE';
  const accel = el('nd-tbtn nd-tbtn-accel', 'Accelerate');
  accel.textContent = 'GO';
  const pause = el('nd-tbtn nd-tbtn-pause', 'Pause');
  pause.innerHTML = PAUSE_ICON;
  const tiltAsk = el('nd-touch-tilt', 'Allow tilt steering');
  const TILT_ASK = 'Tap to steer by tilting';
  tiltAsk.textContent = TILT_ASK;

  layer.append(zone, slider, left, right, drift, item, brake, accel, pause, tiltAsk);
  root.append(layer);

  const buttons: [HTMLElement, TouchControl][] = [
    [left, 'left'],
    [right, 'right'],
    [drift, 'drift'],
    [item, 'item'],
    [brake, 'brake'],
    [accel, 'accel'],
  ];

  function capture(target: HTMLElement, event: PointerEvent): void {
    try {
      target.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already gone (a very quick tap): the release below still arrives.
    }
  }

  function refreshPressed(): void {
    for (const [node, control] of buttons) node.classList.toggle('is-down', state.isDown(control));
  }

  function placeSlider(): void {
    slider.classList.toggle('is-active', state.sliderActive);
    if (!state.sliderActive) {
      slider.style.transform = '';
      knob.style.transform = '';
      return;
    }
    const box = layer.getBoundingClientRect();
    const offset = Math.max(-SLIDER_RANGE, Math.min(SLIDER_RANGE, state.sliderX - state.sliderOrigin));
    slider.style.transform = `translate(${state.sliderOrigin - box.left}px, ${sliderY - box.top}px)`;
    knob.style.transform = `translateX(${offset}px)`;
  }

  /** Screen y where the slider was put down; the slider does not follow the thumb up and down. */
  let sliderY = 0;

  function release(event: PointerEvent): void {
    if (state.release(event.pointerId) === undefined) return;
    refreshPressed();
    placeSlider();
  }

  for (const [node, control] of buttons) {
    node.addEventListener(
      'pointerdown',
      (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        event.preventDefault();
        capture(node, event);
        state.press(event.pointerId, control);
        refreshPressed();
      },
      on,
    );
  }

  // Under one thumb the two arrows are a rocker: it slides from one to the other without lifting. The
  // pointer stays captured by the arrow it landed on, which therefore hears of every move.
  for (const arrow of [left, right]) {
    arrow.addEventListener(
      'pointermove',
      (event) => {
        const middle = (left.getBoundingClientRect().right + right.getBoundingClientRect().left) / 2;
        if (state.slide(event.pointerId, event.clientX < middle ? 'left' : 'right')) refreshPressed();
      },
      on,
    );
  }

  zone.addEventListener(
    'pointerdown',
    (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      const box = zone.getBoundingClientRect();
      const origin = clampSliderOrigin(event.clientX, box.left, box.right);
      if (!state.press(event.pointerId, 'steer', origin)) return;
      capture(zone, event);
      // The centre is clamped to keep full lock reachable without entering the edge-gesture strip,
      // so a thumb that lands right at the edge starts off-centre: it is steering that way already.
      state.move(event.pointerId, event.clientX);
      sliderY = Math.min(event.clientY, box.bottom - 44);
      placeSlider();
    },
    on,
  );
  zone.addEventListener(
    'pointermove',
    (event) => {
      if (!state.sliderActive) return;
      state.move(event.pointerId, event.clientX);
      placeSlider();
    },
    on,
  );

  for (const node of [zone, ...buttons.map(([button]) => button)]) {
    node.addEventListener('pointerup', release, on);
    // The browser took the finger away (a system gesture, an alert): that is a release too.
    node.addEventListener('pointercancel', release, on);
    node.addEventListener('lostpointercapture', release, on);
  }

  // Pause acts on release, like any button, and only if the finger is still on it.
  pause.addEventListener('pointerdown', (event) => event.preventDefault(), on);
  pause.addEventListener(
    'pointerup',
    (event) => {
      const box = pause.getBoundingClientRect();
      const inside =
        event.clientX >= box.left - 12 &&
        event.clientX <= box.right + 12 &&
        event.clientY >= box.top - 12 &&
        event.clientY <= box.bottom + 12;
      if (inside) controls.onPause?.();
    },
    on,
  );

  // A real click: the motion-permission prompt only opens from one.
  tiltAsk.addEventListener('click', () => controls.onTiltRequest?.(), on);

  // iOS ignores `touch-action` for some gestures (double-tap zoom, the long-press loupe); cancelling
  // the touch itself stops them. This also suppresses `click`, hence the pointer handlers above,
  // and is why the tilt button (which needs its click) is left out.
  const cancel = (event: Event): void => {
    if (event.cancelable) event.preventDefault();
  };
  for (const node of [zone, pause, ...buttons.map(([button]) => button)]) {
    node.addEventListener('touchstart', cancel, { passive: false, signal: listeners.signal });
  }
  layer.addEventListener('contextmenu', cancel, on);
  layer.addEventListener('gesturestart', cancel, on);
  layer.addEventListener('dblclick', cancel, on);
  layer.addEventListener('selectstart', cancel, on);

  function layout(): void {
    const box = root.getBoundingClientRect();
    const rect = steerZone(box.width, box.height);
    zone.style.left = `${rect.left}px`;
    zone.style.top = `${rect.top}px`;
    zone.style.width = `${rect.width}px`;
    zone.style.height = `${rect.height}px`;
  }
  window.addEventListener('resize', layout, on);
  // Turning the phone, or a toolbar sliding away, does not always raise 'resize' on the window once
  // the final size is known: follow the box the zone is laid out in as well.
  window.visualViewport?.addEventListener('resize', layout, on);
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => layout());
    observer.observe(root);
    listeners.signal.addEventListener('abort', () => observer.disconnect());
  }

  // A thumb that is down when the page is hidden (the screen locks, another app comes up) or when
  // the phone is turned may never be reported as lifted: let go of everything, so that the next
  // touch is not ignored in favour of one that no longer exists.
  const letGo = (): void => {
    state.releaseAll();
    refreshPressed();
    placeSlider();
  };
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) letGo();
    },
    on,
  );
  window.addEventListener('pagehide', letGo, on);
  window.addEventListener('blur', letGo, on);
  window.addEventListener(
    'orientationchange',
    () => {
      letGo();
      layout();
    },
    on,
  );

  let visible = false;
  let pauseShown = false;
  const shown: TouchHudState = { item: Item.None, itemCount: 0, rolling: false, driftTier: 0 };
  let shownOnce = false;

  const controls: TouchControls = {
    state,
    onPause: null,
    onTiltRequest: null,
    setScheme(scheme) {
      if (layer.dataset.scheme === scheme) return;
      layer.dataset.scheme = scheme;
      state.releaseAll();
      refreshPressed();
      placeSlider();
    },
    setAutoAccel(auto) {
      layer.classList.toggle('has-accel', !auto);
    },
    setTilt(tilt) {
      layer.classList.toggle('tilt-on', tilt.active);
      layer.classList.toggle('tilt-ask', tilt.needsPermission);
      layer.classList.toggle('tilt-refused', tilt.refused);
      tiltAsk.textContent = tilt.refused ? 'Tilt is not allowed: use the arrows' : TILT_ASK;
    },
    setVisible(next, pauseToo = next) {
      const pauseNext = next || pauseToo;
      if (pauseNext !== pauseShown) {
        pauseShown = pauseNext;
        layer.classList.toggle('is-on', pauseNext);
      }
      // Only the pause button: the kart is not this player's to drive (finished, or watching).
      layer.classList.toggle('pause-only', pauseNext && !next);
      if (next === visible) return;
      visible = next;
      if (next) layout();
      else {
        // Fingers still down when the controls go away must not stay "held".
        state.releaseAll();
        refreshPressed();
        placeSlider();
      }
    },
    setHud(hud) {
      if (!shownOnce || hud.item !== shown.item || hud.rolling !== shown.rolling) {
        itemIcon.innerHTML = hud.rolling ? '' : itemIconSvg(hud.item);
        item.classList.toggle('is-rolling', hud.rolling);
        item.classList.toggle('is-empty', !hud.rolling && hud.item === Item.None);
        item.style.setProperty('--item-color', ITEMS[hud.item]?.color ?? '#ffffff');
      }
      if (!shownOnce || hud.itemCount !== shown.itemCount || hud.rolling !== shown.rolling) {
        itemCount.textContent = !hud.rolling && hud.itemCount > 1 ? `×${hud.itemCount}` : '';
      }
      if (!shownOnce || hud.driftTier !== shown.driftTier) layer.dataset.tier = String(hud.driftTier);
      shown.item = hud.item;
      shown.itemCount = hud.itemCount;
      shown.rolling = hud.rolling;
      shown.driftTier = hud.driftTier;
      shownOnce = true;
    },
    dispose() {
      listeners.abort();
      state.releaseAll();
      layer.remove();
    },
  };
  controls.setHud(shown);
  return controls;
}
