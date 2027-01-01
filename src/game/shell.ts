/**
 * The state the game shell's parts share (app.ts, sessions.ts, actions.ts): the store, the
 * current session and race, and the helpers that keep the presentation modules in line with them.
 */
import type { AppState, BestTimes, Screen, Settings } from '@/core/app';
import type { Flags } from '@/core/flags';
import type { NetSession, NetStatus, RaceSettings } from '@/core/net';
import type { TrackRuntime } from '@/core/track';
import type { SpeedClass, TrackId } from '@/core/types';
import type { AudioEngine, GameRenderer, InputManager, UiHandle, UiSound } from '@/core/view';
import {
  createGuestSession,
  createHostSession,
  createSoloSession,
  createTransport,
  type SessionOptions,
} from '@/net';
import { buildTrack } from '@/sim/track/build';
import { COUNTDOWN } from '@/sim/tuning';
import { getTrackDef } from '@/tracks';
import { menuLineup } from './flow';
import { forgetOwnRoom } from './last-room';
import type { RaceRunner } from './race';
import { bestsBySpeed, loadSave, sanitizeRaceSettings, storeSave, type StorageLike } from './settings';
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
  share?: (data: { title: string; url: string }) => Promise<void>;
  copyText?: (text: string) => Promise<void>;
  /**
   * Puts the room this device is in into the page address (?r=CODE), or takes it out (null) when
   * that room is gone for good, so that a reload never asks for a room that cannot be joined.
   */
  setAddressRoom?: (roomCode: string | null) => void;
  /** Keep the screen awake (true) or let it sleep again (false). */
  wakeLock?: (on: boolean) => void;
  /**
   * While on, the browser's Back (button or edge swipe) must not leave the page: the player is in
   * a room or a race. The page calls App.back() instead.
   */
  backGuard?: (on: boolean) => void;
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

  /** The best times of one speed class; the same object until one of them changes. */
  bestsFor(speed: SpeedClass): BestTimes;
  /** New best times for a speed class. The caller puts them on show and calls persist(). */
  keepBests(speed: SpeedClass, bests: BestTimes): void;
  reportProblem(text: string): void;
  /** Flashes a message; it clears itself after a few seconds (see expireToast). */
  toast(text: string): void;
  expireToast(nowMs: number): void;
  sound(name: UiSound): void;
  /** Writes settings, best times and the remembered race setup to the device. */
  persist(): void;
  /** The player chose these race settings: use them for the next room too, and remember them. */
  chooseRaceSettings(patch: Partial<RaceSettings>): void;
  profile(): { name: string; pilot: Settings['pilot'] };
  /** Pushes the settings to audio, input and renderer (URL flags win over saved values). */
  applySettings(settings: Settings): void;
  sessionOptions(): SessionOptions;
  roomOptions(): { laps?: number; cpuCount?: number };
  /** The built track, cached: building one takes a moment. */
  trackFor(id: TrackId): TrackRuntime;
  playMusic(key: 'menu' | TrackId): void;
  /**
   * The one place the HUD is told which track its minimap draws: the track of the race being
   * loaded, or null when that race is torn down (`runner` is the race that ended). Every HUD frame
   * of a race names the same track, and no frame follows the tear-down, so the outline can never
   * be of another track than the dots, nor outlive its race.
   */
  showTrack(track: TrackRuntime | null, runner?: RaceRunner): void;
  /** Side effects of a state change: tear-down, pause, touch controls, wake lock, menu backdrop. */
  sync(state: AppState): void;
  dropRace(): void;
  /** Leaves the current session (if any) without any of its handlers firing again. */
  dropSession(): void;
  resetToHome(patch?: Partial<AppState>): void;
  /**
   * The room from the link cannot be joined any more (left on purpose, removed by the host, or
   * it has ended): the home screen stops offering it and the address is cleaned.
   */
  forgetRoom(): void;
  /** The last attempt to join said the room is not there: giving up on it forgets it. */
  joinDead: boolean;
}

