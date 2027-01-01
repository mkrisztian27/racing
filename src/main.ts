/**
 * Entry point: creates the presentation modules, hands them to the game shell (game/app.ts),
 * and connects the shell to the page — animation frames, visibility, errors, the test hook.
 */
import type { AppActions, AppState } from '@/core/app';
import { parseFlags } from '@/core/flags';
import type { GameRenderer } from '@/core/view';
import { GAME_TITLE } from '@/config';
import { createAudio } from '@/audio';
import { createApp, type App, type RaceSnapshot } from '@/game/app';
import { startLoop } from '@/game/browser/loop';
import { createDebugReadout, createProblemCard } from '@/game/browser/overlays';
import { browserShare, browserStorage, copyText, createWakeLock, deviceInfo } from '@/game/browser/platform';
import { createInput } from '@/input';
import { createRenderer } from '@/render';
import { mountUi } from '@/ui';

/** What browser tests (and curious players) can read and drive. See design §7.4. */
interface TestHook {
  /** 'boot', then the current screen; 'failed' when the game could not start. */
  phase: string;
  /** Frames per second over the last half second. */
  fps: number;
  webgl2: boolean;
  /** Uncaught errors and other problems, oldest first. */
  errors: string[];
  state(): AppState | null;
  race(): RaceSnapshot | null;
  diagnostics(): string;
  actions: AppActions | null;
}

declare global {
  interface Window {
    __nd: TestHook;
  }
}

const DEBUG_REFRESH_MS = 250;
const NO_WEBGL =
  `${GAME_TITLE} needs WebGL 2, and this browser could not start it. ` +
  'Try updating your browser, or open the link in Chrome, Safari, Firefox or Edge.';

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const uiRoot = document.querySelector<HTMLElement>('#ui')!;
const flags = parseFlags(window.location.search);
const problemCard = createProblemCard(document.body);

let app: App | null = null;
let bootFailed = false;
const bootErrors: string[] = [];
const hook: TestHook = {
  get phase() {
    return app ? app.store.get().screen : bootFailed ? 'failed' : 'boot';
  },
  get fps() {
    return app ? app.fps() : 0;
  },
  webgl2: false,
  get errors() {
    return app ? app.problems : bootErrors;
  },
  state: () => (app ? app.store.get() : null),
  race: () => (app ? app.race() : null),
  diagnostics: () => (app ? app.diagnostics() : bootErrors.join('\n')),
  get actions() {
    return app ? app.actions : null;
  },
};
window.__nd = hook;

function report(problem: string): void {
  if (app) app.reportProblem(problem);
  else bootErrors.push(problem);
}

// Nothing may fail silently: an error the code did not expect is recorded and shown, with a way on.
window.addEventListener('error', (event) => {
  report(`error: ${event.message}${event.filename ? ` (${event.filename.split('/').pop()}:${event.lineno})` : ''}`);
  problemCard.show('The game hit an unexpected error. Reloading usually fixes it.', { canContinue: true });
});
window.addEventListener('unhandledrejection', (event) => {
  const reason: unknown = event.reason;
  report(`unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`);
  problemCard.show('The game hit an unexpected error. Reloading usually fixes it.', { canContinue: true });
});

/** Stands in for the renderer when there is nothing to draw with and drawing is switched off anyway. */
function noRenderer(): GameRenderer {
  return {
    setOptions() {},
    resize() {},
    showMenu() {},
    loadRace: () => Promise.resolve(),
    setCamera() {},
    handleEvents() {},
    render() {},
    stats: () => ({ fps: 0, drawCalls: 0, triangles: 0, quality: 'low', resolutionScale: 1 }),
    dispose() {},
  };
}

/**
 * ?render=off — no graphics at all: nothing is built, compiled or drawn. For browser tests of the
 * game's logic on a machine without a GPU, where compiling a race scene takes many seconds.
 * (?render=0 builds and loads every scene and only skips drawing the frames.)
 */
const NO_GRAPHICS = new URLSearchParams(window.location.search).get('render') === 'off';

