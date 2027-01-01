/**
 * UI entry point: every screen outside the race HUD, drawn with plain DOM from AppState.
 *
 * Layers inside the root, bottom to top: the HUD (another module, shown only while racing), the
 * current screen, the open overlay, the toast. A screen is built when it appears and patched on
 * every state change after that; nothing is rebuilt while it is on show.
 */
// Order matters: sizes.css overrides base and controls; the screens come after all three.
import './styles/base.css';
import './styles/controls.css';
import './styles/sizes.css';
import './styles/home.css';
import './styles/setup.css';
import './styles/lobby.css';
import './styles/results.css';
import './styles/draft.css';
import './styles/podium.css';
import './styles/overlays.css';

import type { AppState, Overlay, Screen } from '@/core/app';
import type { MountUi } from '@/core/view';
import { el } from './components/dom';
import {
  AFTER_RACE_HOLD_MS,
  cameFromRace,
  holdIsOver,
  howToIsDue,
  TURN_HINT,
  turnHintIsDue,
  leftRoom,
  toastIsAlert,
  toastTime,
  toastToShow,
} from './components/moments';
import { createMenuNav } from './components/nav';
import { createToast } from './components/toast';
import { createHud } from './hud';
import { draftScreen } from './screens/draft';
import { homeScreen } from './screens/home';
import { howtoOverlay } from './screens/howto';
import { joinScreen } from './screens/join';
import { loadingScreen } from './screens/loading';
import { lobbyScreen } from './screens/lobby';
import { pauseOverlay } from './screens/pause';
import { podiumScreen } from './screens/podium';
import { resultsScreen } from './screens/results';
import { settingsOverlay } from './screens/settings';
import { setupScreen } from './screens/setup';
import type { UiContext, View, ViewFactory } from './screens/types';

/** The race screen has no view of its own: only the HUD and, when asked for, the pause overlay. */
const SCREENS: Record<Screen, ViewFactory | null> = {
  home: homeScreen,
  join: joinScreen,
  setup: setupScreen,
  lobby: lobbyScreen,
  loading: loadingScreen,
  race: null,
  results: resultsScreen,
  draft: draftScreen,
  podium: podiumScreen,
};

/** Long enough for "Link copied" to be read before the how-to card comes up. */
const HOWTO_AFTER_SHARE_MS = 1400;

const OVERLAYS: Record<Overlay, ViewFactory | null> = {
  none: null,
  settings: settingsOverlay,
  howto: howtoOverlay,
  pause: pauseOverlay,
};

/** Holds at most one view in a layer and swaps it when the key changes. */
function slot<K extends string>(
  layer: HTMLElement,
  factories: Record<K, ViewFactory | null>,
  ctx: UiContext,
) {
  let key: K | null = null;
  let view: View | null = null;
  return {
    get view(): View | null {
      return view;
    },
    /** Returns true when a different view was put on show. */
    show(next: K, state: AppState): boolean {
      const changed = next !== key;
      if (changed) {
        view?.dispose?.();
        view?.el.remove();
        key = next;
        const factory = factories[next];
        view = factory ? factory(ctx) : null;
        if (view) layer.append(view.el);
      }
      view?.update(state);
      return changed;
    },
    dispose(): void {
      view?.dispose?.();
      view?.el.remove();
      view = null;
    },
  };
}

/** Remembered on the device, next to the game's own settings but owned by this layer. */
const TURN_HINT_KEY = 'nebula-dash.turn-hint';
function turnHintSeen(): boolean {
  try {
    return window.localStorage.getItem(TURN_HINT_KEY) !== null;
  } catch {
    return true; // no storage: never nag
  }
}
function markTurnHintSeen(): void {
  try {
    window.localStorage.setItem(TURN_HINT_KEY, '1');
  } catch {
    // private mode: the hint may show again next visit
  }
}

