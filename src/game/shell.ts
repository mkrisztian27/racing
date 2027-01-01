/**
 * The state the game shell's parts share (app.ts, sessions.ts, actions.ts): the store, the
 * current session and race, and the helpers that keep the presentation modules in line with them.
 */
import type { AppState, Screen, Settings } from '@/core/app';
import type { Flags } from '@/core/flags';
import type { NetSession, NetStatus, RaceSettings } from '@/core/net';
import type { TrackRuntime } from '@/core/track';
import type { TrackId } from '@/core/types';
import type { AudioEngine, GameRenderer, InputManager, UiHandle, UiSound } from '@/core/view';
import { createGuestSession, createHostSession, createSoloSession, createTransport, type SessionOptions } from '@/net';
import { buildTrack } from '@/sim/track/build';
import { COUNTDOWN } from '@/sim/tuning';
import { getTrackDef } from '@/tracks';
import { menuLineup } from './flow';
import type { RaceRunner } from './race';
import { loadSave, storeSave, type StorageLike } from './settings';
import { createStore, type WritableStore } from './store';

/** The session factories, replaceable in tests. */
export interface NetFactories {
  createSoloSession: typeof createSoloSession;
  createHostSession: typeof createHostSession;
  createGuestSession: typeof createGuestSession;
  createTransport: typeof createTransport;
}

export interface AppDeps {
  flags: Flags;
  renderer: GameRenderer;
  audio: AudioEngine;
  input: InputManager;
  /** null when the browser offers no storage. */
  storage: StorageLike | null;
  /** The page address without query or fragment; a share link is this plus ?r=CODE. */
  baseUrl: string;
  /** The page's query string, for the diagnostics. */
  query?: string;
  prefersReducedMotion?: boolean;
  random?: () => number;
  /** The native share sheet, where there is one. Rejects when dismissed. */
  share?: (data: { title: string; text: string; url: string }) => Promise<void>;
  copyText?: (text: string) => Promise<void>;
  /** Keep the screen awake (true) or let it sleep again (false). */
  wakeLock?: (on: boolean) => void;
  /** Browser and screen facts for the diagnostics block. */
  deviceInfo?: () => string[];
  net?: NetFactories;
}

export const OFFLINE: NetStatus = { state: 'offline', error: null, hostSilent: false, rttMs: 0 };
export const CONNECTING: NetStatus = { state: 'connecting', error: null, hostSilent: false, rttMs: 0 };
export const failed = (error: string): NetStatus => ({ state: 'failed', error, hostSilent: false, rttMs: 0 });

const TOAST_MS = 4000;
const MAX_PROBLEMS = 20;
/** With ?skipintro=1 GO comes right after the countdown, with a moment for the first frames. */
const SKIP_INTRO_GO_DELAY_MS = COUNTDOWN * 1000 + 200;
/** From the lobby on, a phone must not go to sleep (design §18.5). */
const WAKE_SCREENS: readonly Screen[] = ['lobby', 'loading', 'race', 'results', 'draft', 'podium'];
const RACE_SCREENS: readonly Screen[] = ['loading', 'race', 'results'];

export interface Shell {
  readonly deps: AppDeps;
  readonly flags: Flags;
  readonly net: NetFactories;
  readonly random: () => number;
  readonly store: WritableStore;
  /** Problems seen so far (uncaught errors, failed loads), oldest first. */
  readonly problems: string[];

  ui: UiHandle | null;
  session: NetSession | null;
  race: RaceRunner | null;
  /** Bumped whenever a pending connection attempt stops being wanted. */
  attempt: number;
  connecting: boolean;
  /** Race settings chosen on this device, kept for the next room it opens. */
  raceSettings: Partial<RaceSettings>;

  reportProblem(text: string): void;
  /** Flashes a message; it clears itself after a few seconds (see expireToast). */
  toast(text: string): void;
  expireToast(nowMs: number): void;
  sound(name: UiSound): void;
  /** Writes settings and best times to the device. */
  persist(): void;
  profile(): { name: string; pilot: Settings['pilot'] };
  /** Pushes the settings to audio, input and renderer (URL flags win over saved values). */
  applySettings(settings: Settings): void;
  sessionOptions(): SessionOptions;
  roomOptions(): { laps?: number; cpuCount?: number };
  /** The built track, cached: building one takes a moment. */
  trackFor(id: TrackId): TrackRuntime;
  playMusic(key: 'menu' | TrackId): void;
  /** Side effects of a state change: tear-down, pause, touch controls, wake lock, menu backdrop. */
  sync(state: AppState): void;
  dropRace(): void;
  /** Leaves the current session (if any) without any of its handlers firing again. */
  dropSession(): void;
  resetToHome(patch?: Partial<AppState>): void;
}

