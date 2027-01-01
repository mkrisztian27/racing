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
  const ctx: UiContext = { actions, get: () => store.get(), toast: (text) => toast.show(text) };
  const screens = slot(screenLayer, SCREENS, ctx);
  const overlays = slot(overlayLayer, OVERLAYS, ctx);
  const top = (): View | null => overlays.view ?? screens.view;

  const nav = createMenuNav({
    scope: () => top()?.el ?? null,
    back: () => top()?.back?.(),
    enter: () => top()?.primary?.()?.click(),
  });

  let offeredHowTo = false;
  let disposed = false;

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

    if (state.toast !== null) toast.show(state.toast, () => actions.dismissToast());

    // Keyboard and gamepad players get a sensible starting point; on touch a focus ring would
    // only be noise (and focusing a field would pop the on-screen keyboard).
    if ((screenChanged || overlayChanged) && !state.isTouch) {
      top()?.primary?.()?.focus({ preventScroll: true });
    }

    // The how-to card shows itself once, at the first quiet moment before a race: the solo setup
    // screen or the lobby. Deferred so that no action runs inside the store's own notification.
    if (
      !offeredHowTo &&
      !state.settings.seenHowTo &&
      state.overlay === 'none' &&
      (state.screen === 'setup' || state.screen === 'lobby')
    ) {
      offeredHowTo = true;
      queueMicrotask(() => {
        if (!disposed && !store.get().settings.seenHowTo) actions.setOverlay('howto');
      });
    }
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