export const mountUi: MountUi = (root, store, actions) => {
  const hudLayer = el('div', 'nd-layer nd-layer--hud');
  const screenLayer = el('div', 'nd-layer nd-layer--screen');
  const overlayLayer = el('div', 'nd-layer nd-layer--overlay');
  const toast = createToast();
  const ui = el('div', 'nd-ui', hudLayer, screenLayer, overlayLayer, toast.el);
  root.append(ui);

  const hud = createHud(hudLayer);
  const ctx: UiContext = {
    actions,
    get: () => store.get(),
    // The game's own message about the same thing wins: two toasts in a row read as a stutter.
    toast: (text) => {
      if (store.get().toast === null) toast.show(text);
    },
    shared: () => {
      hostShared = true;
      window.setTimeout(() => offerHowTo(store.get()), HOWTO_AFTER_SHARE_MS);
    },
  };
  const screens = slot(screenLayer, SCREENS, ctx);
  const overlays = slot(overlayLayer, OVERLAYS, ctx);
  const top = (): View | null => overlays.view ?? screens.view;

  // After a race the screen that follows takes no press for a moment (see AFTER_RACE_HOLD_MS):
  // the keys and thumbs that were driving must not press "Race again" before it has been read.
  let heldSince: number | null = null;
  let holdTimer = 0;
  const pressKeys = new Set<string>();
  const isPressKey = (event: KeyboardEvent): boolean =>
    event.key === 'Enter' || event.key === ' ' || event.code === 'Space' || event.code === 'NumpadEnter';

  const nav = createMenuNav({
    scope: () => (heldSince === null ? (top()?.el ?? null) : null),
    back: () => {
      const view = top();
      if (!view?.back) return false;
      view.back();
      return true;
    },
    enter: () => top()?.primary?.()?.click(),
  });

  function releaseHold(): void {
    if (disposed || heldSince === null) return;
    window.clearTimeout(holdTimer);
    if (!holdIsOver(performance.now() - heldSince, pressKeys.size)) {
      holdTimer = window.setTimeout(releaseHold, 250);
      return;
    }
    heldSince = null;
    const state = store.get();
    ui.classList.remove('nd-ui--hold');
    screenLayer.inert = state.overlay !== 'none';
    if (!state.isTouch) top()?.primary?.()?.focus({ preventScroll: true });
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (isPressKey(event)) pressKeys.add(event.code || event.key);
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    if (!isPressKey(event)) return;
    pressKeys.delete(event.code || event.key);
    // Not in the same turn as the key-up: the browser's own "click the focused button" comes first.
    if (heldSince !== null) window.setTimeout(releaseHold, 60);
  };
  const onBlur = (): void => pressKeys.clear();
  // Capture: the race's own key handling may stop these on their way up.
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('blur', onBlur);

  let offeredHowTo = false;
  let hostShared = false;
  let shownToast: string | null = null;
  let lastMode: AppState['mode'] = store.get().mode;
  let lastScreen: Screen = store.get().screen;
  let leftRoomAt: number | null = null;
  let disposed = false;

  // The how-to card shows itself once, at the first quiet moment before a race. It must never stand
  // between a host and the Share button: on the solo setup screen and for a guest (who can only
  // wait) that is at once; for a host it is after the link has gone out.
  function offerHowTo(state: AppState): void {
    if (disposed || offeredHowTo || !howToIsDue(state, hostShared)) return;
    offeredHowTo = true;
    // Deferred so that no action runs inside the store's own notification.
    queueMicrotask(() => {
      if (!disposed && !store.get().settings.seenHowTo) actions.setOverlay('howto');
    });
  }

  function render(state: AppState): void {
    if (disposed) return;
    ui.dataset.screen = state.screen;
    ui.dataset.overlay = state.overlay;
    ui.classList.toggle('nd-ui--calm', state.settings.reducedMotion);
    ui.classList.toggle('nd-ui--touch', state.isTouch);

    const screenChanged = screens.show(state.screen, state);
    const overlayChanged = overlays.show(state.overlay, state);
    hud.setVisible(state.screen === 'race');
    if (screenChanged) {
      // A long message from the lobby must not hang over the road and the countdown.
      if (state.screen === 'race') toast.hide();
      if (
        turnHintIsDue(lastScreen, state.screen, {
          isTouch: state.isTouch,
          upright: window.innerHeight > window.innerWidth,
          seen: turnHintSeen(),
        })
      ) {
        markTurnHintSeen();
        toast.show(TURN_HINT);
      }
      window.clearTimeout(holdTimer);
      heldSince = cameFromRace(lastScreen, state.screen) ? performance.now() : null;
      if (heldSince !== null) holdTimer = window.setTimeout(releaseHold, AFTER_RACE_HOLD_MS + 20);
      ui.classList.toggle('nd-ui--hold', heldSince !== null);
      lastScreen = state.screen;
    }
    // While an overlay is open, or the hold after a race lasts, the screen takes no focus and no clicks.
    screenLayer.inert = state.overlay !== 'none' || heldSince !== null;

    // Each message from the game is shown once: without this a message that is still in the state
    // would pop up again at every later change (a friend joining, a setting).
    const message = toastToShow(shownToast, state.toast);
    shownToast = state.toast;
    if (leftRoom(lastMode, state.mode)) leftRoomAt = performance.now();
    lastMode = state.mode;
    if (message !== null) {
      const since = leftRoomAt === null ? null : performance.now() - leftRoomAt;
      const alert = toastIsAlert(since);
      toast.show(message, () => actions.dismissToast(), toastTime(message, alert), alert);
    }

    // Keyboard and gamepad players get a sensible starting point; on touch a focus ring would
    // only be noise (and focusing a field would pop the on-screen keyboard).
    if ((screenChanged || overlayChanged) && !state.isTouch && heldSince === null) {
      top()?.primary?.()?.focus({ preventScroll: true });
    }

    offerHowTo(state);
  }

  const unsubscribe = store.subscribe(render);
  render(store.get());

  return {
    updateHud: (frame) => hud.update(frame),
    message: (text) => hud.message(text),
    setTrack: (track) => hud.setTrack(track),
    dispose() {
      disposed = true;
      window.clearTimeout(holdTimer);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      unsubscribe();
      nav.dispose();
      screens.dispose();
      overlays.dispose();
      toast.dispose();
      hud.dispose();
      ui.remove();
    },
  };
};
