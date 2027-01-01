/**
 * Simulation state shapes shared by sim, net, render, audio, ui and game. Types only.
 *
 * OWNERSHIP MODEL (read this first):
 *  - Every device runs the same World. Each kart has a `control`:
 *      'local'  — driven by this device's player; simulated here.
 *      'ai'     — driven by a computer driver; simulated here (solo, or on the host).
 *      'remote' — simulated on another device; moved here by network snapshots.
 *  - A device "owns" its 'local' and 'ai' karts. Only the owner decides what happens to a kart:
 *    pickups, item rolls, item use, being hit, laps and finishing. The World emits NetEvents for
 *    owned karts; the net layer relays them; other devices apply them with applyRemoteEvent().
 *  - Race time (`world.time`) is seconds since GO (negative during the countdown). In multiplayer
 *    the game layer steps the World so that its time tracks the host's clock, which makes hazards
 *    (pure functions of race time) identical everywhere.
 */
import type { InputState } from './input';
import type { Vec3 } from './math';
import type { TrackPos, TrackRuntime } from './track';
import type { CpuLevel, HitKind, ItemId, KartControl, PilotId, SpeedClass, TrackId, UpgradeId } from './types';

/**
 * Multipliers and switches applied to one kart: pilot class + cup upgrades folded together.
 * 1 = baseline for every multiplier. Built by sim/mods.ts.
 */
export interface KartMods {
  topSpeed: number;
  accel: number;
  turn: number;
  /** Collision weight: 0.8 light, 1 medium, 1.3 heavy. */
  weight: number;
  driftCharge: number;
  boostDuration: number;
  spinDuration: number;
  slipCharge: number;
  /** Multiplier on the off-road slowdown: 1 = full penalty, 0.5 = halved. */
  offroadPenalty: number;
  boxRadius: number;
  /** Items roll as if this many places further back. */
  itemRankShift: number;
  startBoost: boolean;
  startShield: boolean;
  /** Chance that using an item does not consume it. */
  recycle: number;
}

export interface KartSetup {
  /** Kart id = grid slot, 0..7. Slot 0 is pole position. */
  id: number;
  /** Lobby seat 0..7: decides the accent colour everywhere (HUD, minimap, name tag). */
  seat: number;
  name: string;
  pilot: PilotId;
  human: boolean;
  /** Stable across a cup: the player id for humans, 'cpu:N' for computer drivers. */
  entrant: string;
  upgrades: UpgradeId[];
}

export interface RaceSetup {
  raceId: number;
  trackId: TrackId;
  laps: number;
  speed: SpeedClass;
  cpu: CpuLevel;
  seed: number;
  karts: KartSetup[];
}

export interface KartState {
  readonly id: number;
  readonly setup: KartSetup;
  readonly mods: KartMods;
  control: KartControl;

  // --- motion, world space ---
  pos: Vec3;
  vel: Vec3;
  /** Unit vector the kart points along, tangent to the surface when grounded. */
  fwd: Vec3;
  /** Unit up of the kart (the surface normal, smoothed; kept while airborne). */
  up: Vec3;
  /** Previous tick's pose, for render interpolation. */
  prevPos: Vec3;
  prevFwd: Vec3;
  prevUp: Vec3;

  // --- where it is on the track ---
  at: TrackPos;
  grounded: boolean;
  airTime: number;
  /** Signed speed along fwd, m/s. */
  speed: number;
  /** Smoothed steering actually applied, -1..1 (visuals and network). */
  steer: number;
  /** How fast the kart is turning about its up axis, rad/s, positive = to the right. */
  yawRate: number;
  offroad: boolean;

  // --- drift ---
  /** -1 drifting left, +1 right, 0 not drifting. */
  driftDir: -1 | 0 | 1;
  driftCharge: number;
  driftTier: 0 | 1 | 2 | 3;
  /** > 0 while in the little hop that starts a drift. */
  hopT: number;

  // --- timers: seconds remaining, 0 = inactive ---
  boostT: number;
  /** Top-speed multiplier of the active boost. */
  boostMul: number;
  spinT: number;
  invulnT: number;
  shieldT: number;
  /** Stalled on the grid after a too-early start. */
  stallT: number;
  warpT: number;
  /** > 0 while being carried back to the track after a fall. */
  respawnT: number;
  /** Slipstream charge, seconds spent in someone's wake. */
  slipT: number;
  trickArmed: boolean;

