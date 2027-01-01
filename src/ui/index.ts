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
import { howToIsDue, leftRoom, toastTime, toastToShow } from './components/moments';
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

  const nav = createMenuNav({
    scope: () => top()?.el ?? null,
    back: () => top()?.back?.(),
    enter: () => top()?.primary?.()?.click(),
  });

  let offeredHowTo = false;
  let hostShared = false;
  let shownToast: string | null = null;
  let lastMode: AppState['mode'] = store.get().mode;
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
    // While an overlay is open the screen under it takes no focus and no clicks.
    screenLayer.inert = state.overlay !== 'none';

    // Each message from the game is shown once: without this a message that is still in the state
    // would pop up again at every later change (a friend joining, a setting).
    const message = toastToShow(shownToast, state.toast);
    shownToast = state.toast;
    if (leftRoom(lastMode, state.mode)) leftRoomAt = performance.now();
    lastMode = state.mode;
    if (message !== null) {
      const since = leftRoomAt === null ? null : performance.now() - leftRoomAt;
      toast.show(message, () => actions.dismissToast(), toastTime(since));
    }

    // Keyboard and gamepad players get a sensible starting point; on touch a focus ring would
    // only be noise (and focusing a field would pop the on-screen keyboard).
    if ((screenChanged || overlayChanged) && !state.isTouch) {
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
