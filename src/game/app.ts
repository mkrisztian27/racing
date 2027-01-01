/**
 * The game shell: the app store, every action the UI can ask for, and the glue between a
 * NetSession (solo, host or guest: one code path) and the race on this device.
 *
 * Nothing here touches the DOM, so the whole flow also runs in Node tests; the page-specific
 * parts (animation frames, wake lock, share sheet, overlays) are passed in or live in ./browser.
 *
 *   shell.ts     shared state and the helpers that keep render / audio / input in line with it
 *   sessions.ts  opening sessions; the session handlers (screen flow, race lifecycle)
 *   actions.ts   AppActions
 *   race.ts      one race: stepping on the host clock, camera, HUD, events
 */
import type { AppActions, AppStore } from '@/core/app';
import type { RaceSettings } from '@/core/net';
import type { UiHandle } from '@/core/view';
import { createActions } from './actions';
import { debugLines, formatDiagnostics, type DiagnosticsInput } from './diagnostics';
import { formatTime } from './messages';
import { createSessions } from './sessions';
import { createShell, type AppDeps } from './shell';

export type { AppDeps, NetFactories } from './shell';

/** What browser tests read through window.__nd.race(). */
export interface RaceSnapshot {
  /** Seconds since GO; negative during the countdown. */
  time: number;
  /** 'countdown' | 'racing' | 'over' */
  phase: string;
  /** -1 for a spectator. */
  myKart: number;
  laps: number;
  paused: boolean;
  karts: RaceSnapshotKart[];
}

export interface RaceSnapshotKart {
  id: number;
  /** The player id for a person, 'cpu:N' for a computer driver. */
  entrant: string;
  /** 'local' | 'ai' | 'remote' */
  control: string;
  /** Cup upgrades this kart carries in this race. */
  upgrades: string[];
  lap: number;
  progress: number;
  rank: number;
  finished: boolean;
  /** m/s along the kart's nose. */
  speed: number;
  boosting: boolean;
  /** The held item (an ItemId; 0 = none). */
  item: number;
  x: number;
  y: number;
  z: number;
}

export interface App {
  readonly store: AppStore;
  readonly actions: AppActions;
  /** Problems seen so far (uncaught errors, failed loads), oldest first. */
  readonly problems: string[];
  setUi(ui: UiHandle | null): void;
  /** Applies the settings and the URL flags (solo race, auto-host). Call once. */
  start(): void;
  /** One animation frame, or one timer tick while the page is hidden. `dt` in real seconds. */
  frame(dt: number, hidden: boolean): void;
  setHidden(hidden: boolean): void;
  /**
   * The browser's Back was pressed while the player is in a room or a race (see AppDeps.backGuard).
   * It never leaves: it closes an open card, opens the race menu, or says how to leave.
   */
  back(): void;
  /** How often frame() must keep being called while the page is hidden, in ms; 0 = not at all. */
  backgroundTickMs(): number;
  fps(): number;
  race(): RaceSnapshot | null;
  debugLines(): string[];
  diagnostics(): string;
  reportProblem(text: string): void;
  dispose(): void;
}

/** Sessions ask for this "about once a second" for clock sync, timeouts and draft timers. */
const SESSION_UPDATE_MS = 500;
const FPS_WINDOW_MS = 500;