  // --- items ---
  item: ItemId;
  /** Remaining uses of the held item (3 for Triple Turbo). */
  itemCount: number;
  /** > 0 while the roulette is spinning. */
  rouletteT: number;

  // --- race ---
  /** Distance travelled along the main ribbon since the start line, metres; grows past one lap. */
  progress: number;
  maxProgress: number;
  /** Current lap, 1-based; laps+1 once finished. */
  lap: number;
  lapStartTime: number;
  lastLapTime: number;
  bestLapTime: number;
  finished: boolean;
  /** Race time at the finish, seconds. */
  finishTime: number;
  /** Live position, 1 = leading. */
  rank: number;
  wrongWay: boolean;
  lastSafe: TrackPos;

  /** The inputs applied on the last tick (for visuals such as brake lights). */
  input: InputState;
}

export type EntityKind = 'bolt' | 'seeker' | 'mine' | 'comet' | 'pulse';

/** Something an item put into the world. Lives in track coordinates so it follows any surface. */
export interface EntityState {
  /** owner kart id * 4096 + that kart's counter — unique without coordination. */
  id: number;
  kind: EntityKind;
  owner: number;
  at: TrackPos;
  /** Speed along s and across d, m/s. */
  vs: number;
  vd: number;
  age: number;
  ttl: number;
  bounces: number;
  /** Seeker / comet: kart id being chased, -1 none. */
  target: number;
  /** Kind-specific phase (comet: 0 tracking, 1 locked, 2 impact; pulse: ring radius …). */
  phase: number;
  radius: number;
  /** World position, refreshed every tick. */
  pos: Vec3;
  prevPos: Vec3;
}

/** The part of a kart that is sent over the network ~20 times a second. */
export interface KartNetState {
  pos: Vec3;
  vel: Vec3;
  fwd: Vec3;
  steer: number;
  /** rad/s about the kart's up axis, positive = turning right. Lets receivers extrapolate along an arc. */
  yawRate: number;
  progress: number;
  /** KF_* bits. */
  flags: number;
  driftTier: number;
  item: ItemId;
  lap: number;
  ribbon: number;
}

export const KF_GROUNDED = 1;
export const KF_DRIFT_L = 2;
export const KF_DRIFT_R = 4;
export const KF_BOOST = 8;
export const KF_SPIN = 16;
export const KF_SHIELD = 32;
export const KF_INVULN = 64;
export const KF_FINISHED = 128;
export const KF_WARP = 256;
export const KF_RESPAWN = 512;
export const KF_BRAKE = 1024;
export const KF_OFFROAD = 2048;
export const KF_STALL = 4096;
export const KF_ROULETTE = 8192;

export function makeKartNetState(): KartNetState {
  return {
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    fwd: { x: 0, y: 0, z: -1 },
    steer: 0,
    yawRate: 0,
    progress: 0,
    flags: 0,
    driftTier: 0,
    item: 0,
    lap: 1,
    ribbon: 0,
  };
}

/**
 * Gameplay events replicated between devices (reliable channel). Emitted by the World for karts
 * it owns, relayed by the host, applied elsewhere with World.applyRemoteEvent(). The net layer
 * treats them as opaque JSON; sim/netEvents.ts validates them on receipt.
 */
export type NetEvent =
  | { e: 'spawn'; id: number; kind: EntityKind; owner: number; at: TrackPos; vs: number; vd: number; target: number; time: number }
  | { e: 'gone'; id: number; why: 'hit' | 'expired' | 'blocked' }
  | { e: 'hit'; kart: number; by: HitKind; attacker: number; entity: number }
  | { e: 'use'; kart: number; item: ItemId }
  | { e: 'box'; kart: number; box: number }
  | { e: 'shieldPop'; kart: number }
  | { e: 'lap'; kart: number; lap: number; lapTime: number }
  | { e: 'finish'; kart: number; time: number }
  /** Host decisions. */
  | { e: 'pulse'; kart: number; at: TrackPos; time: number }
  | { e: 'comet'; id: number; owner: number; target: number; time: number };