export function createShell(deps: AppDeps): Shell {
  const { flags, renderer, audio, input } = deps;
  const random = deps.random ?? Math.random;

  const save = loadSave(deps.storage, random, deps.prefersReducedMotion ?? false);
  // A first visit is given a random name and pilot: store them so they are the same next time.
  storeSave(deps.storage, save);

  let times = bestsBySpeed(save);
  const noTimes: BestTimes = {};
  const bestsFor = (speed: SpeedClass): BestTimes => times[speed] ?? noTimes;

  const store = createStore({
    screen: flags.room && !flags.solo ? 'join' : 'home',
    overlay: 'none',
    mode: null,
    settings: save.settings,
    bests: bestsFor(flags.speed ?? save.race?.speed ?? 'race'),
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

  /** The race setup to remember: what the player chose, never what a test flag forced. */
  let remembered: Partial<RaceSettings> = save.race ?? {};
  const tracks = new Map<TrackId, TrackRuntime>();
  let toastUntil = 0;
  // What the presentation modules were last told, so they are only told about changes.
  let shownLineup = '';
  let shownMusic: string | null = null;
  let controlsVisible = false;
  let pauseVisible = false;
  let wakeWanted = false;
  let guarded = false;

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
      // What was set up last time, unless the address says otherwise.
      ...remembered,
      ...(flags.speed ? { speed: flags.speed } : {}),
      ...(flags.level ? { cpu: flags.level } : {}),
    },

    bestsFor,
    keepBests(speed, bests) {
      times = { ...times, [speed]: bests };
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
      const any = Object.values(times).some((table) => Object.keys(table).length > 0);
      storeSave(deps.storage, {
        settings: state.settings,
        bests: state.bests,
        ...(any ? { times } : {}),
        race: remembered,
      });
    },
    chooseRaceSettings(patch) {
      shell.raceSettings = { ...shell.raceSettings, ...patch };
      remembered = sanitizeRaceSettings({ ...remembered, ...patch });
      shell.persist();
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
        onProblem: (text) => shell.reportProblem(text),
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

    showTrack(track, runner) {
      const ui = shell.ui;
      if (!ui) return;
      if (ui.setTrack) {
        ui.setTrack(track);
      } else if (!track && runner) {
        // A HUD that only listens to frames is sent a last, empty one.
        runner.hud.track = null;
        runner.hud.dots.length = 0;
        ui.updateHud(runner.hud);
      }
    },

    sync(state) {
      if (shell.race && !RACE_SCREENS.includes(state.screen)) shell.dropRace();
      const race = shell.race;
      // Any overlay over a solo race stops the clock: the pause menu, but also settings opened from it.
      if (race) race.setPaused(state.mode === 'solo' && state.screen === 'race' && state.overlay !== 'none');
      if (race) race.steerHelp = state.settings.steerAssist;

      const onTrack = state.screen === 'race' && !!race && state.overlay === 'none';
      // Driving controls only while there is something to drive: not for a spectator, and not once
      // the local kart has crossed the line and drives itself while the others race on.
      const controls = onTrack && race.myKart >= 0 && !race.ended && !race.localFinished;
      if (controls !== controlsVisible) {
        controlsVisible = controls;
        input.setRaceControlsVisible(controls);
      }
      // A phone has no Esc key: whenever the race is on screen there is a button to the race menu.
      if (onTrack !== pauseVisible) {
        pauseVisible = onTrack;
        input.setPauseButtonVisible?.(onTrack);
      }
      const wake = WAKE_SCREENS.includes(state.screen);
      if (wake !== wakeWanted) {
        wakeWanted = wake;
        deps.wakeLock?.(wake);
      }
      // From the tap that joins or opens a room until the player is home again, Back stays here.
      const guard = wake || shell.connecting;
      if (guard !== guarded) {
        guarded = guard;
        try {
          deps.backGuard?.(guard);
        } catch (error) {
          shell.reportProblem(`could not guard the back button: ${String(error)}`);
        }
      }
      // 'loading' is either a race about to replace the scene or a room being opened: leave the backdrop be.
      if (!race && state.screen !== 'loading') {
        const lineup = menuLineup(state.room, state.settings);
        // (the backdrop is built for calm or for movement, so a changed setting needs a new one)
        const key = JSON.stringify([lineup, state.settings.reducedMotion]);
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
      shell.showTrack(null, runner);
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
    joinDead: false,
    forgetRoom() {
      shell.joinDead = false;
      forgetOwnRoom(deps.storage);
      if (store.get().joinCode !== null) store.update({ joinCode: null });
      try {
        deps.setAddressRoom?.(null);
      } catch (error) {
        shell.reportProblem(`could not clean the address: ${String(error)}`);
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
  // A phone that passes for a laptop gives itself away with the first finger: the menus, the
  // settings on offer and "goes by itself" follow at once.
  input.onTouchChange = (isTouch) => {
    store.update({ isTouch });
    shell.applySettings(store.get().settings);
  };
  return shell;
}