function makeRenderer(): GameRenderer | null {
  if (NO_GRAPHICS) return noRenderer();
  try {
    const renderer = createRenderer(canvas, { quality: flags.quality ?? 'auto', reducedMotion: false });
    hook.webgl2 = canvas.getContext('webgl2') !== null;
    return renderer;
  } catch (error) {
    report(`no WebGL: ${error instanceof Error ? error.message : String(error)}`);
    return flags.noRender ? noRenderer() : null;
  }
}

/** Marks the history entry that keeps Back from leaving the page while the player is in a room. */
const GUARD_STATE = 'nd-in-room';

function boot(renderer: GameRenderer): void {
  const audio = createAudio();
  const input = createInput(uiRoot);
  /** The room the address should name (see setAddressRoom); null = none. */
  let addressRoom: string | null | undefined;
  let backGuarded = false;
  const writeAddress = (): void => {
    if (addressRoom === undefined) return;
    // Only the room changes: every other switch in the address stays as it is.
    const url = new URL(window.location.href);
    if (addressRoom) url.searchParams.set('r', addressRoom);
    else url.searchParams.delete('r');
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
  };
  const guardEntry = (): boolean => (window.history.state as { nd?: unknown } | null)?.nd === GUARD_STATE;
  const game = createApp({
    flags,
    renderer,
    audio,
    input,
    storage: browserStorage(),
    baseUrl: window.location.origin + window.location.pathname,
    query: window.location.search,
    prefersReducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    share: browserShare(),
    copyText,
    wakeLock: createWakeLock(),
    setAddressRoom: (roomCode) => {
      addressRoom = roomCode;
      writeAddress();
    },
    // One extra history entry while in a room: Back (an edge swipe on a phone, the Back key)
    // lands on the entry below, which is this same page, instead of leaving it.
    backGuard: (on) => {
      backGuarded = on;
      if (on && !guardEntry()) window.history.pushState({ nd: GUARD_STATE }, '');
    },
    deviceInfo,
  });
  app = game;
  game.setUi(mountUi(uiRoot, game.store, game.actions));

  window.addEventListener('popstate', () => {
    // The entry Back landed on may carry an older address: it names the room it should.
    writeAddress();
    if (!backGuarded) return;
    if (!guardEntry()) window.history.pushState({ nd: GUARD_STATE }, '');
    game.back();
  });

  input.onPause = () => {
    // Esc (or the pause button) opens and closes the pause menu. Only a solo race actually stops.
    const { screen, overlay } = game.store.get();
    if (screen !== 'race') return;
    game.actions.setOverlay(overlay === 'pause' ? 'none' : 'pause');
  };

  // Browsers only start sound from a tap or a key press; every one of them is a chance to.
  const unlock = (): void => audio.unlock();
  window.addEventListener('pointerup', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });

  document.addEventListener('visibilitychange', () => {
    game.setHidden(document.hidden);
    if (document.hidden) audio.suspend();
    else audio.resume();
  });

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    report('WebGL context lost');
    problemCard.show('The browser reset the graphics (this can happen when memory runs low). Reload to carry on.');
  });

  // The drawing buffer follows the canvas's CSS size. It is checked every frame rather than on `resize`
  // events: that also covers turning the phone, mobile toolbars sliding away and the window moving to a
  // screen with another pixel ratio, none of which reliably fire `resize` once the final size is known.
  let width = 0;
  let height = 0;
  let pixelRatio = 0;
  const fitToCanvas = (): void => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const pr = window.devicePixelRatio || 1;
    if (w === 0 || h === 0 || (w === width && h === height && pr === pixelRatio)) return;
    width = w;
    height = h;
    pixelRatio = pr;
    renderer.resize();
  };

  const debug = flags.debug ? createDebugReadout(document.body) : null;
  let debugAt = 0;

  startLoop(
    (dt, hidden) => {
      if (!hidden) fitToCanvas();
      game.frame(dt, hidden);
      if (debug && !hidden) {
        const now = performance.now();
        if (now - debugAt >= DEBUG_REFRESH_MS) {
          debugAt = now;
          debug.set(game.debugLines());
        }
      }
    },
    () => game.backgroundTickMs(),
  );

  game.start();
}

const renderer = makeRenderer();
if (renderer) {
  boot(renderer);
} else {
  bootFailed = true;
  problemCard.show(NO_WEBGL);
}
