/**
 * Application state and actions: the contract between the UI (DOM screens and HUD) and the game
 * layer. The UI renders from AppState and calls AppActions; it never reaches into the simulation
 * or the network. Per-frame race data arrives separately as a HudFrame.
 */
import type { CupState, LobbyState, NetStatus, RaceSettings } from './net';
import type { RaceResult } from './sim';
import type { ItemId, PilotId, Quality, SpeedClass, TrackId } from './types';

export type Screen = 'home' | 'join' | 'setup' | 'lobby' | 'loading' | 'race' | 'results' | 'draft' | 'podium';
export type Overlay = 'none' | 'settings' | 'howto' | 'pause';
export type TouchScheme = 'pad' | 'buttons' | 'tilt';

/** Remembered on the device (localStorage). */
export interface Settings {
  name: string;
  pilot: PilotId;
  /** 'auto' = on for touch devices, off for keyboard and gamepad. */
  autoAccel: 'auto' | 'on' | 'off';
  steerAssist: boolean;
  touchScheme: TouchScheme;
  /** 0..1 */
  musicVolume: number;
  sfxVolume: number;
  quality: 'auto' | Quality;
  reducedMotion: boolean;
  seenHowTo: boolean;
}

export type BestTimes = Partial<Record<TrackId, { lap: number; race: number }>>;
/** Best times are kept per speed class: a lap on Hyper is no measure for one on Cruise. */
export type BestTimesBySpeed = Partial<Record<SpeedClass, BestTimes>>;

export interface ResultsState {
  trackId: TrackId;
  results: RaceResult[];
  /** Cup standings after this race, or null for a single race. */
  cup: CupState | null;
  /** The entrant id of this device's player ('' for a spectator). */
  me: string;
  newBestLap: boolean;
  newBestRace: boolean;
  /**
   * Optional. This device's best race time here (this speed class, no upgrades), this race
   * included, in seconds. Absent when this race could not count as one (a cup race with upgrades,
   * a spectator).
   */
  bestTime?: number;
  /**
   * Optional. Estimated finishing times in seconds, by kart id, for karts that were still racing
   * when the race ended (from the distance they had left and their pace). 0 = still racing, but no
   * honest time can be named (it had hardly moved): it reads "Still racing". A kart that neither
   * finished nor has an entry here dropped out: it reads "Did not finish".
   */
  estimates?: Record<number, number>;
}

export interface AppState {
  screen: Screen;
  overlay: Overlay;
  /** null on the home screen. */
  mode: 'solo' | 'host' | 'guest' | null;
  settings: Settings;
  /** Best times by track, for the speed class the room is set to (or was last used here). */
  bests: BestTimes;
  /** The room: players, race settings, cup and draft. Present in solo too (a room of one). */
  room: LobbyState | null;
  myPlayerId: string | null;
  /** Link to share, when hosting. */
  shareUrl: string | null;
  /** Room code from the page URL (?r=CODE), if any. */
  joinCode: string | null;
  net: NetStatus;
  results: ResultsState | null;
  /** Text under the spinner on the loading screen. */
  loadingText: string | null;
  /** A short message to flash, e.g. "Link copied". */
  toast: string | null;
  isTouch: boolean;
  /** True when this device may change settings and start races (solo or host). */
  canControl: boolean;
}

/** Everything the UI can ask for. All calls are safe in any state; irrelevant ones do nothing. */
export interface AppActions {
  goHome(): void;
  /** Home → solo setup screen. */
  openSolo(): void;
  /** Home → create a room and open the lobby as host. */
  createRoom(): void;
  /** Join card → connect to the room. */
  joinRoom(code: string): void;
  leaveRoom(): void;
  setRaceSettings(patch: Partial<RaceSettings>): void;
  /** Start the race (solo setup or host lobby). */
  startRace(): void;
  /** After results / draft / podium: move on. */
  advance(): void;
  kick(playerId: string): void;
  pickUpgrade(card: number): void;
  setProfile(patch: { name?: string; pilot?: PilotId }): void;
  setSettings(patch: Partial<Settings>): void;
  setOverlay(overlay: Overlay): void;
  /** Solo only. */
  pause(): void;
  resume(): void;
  restartRace(): void;
  quitRace(): void;
  /** Share or copy the room link. Resolves with what happened, for the toast. */
  share(): Promise<'shared' | 'copied' | 'failed'>;
  /** Copies a plain-text diagnostics block (frame rate, quality, connection, browser). True when copied. */
  copyDiagnostics(): Promise<boolean>;
  dismissToast(): void;
  /**
   * Optional. The host's clock in ms (NetSession.hostNow), for the draft countdown. Without it the
   * UI estimates the time left from the moment it first saw each pick begin.
   */
  hostNow?(): number;
  /**
   * Optional. The diagnostics readout as plain text (frame rate, quality tier, resolution scale,
   * connection, round trip, browser). The UI copies it to the clipboard from Settings; without
   * it the UI copies only what it can see itself (connection, settings, browser, screen).
   */
  diagnostics?(): string;
}

export interface AppStore {
  get(): AppState;
  /** Calls the listener after every change. Returns an unsubscribe function. */
  subscribe(listener: (state: AppState) => void): () => void;
}

export interface MinimapDot {
  /** Position in the minimap's [0,1] space. */
  x: number;
  y: number;
  seat: number;
  me: boolean;
  human: boolean;
}

export interface StandingRow {
  name: string;
  seat: number;
  rank: number;
  me: boolean;
  human: boolean;
  finished: boolean;
  /** Race time if finished, else -1. */
  time: number;
}

/** What the HUD shows this frame. Built by the game layer from the World. */
export interface HudFrame {
  /** 3, 2, 1, 0 (= GO, shown briefly) or null when no countdown is showing. */
  countdown: number | null;
  rank: number;
  total: number;
  lap: number;
  laps: number;
  /** Race time in seconds (0 before GO). */
  time: number;
  lastLap: number;
  bestLap: number;
  item: ItemId;
  itemCount: number;
  /** True while the roulette is spinning. */
  rolling: boolean;
  speed: number;
  topSpeed: number;
  boosting: boolean;
  driftTier: number;
  wrongWay: boolean;
  /** Something is coming for this kart. */
  warning: 'none' | 'seeker' | 'comet';
  /** 0..1, how close the threat is. */
  warningLevel: number;
  finalLap: boolean;
  finished: boolean;
  spectating: boolean;
  hostSilent: boolean;
  /**
   * Optional. Seconds until the race ends for this kart although it has not finished: the time the
   * others get after the first person finishes, or the last seconds before a race nobody is
   * driving is called off (design §6.4). Null or absent when no such clock is running.
   */
  endsIn?: number | null;
  /** Optional. The track being raced: the HUD draws its minimap outline from it, so the dots and the outline can never be of different tracks. */
  track?: import('./track').TrackRuntime | null;
  dots: MinimapDot[];
  standings: StandingRow[];
}