export function createApp(deps: AppDeps): App {
  const shell = createShell(deps);
  const { flags, store } = shell;
  const { renderer, audio } = deps;
  const sessions = createSessions(shell);
  const actions = createActions(shell, sessions, diagnostics);

  let lastSessionUpdate = 0;
  let fpsFrames = 0;
  let fpsSince = performance.now();
  let fpsValue = 0;

  function frame(dt: number, hidden: boolean): void {
    const now = performance.now();
    shell.expireToast(now);
    if (shell.session && now - lastSessionUpdate >= SESSION_UPDATE_MS) {
      lastSessionUpdate = now;
      shell.session.update();
    }

    const runner = shell.race;
    let draw = !hidden;
    let alpha = 0;
    if (runner) {
      const result = runner.frame(dt, hidden);
      draw = draw && result.draw;
      alpha = result.alpha;
    }
    if (hidden) return;

    fpsFrames++;
    if (now - fpsSince >= FPS_WINDOW_MS) {
      fpsValue = Math.round((fpsFrames * 1000) / (now - fpsSince));
      fpsFrames = 0;
      fpsSince = now;
    }

    // The race may have been torn down by a session handler during the frame.
    const driving = !!runner && shell.race === runner && runner.loaded && !runner.ended && !runner.paused;
    audio.update(driving ? runner.world : null, driving ? runner.myKart : -1, dt);
    if (draw && !flags.noRender) renderer.render(alpha, dt);
  }

  function raceSnapshot(): RaceSnapshot | null {
    const runner = shell.race;
    if (!runner) return null;
    const world = runner.world;
    return {
      time: world.time,
      phase: world.phase,
      myKart: runner.myKart,
      laps: world.setup.laps,
      paused: runner.paused,
      karts: world.karts.map((k) => ({
        id: k.id,
        entrant: k.setup.entrant,
        control: k.control,
        upgrades: [...k.setup.upgrades],
        lap: k.lap,
        progress: k.progress,
        rank: k.rank,
        finished: k.finished,
        speed: k.speed,
        boosting: k.boostT > 0,
        item: k.item,
        x: k.pos.x,
        y: k.pos.y,
        z: k.pos.z,
      })),
    };
  }

  function diagnosticsInput(): DiagnosticsInput {
    const runner = shell.race;
    return {
      state: store.get(),
      fps: fpsValue,
      render: renderer.stats(),
      steps: runner ? runner.stepsLastFrame : 0,
      race: runner
        ? `${runner.setup.trackId}, ${runner.world.karts.length} karts, ${runner.world.phase}, ${formatTime(Math.max(0, runner.world.time))}`
        : null,
      query: deps.query ?? '',
      device: deps.deviceInfo?.() ?? [],
      problems: shell.problems,
    };
  }

  function diagnostics(): string {
    return formatDiagnostics(diagnosticsInput());
  }

  const unsubscribe = store.subscribe(shell.sync);

  return {
    store,
    actions,
    problems: shell.problems,
    setUi(handle) {
      shell.ui = handle;
    },
    start() {
      shell.applySettings(store.get().settings);
      if (flags.solo) {
        const settings: Partial<RaceSettings> = { ...shell.raceSettings, mode: 'single', track: flags.solo };
        shell.raceSettings = settings;
        sessions.startSolo(settings, 'loading').startRace();
        return;
      }
      shell.sync(store.get());
      if (flags.autoHost && !flags.room) actions.createRoom();
    },
    frame,
    setHidden(hidden) {
      const state = store.get();
      // A solo race waits for the player; a multiplayer race cannot.
      if (hidden && state.mode === 'solo' && state.screen === 'race' && state.overlay === 'none') actions.setOverlay('pause');
      if (!hidden) shell.race?.pageShown();
    },
    back() {
      const state = store.get();
      if (state.overlay !== 'none') {
        actions.setOverlay('none');
      } else if (state.screen === 'race') {
        actions.setOverlay('pause');
      } else if (state.mode !== null && state.mode !== 'solo') {
        shell.toast('You are still in the race room. Use Leave to go.');
      } else if (state.screen === 'join' && shell.connecting) {
        shell.toast('Still connecting…');
      }
    },
    backgroundTickMs() {
      const s = shell.session;
      // Getting into a room: the page may be hidden before there is a session to keep alive, and the
      // loop asks again only on these ticks. Without them a friend who joins and switches back to
      // the chat is silent, and is dropped and let in again every few seconds.
      if (!s) return shell.connecting ? 250 : 0;
      if (s.role === 'solo') return 0;
      return shell.race && !shell.race.ended ? 16 : 250;
    },
    fps: () => fpsValue,
    race: raceSnapshot,
    debugLines: () => debugLines(diagnosticsInput()),
    diagnostics,
    reportProblem: shell.reportProblem,
    dispose() {
      shell.attempt++;
      unsubscribe();
      shell.dropSession();
    },
  };
}