/** Things that happened this tick — for effects, sound, HUD messages. Never sent over the network. */
export type SimEvent =
  | { type: 'countdown'; n: 3 | 2 | 1 | 0 }
  | { type: 'boost'; kart: number; kind: 'pad' | 'drift' | 'turbo' | 'start' | 'slip' | 'trick' | 'warp'; tier: number }
  | { type: 'driftStart'; kart: number; dir: -1 | 1 }
  | { type: 'driftTier'; kart: number; tier: 1 | 2 | 3 }
  | { type: 'driftEnd'; kart: number; tier: 0 | 1 | 2 | 3 }
  | { type: 'jump'; kart: number }
  | { type: 'land'; kart: number; airTime: number }
  /** `strength` of wallHit and bump is 0..1: the speed of the impact / 30 m/s, clamped. */
  | { type: 'wallHit'; kart: number; strength: number }
  | { type: 'bump'; kart: number; other: number; strength: number }
  | { type: 'stall'; kart: number }
  | { type: 'boxTaken'; kart: number; box: number }
  | { type: 'itemGot'; kart: number; item: ItemId }
  | { type: 'itemUsed'; kart: number; item: ItemId }
  | { type: 'entitySpawn'; id: number; kind: EntityKind; owner: number }
  | { type: 'entityGone'; id: number; kind: EntityKind; why: 'hit' | 'expired' | 'blocked'; pos: Vec3 }
  | { type: 'hit'; kart: number; by: HitKind; attacker: number }
  | { type: 'shieldPop'; kart: number }
  | { type: 'targeted'; kart: number; by: 'seeker' | 'comet' }
  | { type: 'pulse'; kart: number; pos: Vec3 }
  | { type: 'cometImpact'; pos: Vec3 }
  | { type: 'geyser'; feature: number; kart: number }
  | { type: 'fall'; kart: number }
  | { type: 'respawn'; kart: number }
  | { type: 'lap'; kart: number; lap: number; lapTime: number; best: boolean }
  | { type: 'finalLap'; kart: number }
  | { type: 'finish'; kart: number; time: number; rank: number }
  | { type: 'rankChange'; kart: number; from: number; to: number }
  | { type: 'raceOver' };

export interface RaceResult {
  kart: number;
  entrant: string;
  name: string;
  pilot: PilotId;
  seat: number;
  human: boolean;
  /** 1-based finishing place. */
  rank: number;
  /** Race time in seconds, or -1 if the kart did not finish. */
  time: number;
  bestLap: number;
  finished: boolean;
}

export type WorldPhase = 'countdown' | 'racing' | 'over';

/** The simulation as the rest of the game sees it. Implemented by sim/world.ts. */
export interface IWorld {
  readonly track: TrackRuntime;
  readonly setup: RaceSetup;
  readonly karts: readonly KartState[];
  readonly entities: readonly EntityState[];
  /** Seconds since GO; negative during the countdown. Advances by exactly 1/60 per step(). */
  readonly time: number;
  readonly tick: number;
  readonly phase: WorldPhase;
  /** Seconds until each item box returns; 0 = available. Index = item box id. */
  readonly boxTimers: Float32Array;

  /** Sets the input applied to a 'local' kart from the next step on. */
  setInput(kart: number, input: InputState): void;
  /** Advances one fixed tick of 1/60 s. */
  step(): void;
  /** Events since the last call (and clears them). */
  drainEvents(): SimEvent[];
  /** Replicated events produced by owned karts since the last call (and clears them). */
  drainNetEvents(): NetEvent[];

  /** Changes who drives a kart (e.g. 'remote' → 'ai' when a guest drops, 'local' → 'ai' after the finish). */
  setControl(kart: number, control: KartControl): void;
  /** Fills `out` with the network state of a kart. */
  getNetState(kart: number, out: KartNetState): KartNetState;
  /** Moves a 'remote' kart to an (already interpolated) network state. */
  applyRemoteKart(kart: number, state: KartNetState): void;
  /** Applies an event that happened on another device. */
  applyRemoteEvent(ev: NetEvent): void;

  /** Kart ids in race order, leader first. */
  ranking(): number[];
  /** Final (or provisional) results in finishing order. */
  results(): RaceResult[];
  /** True once the race-end rules say it is over (see design §6.4). */
  isOver(): boolean;
  /** Ends the race now: ranks everyone still driving by progress. */
  forceFinish(): void;
}
