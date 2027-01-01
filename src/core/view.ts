/**
 * Interfaces the game layer calls on the presentation modules. Each module exports one factory
 * (named in the comments) from its index.ts; the modules never import each other.
 */
import type { AppActions, AppStore, HudFrame, TouchScheme } from './app';
import type { InputState } from './input';
import type { IWorld, SimEvent } from './sim';
import type { MusicDef, TrackRuntime } from './track';
import type { ItemId, PilotId, Quality } from './types';

// ---- render/index.ts: createRenderer(canvas, options): GameRenderer -----------------------------

export type CameraMode = 'chase' | 'lookBack' | 'intro' | 'finish' | 'spectate';

export interface RenderStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  quality: Quality;
  /** Fraction of the device resolution being rendered (dynamic resolution). */
  resolutionScale: number;
}

export interface RendererOptions {
  quality: 'auto' | Quality;
  reducedMotion: boolean;
}

export interface GameRenderer {
  setOptions(options: Partial<RendererOptions>): void;
  /** Call when the canvas's CSS size may have changed. */
  resize(): void;
  /** Menu backdrop: these pilots idling on a launch pad. Replaces any race scene. */
  showMenu(lineup: { pilot: PilotId; seat: number; name: string }[]): void;
  /** Builds the scene for a race on this track. Resolves when the first frame can be drawn. */
  loadRace(track: TrackRuntime, world: IWorld, localKart: number): Promise<void>;
  setCamera(mode: CameraMode): void;
  /** One-shot effects for things that happened in the simulation. */
  handleEvents(events: readonly SimEvent[]): void;
  /**
   * Draws a frame. `alpha` in [0,1) is how far the display is between the previous and the
   * current simulation tick (karts carry prevPos/prevFwd/prevUp for this). `dt` is real seconds
   * since the last frame, for purely visual animation.
   */
  render(alpha: number, dt: number): void;
  stats(): RenderStats;
  dispose(): void;
}

// ---- audio/index.ts: createAudio(): AudioEngine --------------------------------------------------

export type UiSound = 'tap' | 'back' | 'join' | 'leave' | 'start' | 'error' | 'pick' | 'tick' | 'toggle';

export interface AudioEngine {
  /** Must be called from a user gesture at least once; safe to call repeatedly. */
  unlock(): void;
  setVolumes(music: number, sfx: number): void;
  /** Starts the generated soundtrack for a track, the menu theme, or silence. */
  playMusic(music: MusicDef | 'menu' | null): void;
  /** Final-lap intensity: faster, fuller. */
  setFinalLap(on: boolean): void;
  ui(sound: UiSound): void;
  /** One-shot sounds for simulation events, positioned relative to the local kart. */
  handleEvents(events: readonly SimEvent[], world: IWorld, localKart: number): void;
  /** Continuous sounds (engine, drift, wind, warnings). Pass null when no race is running. */
  update(world: IWorld | null, localKart: number, dt: number): void;
  /** Page hidden / visible again. */
  suspend(): void;
  resume(): void;
}

// ---- input/index.ts: createInput(root): InputManager ---------------------------------------------

export interface InputOptions {
  autoAccel: boolean;
  touchScheme: TouchScheme;
  steerAssist: boolean;
}

export interface TouchHudState {
  item: ItemId;
  itemCount: number;
  rolling: boolean;
  driftTier: number;
}

export interface InputManager {
  /** True when the device's main input is touch. */
  readonly isTouch: boolean;
  setOptions(options: Partial<InputOptions>): void;
  /** Shows or hides the on-screen driving controls (they live inside `root`). */
  setRaceControlsVisible(visible: boolean): void;
  /**
   * Optional. Shows or hides the on-screen pause button for touch users by itself: it stays up while
   * the driving controls are hidden (the local kart has finished, or this device is only watching),
   * so that a phone always has a way to the race menu. Showing the driving controls shows it too.
   */
  setPauseButtonVisible?(visible: boolean): void;
  /** What the touch buttons should display. */
  setTouchHud(state: TouchHudState): void;
  /** Fills `out` with the current driving input (keyboard, gamepad and touch merged). */
  read(out: InputState, dt: number): InputState;
  /** Pause requested (Esc / Start button / on-screen pause). */
  onPause: (() => void) | null;
  /**
   * Optional. `isTouch` has changed: a finger on a device that was taken for a laptop (true), or a
   * driving key pressed on that device afterwards (false).
   */
  onTouchChange?: ((isTouch: boolean) => void) | null;
  dispose(): void;
}

// ---- ui/index.ts: mountUi(root, store, actions): UiHandle ----------------------------------------

export interface UiHandle {
  /** Per-frame race HUD update. Cheap: only touches the DOM when values change. */
  updateHud(frame: HudFrame): void;
  /** A line in the race message feed ("Blip hit you with a Seeker!"). */
  message(text: string): void;
  /** Optional. Forwards the loaded track to the HUD (minimap outline); null when the race is torn down. */
  setTrack?(track: TrackRuntime | null): void;
  dispose(): void;
}

export type MountUi = (root: HTMLElement, store: AppStore, actions: AppActions) => UiHandle;
