/**
 * Entry point: creates the presentation modules, hands them to the game shell (game/app.ts),
 * and connects the shell to the page — animation frames, visibility, errors, the test hook.
 */
import type { AppActions, AppState } from '@/core/app';
import { parseFlags } from '@/core/flags';
import { RELOAD_TO_PLAY } from '@/core/net';
import type { GameRenderer } from '@/core/view';
import { GAME_TITLE } from '@/config';
import { createAudio } from '@/audio';
import { createApp, type App, type RaceSnapshot } from '@/game/app';
import { isOwnError, isOwnRejection } from '@/game/browser/errors';
import { watchGraphics } from '@/game/browser/graphics';
import { startLoop } from '@/game/browser/loop';
import { createDebugReadout, createNotice, createProblemCard } from '@/game/browser/overlays';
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

const UNEXPECTED = 'The game hit an unexpected error. Reloading usually fixes it.';
/** After "Keep playing", further errors are only recorded for this long: the player has been told. */
const TOLD_QUIET_MS = 30_000;
let quietUntil = 0;
problemCard.onDismiss = (tag) => {
  if (tag === 'error') quietUntil = performance.now() + TOLD_QUIET_MS;
};

/** A host who reloads ends the room for everyone in it: the card says so and leads with carrying on. */
function reloadCost(): string | undefined {
  return app?.store.get().mode === 'host' ? 'Reloading closes your room for everyone in it.' : undefined;
}

/** The page's own "Loading..." line (index.html) has done its work, however the start turned out. */
function endLoadingLine(): void {
  document.querySelector('#boot')?.remove();
}

function showUnexpected(): void {
  endLoadingLine();
  if (performance.now() < quietUntil) return;
  problemCard.show(UNEXPECTED, { canContinue: true, reloadCost: reloadCost(), tag: 'error' });
}

// Nothing may fail silently: every error the code did not expect is recorded. The card is for the
// game's own errors only. A page opened inside a chat app's browser shares the window with scripts
// that app injects; their failures are none of the player's business and stop nothing.
window.addEventListener('error', (event) => {
  const thrown: unknown = event.error;
  const own = isOwnError(
    {
      message: event.message ?? '',
      filename: event.filename ?? '',
      stack: thrown instanceof Error ? thrown.stack : undefined,
    },
    window.location.origin,
  );
  const where = event.filename ? ` (${event.filename.split('/').pop()}:${event.lineno})` : '';
  report(`${own ? 'error' : 'error outside the game'}: ${event.message}${where}`);
  if (own) showUnexpected();
});
window.addEventListener('unhandledrejection', (event) => {
  const reason: unknown = event.reason;
  const own = isOwnRejection(reason, window.location.origin);
  const text = reason instanceof Error ? reason.message : String(reason);
  report(`${own ? 'unhandled rejection' : 'unhandled rejection outside the game'}: ${text}`);
  if (own) showUnexpected();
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

/** Asks the browser for WebGL 2 on a canvas of its own, so that the game's canvas stays untouched. */
function hasWebgl2(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    // Hand the context straight back: browsers allow a page only a handful.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** null = this browser has no WebGL 2 (the renderer itself would quietly draw nothing). */
function makeRenderer(): GameRenderer | null {
  if (NO_GRAPHICS) return noRenderer();
  if (!hasWebgl2()) {
    report('no WebGL 2 in this browser');
    return flags.noRender ? noRenderer() : null;
  }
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
  const pushGuard = (): void => window.history.pushState({ nd: GUARD_STATE }, '');
  /** Our own history.back() is on its way (see backGuard): the popstate it causes is not the player's. */
  let droppingGuard = false;
  // A reloaded page starts on the entry it was reloaded on. If that was the guard, the entry below
  // belongs to the page before the reload: it is no guard any more, and going back to it loads anew.
  if (guardEntry()) window.history.replaceState(null, '');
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
      if (on) {
        if (!guardEntry() && !droppingGuard) pushGuard();
      } else if (guardEntry() && !droppingGuard) {
        // Out of the room: take the extra entry away again, or the next Back would do nothing.
        droppingGuard = true;
        window.history.back();
      }
    },
    deviceInfo,
  });
  app = game;
  game.setUi(mountUi(uiRoot, game.store, game.actions));

  // A page older than the site cannot fetch the multiplayer code, and trying again cannot help:
  // say so once per attempt, with the button that does. (The join card carries its own.)
  let staleTold: unknown = null;
  game.store.subscribe((state) => {
    const net = state.net;
    if (net === staleTold || net.state !== 'failed' || net.error !== RELOAD_TO_PLAY) return;
    staleTold = net;
    if (state.screen === 'join') return;
    problemCard.show('Reload the page to play with friends.', {
      title: 'The game was updated',
      canContinue: true,
      continueLabel: 'Not now',
      tag: 'stale',
    });
  });

  window.addEventListener('popstate', () => {
    // The entry Back landed on may carry an older address: it names the room it should.
    writeAddress();
    if (droppingGuard) {
      droppingGuard = false;
      // Back in a room before the entry was gone: it is needed after all.
      if (backGuarded && !guardEntry()) pushGuard();
      return;
    }
    if (!backGuarded) return;
    if (!guardEntry()) pushGuard();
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

  // The browser can take the graphics away (memory pressure, a long time in the background) and
  // hands them back by itself; the renderer then rebuilds. Reload is the last resort, not the first.
  const notice = createNotice(document.body);
  const graphics = watchGraphics(
    {
      note: (on) => (on ? notice.show('Graphics are restarting…') : notice.hide()),
      gaveUp: () =>
        problemCard.show('The graphics have not come back. Reloading usually fixes it.', {
          canContinue: true,
          reloadCost: reloadCost(),
          tag: 'graphics',
        }),
      recovered: () => problemCard.hide('graphics'),
      after: (fn, ms) => {
        const timer = window.setTimeout(fn, ms);
        return () => window.clearTimeout(timer);
      },
    },
    !document.hidden,
  );
  document.addEventListener('visibilitychange', () => graphics.visible(!document.hidden));
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    report('WebGL context lost');
    graphics.lost();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    report('WebGL context restored');
    graphics.restored();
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
  // No 3D at all. The menus need none, so the player can still look around (and read what is wrong
  // instead of staring at a black page); a race would show only its dials.
  try {
    boot(noRenderer());
  } catch (error) {
    bootFailed = true;
    report(`could not start: ${error instanceof Error ? error.message : String(error)}`);
  }
  problemCard.show(NO_WEBGL, {
    title: 'No 3D graphics',
    canContinue: !bootFailed,
    continueLabel: 'Open the menus anyway',
    tag: 'no-webgl',
  });
}
endLoadingLine();