export function createShell(deps: AppDeps): Shell {
  const { flags, renderer, audio, input } = deps;
  const random = deps.random ?? Math.random;

  const save = loadSave(deps.storage, random, deps.prefersReducedMotion ?? false);
  // A first visit is given a random name and pilot: store them so they are the same next time.
  storeSave(deps.storage, save);

  const store = createStore({
    screen: flags.room && !flags.solo ? 'join' : 'home',
    overlay: 'none',
    mode: null,
    settings: save.settings,
    bests: save.bests,
    room: null,
    myPlayerId: null,
    shareUrl: null,
    joinCode: flags.room,
    net: OFFLINE,
    results: null,
    loadingText: null,
    toast: null,
    isTouch: input.isTouch,
    canControl: false,
  });

  const tracks = new Map<TrackId, TrackRuntime>();
  let toastUntil = 0;
  // What the presentation modules were last told, so they are only told about changes.
  let shownLineup = '';
  let shownMusic: string | null = null;
  let controlsVisible = false;
  let wakeWanted = false;

  const shell: Shell = {
    deps,
    flags,
    net: deps.net ?? { createSoloSession, createHostSession, createGuestSession, createTransport },
    random,
    store,
    problems: [],
    ui: null,
    session: null,
    race: null,
    attempt: 0,
    connecting: false,
    raceSettings: {
      ...(flags.speed ? { speed: flags.speed } : {}),
      ...(flags.level ? { cpu: flags.level } : {}),
    },

    reportProblem(text) {
      if (shell.problems.length >= MAX_PROBLEMS) shell.problems.shift();
      shell.problems.push(text);
    },
    toast(text) {
      toastUntil = performance.now() + TOAST_MS;
      store.update({ toast: text });
    },
    expireToast(nowMs) {
      if (store.get().toast !== null && nowMs >= toastUntil) store.update({ toast: null });
    },
    sound(name) {
      audio.ui(name);
    },
    persist() {
      const state = store.get();
      storeSave(deps.storage, { settings: state.settings, bests: state.bests });
    },
    profile() {
      const { name, pilot } = store.get().settings;
      return { name, pilot };
    },
    applySettings(s) {
      audio.setVolumes(flags.mute ? 0 : s.musicVolume, flags.mute ? 0 : s.sfxVolume);
      input.setOptions({
        autoAccel: s.autoAccel === 'on' || (s.autoAccel === 'auto' && input.isTouch),
        touchScheme: s.touchScheme,
        steerAssist: s.steerAssist,
      });
      renderer.setOptions({ quality: flags.quality ?? s.quality, reducedMotion: s.reducedMotion });
    },
    sessionOptions() {
      return {
        ...(flags.seed !== null ? { seed: flags.seed } : {}),
        ...(flags.skipIntro ? { goDelayMs: SKIP_INTRO_GO_DELAY_MS } : {}),
        autopilot: flags.autopilot,
      };
    },
    roomOptions() {
      return {
        ...(flags.laps !== null ? { laps: flags.laps } : {}),
        ...(flags.cpuCount !== null ? { cpuCount: flags.cpuCount } : {}),
      };
    },
    trackFor(id) {
      let track = tracks.get(id);
      if (!track) {
        track = buildTrack(getTrackDef(id));
        tracks.set(id, track);
      }
      return track;
    },
    playMusic(key) {
      if (shownMusic === key) return;
      shownMusic = key;
      audio.playMusic(key === 'menu' ? 'menu' : shell.trackFor(key).def.music);
    },

    sync(state) {
      if (shell.race && !RACE_SCREENS.includes(state.screen)) shell.dropRace();
      const race = shell.race;
      // Any overlay over a solo race stops the clock: the pause menu, but also settings opened from it.
      if (race) race.setPaused(state.mode === 'solo' && state.screen === 'race' && state.overlay !== 'none');
      if (race) race.steerHelp = state.settings.steerAssist;

      const controls = state.screen === 'race' && !!race && race.myKart >= 0 && !race.ended && state.overlay === 'none';
      if (controls !== controlsVisible) {
        controlsVisible = controls;
        input.setRaceControlsVisible(controls);
      }
      const wake = WAKE_SCREENS.includes(state.screen);
      if (wake !== wakeWanted) {
        wakeWanted = wake;
        deps.wakeLock?.(wake);
      }
      // 'loading' is either a race about to replace the scene or a room being opened: leave the backdrop be.
      if (!race && state.screen !== 'loading') {
        const lineup = menuLineup(state.room, state.settings);
        const key = JSON.stringify(lineup);
        if (key !== shownLineup) {
          shownLineup = key;
          renderer.showMenu(lineup);
        }
        shell.playMusic('menu');
      }
    },

    dropRace() {
      const runner = shell.race;
      if (!runner) return;
      shell.race = null;
      runner.dispose();
      shell.ui?.setTrack?.(null);
      audio.update(null, -1, 0);
      shownLineup = ''; // the race scene is still on screen: the next sync puts the menu backdrop back
    },
    dropSession() {
      shell.dropRace();
      const s = shell.session;
      if (!s) return;
      shell.session = null;
      s.handlers = {};
      try {
        s.leave();
      } catch (error) {
        shell.reportProblem(`leaving the room failed: ${String(error)}`);
      }
    },
    resetToHome(patch = {}) {
      store.update({
        screen: 'home',
        overlay: 'none',
        mode: null,
        room: null,
        myPlayerId: null,
        shareUrl: null,
        results: null,
        loadingText: null,
        canControl: false,
        net: OFFLINE,
        ...patch,
      });
    },
  };
  return shell;
}
