/**
 * Multiplayer contracts: the transport interface, lobby/cup state, wire messages and the session
 * interface the game layer talks to.
 *
 * Shape of the system:
 *   game  ──uses──►  NetSession (solo | host | guest)  ──uses──►  Transport (peer | memory | broadcast)
 *   The host session owns a RoomAuthority (lobby, cup, draft rules). Solo play is simply a host
 *   session with no transport and no guests, so the game layer has one code path.
 */
import type { IWorld, NetEvent, RaceResult, RaceSetup } from './sim';
import type { CpuLevel, KartControl, PilotId, SpeedClass, TrackId, UpgradeId } from './types';

// =================================================================================================
// Transport
// =================================================================================================

/** 'reliable' is ordered and guaranteed (lobby, events). 'fast' is unordered and lossy (snapshots). */
export type Channel = 'reliable' | 'fast';
export type WireData = string | ArrayBuffer;

/** One open connection to another device. */
export interface Link {
  readonly id: string;
  readonly open: boolean;
  /** Never throws; data sent on a closed link is dropped. */
  send(channel: Channel, data: WireData): void;
  onMessage: ((channel: Channel, data: WireData) => void) | null;
  /** Called exactly once, when the link closes for any reason. */
  onClose: ((reason: string) => void) | null;
  close(): void;
}

/** A room that guests can join by code. */
export interface HostPort {
  readonly roomCode: string;
  onGuest: ((link: Link) => void) | null;
  /** The room can no longer accept new guests (existing links keep working). */
  onError: ((error: TransportError) => void) | null;
  /** New guests can get in again after an error that was not the end of the room (optional). */
  onRestored?: (() => void) | null;
  close(): void;
}

export interface Transport {
  /**
   * Opens a room. With no argument it picks a fresh code (retrying if one is taken). With a code
   * it re-opens that exact room — used when a host's page comes back after being suspended — and
   * rejects with 'closed' if the code cannot be claimed.
   *
   * `generation` (optional, with a code): the room's address after that many host handovers. Each
   * time the host role moves to another device the room is opened again one generation up, so
   * that a new host never has to wait for the old one's registration to lapse. Generation 0 is
   * the address in the share link; the current host holds that one too whenever it is free.
   */
  host(roomCode?: string, generation?: number): Promise<HostPort>;
  /** Connects to a room (optionally at a later generation of it). Rejects with a TransportError. */
  join(roomCode: string, generation?: number): Promise<Link>;
}

export type TransportErrorKind =
  /** Could not reach the service that introduces browsers to each other. */
  | 'signaling'
  /** The service answered but no such room exists. */
  | 'room-not-found'
  /** The room exists but a direct connection could not be made (network blocks it). */
  | 'unreachable'
  | 'timeout'
  | 'closed'
  /** The multiplayer code itself could not be fetched: this page is older than the site. Reload. */
  | 'load-failed'
  /** This device has no network connection at all. */
  | 'offline'
  /** This browser cannot make direct connections to other browsers. */
  | 'unsupported';

/** The sentence for 'load-failed'. Screens that show it offer a Reload button next to it. */
export const RELOAD_TO_PLAY = 'The game was updated. Reload the page to play with friends.';

export class TransportError extends Error {
  readonly kind: TransportErrorKind;
  constructor(kind: TransportErrorKind, message: string) {
    super(message);
    this.name = 'TransportError';
    this.kind = kind;
  }
}

/** Room codes: 5 characters from this alphabet (no 0/O, 1/I/L, 5/S, 2/Z look-alikes). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRTUVWXY346789';
export const ROOM_CODE_LENGTH = 5;
export const MAX_PLAYERS = 8;

// =================================================================================================
// Lobby, cup and draft state (owned by the host, mirrored to guests)
// =================================================================================================

export interface LobbyPlayer {
  /** Stable for the life of the room; survives reconnects (derived from the rejoin token). */
  id: string;
  /** 0..7 — the accent colour and lobby position. */
  seat: number;
  name: string;
  pilot: PilotId;
  host: boolean;
  connected: boolean;
}

export interface RaceSettings {
  mode: 'single' | 'cup';
  /** Track for a single race; a cup always runs megacity → orbital → alien. */
  track: TrackId;
  speed: SpeedClass;
  cpu: CpuLevel;
  /** Fill empty seats with computer drivers. */
  fillCpu: boolean;
}

/** Someone taking part in a cup: a human player or a computer driver. */
export interface Entrant {
  /** Player id for humans, 'cpu:N' for computer drivers. */
  id: string;
  seat: number;
  name: string;
  pilot: PilotId;
  human: boolean;
  points: number;
  /** Best finishing place so far, for tie-breaks (0 = none yet). */
  bestRank: number;
  upgrades: UpgradeId[];
}

export interface DraftCard {
  upgrade: UpgradeId;
  /** Entrant id, or null while available. */
  takenBy: string | null;
}

export interface DraftState {
  cards: DraftCard[];
  /** Entrant ids in picking order: last place in the standings first. */
  order: string[];
  /** Index into `order` of the entrant picking now; order.length when the draft is complete. */
  turn: number;
  /** Host time (ms) at which the current pick is made automatically. */
  deadline: number;
}

export interface CupState {
  tracks: TrackId[];
  /** Index of the race being (or about to be) run. */
  raceIndex: number;
  entrants: Entrant[];
  draft: DraftState | null;
  finished: boolean;
}

export type RoomPhase = 'lobby' | 'loading' | 'racing' | 'results' | 'draft' | 'podium';

export interface LobbyState {
  roomCode: string;
  phase: RoomPhase;
  players: LobbyPlayer[];
  settings: RaceSettings;
  cup: CupState | null;
  /** Player ids in the order they would take over as host. */
  succession: string[];
  /** Bumped every time the host role moves to another device. */
  generation: number;
  /**
   * Optional. For every seat (player id), a one-way hash of that player's rejoin token. Published
   * so that whichever device hosts next can give a returning player their seat back without ever
   * having seen the token; the hash cannot be turned back into a token, so it lets nobody in.
   */
  proofs?: Record<string, string>;
  /** Optional. Token hashes of players the host removed: a later host keeps them out too. */
  banned?: string[];
  /** Optional. The number of the last race this room ran, so a later host keeps counting from it. */
  races?: number;
}

/** The rules behind a room. Pure logic, no networking; implemented by game/room.ts. */
export interface RoomAuthority {
  readonly state: LobbyState;
  /** Called after every change with the new state (a fresh object each time). */
  onChange: ((state: LobbyState) => void) | null;

  addPlayer(player: { id: string; name: string; pilot: PilotId; host: boolean }): 'ok' | 'full';
  /** In the lobby the player is removed; during a race or cup the seat is kept and marked disconnected. */
  dropPlayer(playerId: string): void;
  /** A dropped player is back. Returns false if the seat is gone. */
  restorePlayer(playerId: string): boolean;
  removePlayer(playerId: string): void;
  setProfile(playerId: string, patch: { name?: string; pilot?: PilotId }): void;
  setSettings(patch: Partial<RaceSettings>): void;

  /**
   * → 'loading'. Builds the grid and every kart's setup for the next race. Call it from the lobby
   * (first or single race) and whenever advance() has just returned 'loading' (next cup race).
   * A human's kart has `entrant` = that player's id.
   */
  beginRace(seed: number): RaceSetup;
  /** loading → racing. */
  raceStarted(): void;
  /** racing → results. Awards cup points. */
  endRace(results: RaceResult[]): void;
  /**
   * Moves on and returns the new phase:
   *   results → 'lobby' (single race) | 'draft' (cup, more races to come) | 'podium' (cup finished)
   *   draft (all picks made) → 'loading' — the caller must then call beginRace()
   *   podium → 'lobby'
   * In any other situation nothing changes and the current phase is returned.
   */
  advance(nowMs: number): RoomPhase;
  /** A draft pick. Returns false if it is not that entrant's turn or the card is taken. */
  pick(entrantId: string, card: number): boolean;
  /** Drives draft timers and computer-driver picks. Call regularly with the host clock. */
  update(nowMs: number): void;
}

// =================================================================================================
// Wire messages — reliable channel, JSON. The fast channel carries binary kart packets
// (see net/protocol.ts).
// =================================================================================================

export type GuestMsg =
  | {
      t: 'hello';
      v: number;
      name: string;
      pilot: PilotId;
      token: string;
      /**
       * Reconnecting: the player id this device was given. With the token it takes that seat back
       * even if the host still believes the old connection is alive.
       */
      seat?: string;
    }
  | { t: 'setMe'; name?: string; pilot?: PilotId }
  | { t: 'sync'; c: number }
  | { t: 'loaded'; raceId: number }
  | { t: 'ev'; raceId: number; ev: NetEvent }
  | { t: 'pick'; card: number }
  | { t: 'bye' };

export type RejectReason = 'full' | 'version' | 'kicked' | 'closed';

export type HostMsg =
  | { t: 'welcome'; you: string; room: LobbyState; hostTime: number; race: RaceResume | null }
  | { t: 'reject'; reason: RejectReason }
  | { t: 'room'; room: LobbyState }
  | { t: 'syncAck'; c: number; h: number }
  | { t: 'raceInit'; setup: RaceSetup; kart: number }
  | { t: 'raceGo'; raceId: number; goAt: number }
  | { t: 'ev'; raceId: number; ev: NetEvent }
  | { t: 'raceEnd'; raceId: number; results: RaceResult[]; room: LobbyState }
  | { t: 'kick' }
  | { t: 'bye' };

/** Sent to a player who (re)joins while a race is running. kart = -1 means "watch until the next race". */
export interface RaceResume {
  setup: RaceSetup;
  kart: number;
  goAt: number;
  /** The host's computer driver has this player's kart at the moment (optional). */
  driven?: boolean;
}

// =================================================================================================
// Session — what the game layer uses
// =================================================================================================

/**
 * Why a join is still waiting:
 *  'asleep'  the room is there but its host's page does not react (a phone showing another app)
 *  'absent'  nobody holds the room right now: the host's page is asleep for longer, or closed
 *  'network' the host answers, but the two networks cannot connect directly
 *  'service' the service that introduces the players to each other does not answer
 *  'offline' this device has no network
 */
export type JoinWait = 'asleep' | 'absent' | 'network' | 'service' | 'offline';

export interface NetStatus {
  state: 'offline' | 'connecting' | 'online' | 'reconnecting' | 'failed';
  /** A sentence fit to show to the player, or null. */
  error: string | null;
  /** Guests: nothing heard from the host for 2 s or more. */
  hostSilent: boolean;
  /** Round trip to the host in ms (0 on the host). */
  rttMs: number;
  /** Guests, while joining: the room has not answered yet and we keep trying ("Waiting for the host…"). */
  waitingForHost?: boolean;
  /** Guests, while `waitingForHost`: what stands in the way, once that is known. */
  waitingWhy?: JoinWait | null;
  /** The host is gone and the room is moving to a new host (this device may become it). */
  reforming?: boolean;
}

export interface SessionHandlers {
  room?: (room: LobbyState) => void;
  /**
   * A race is about to start. Build the World with these controls (index = kart id), call
   * attachWorld(), then raceLoaded(). myKart is -1 for a spectator.
   */
  raceInit?: (setup: RaceSetup, myKart: number, controls: KartControl[]) => void;
  /** GO happens at this host time (ms). Convert with hostNow(). */
  raceGo?: (goAtHostMs: number) => void;
  raceEnd?: (results: RaceResult[], room: LobbyState) => void;
  status?: (status: NetStatus) => void;
  /** The session is over and cannot be used again. */
  closed?: (reason: 'kicked' | 'host-left' | 'left' | 'error', message: string) => void;
}

export interface NetSession {
  readonly role: 'solo' | 'host' | 'guest';
  readonly myPlayerId: string;
  /** Latest room state. */
  readonly room: LobbyState;
  readonly status: NetStatus;
  handlers: SessionHandlers;

  /** The host's clock in ms (performance.now() on the host; an estimate on guests). */
  hostNow(): number;

  // ---- things any player can do ----
  setProfile(patch: { name?: string; pilot?: PilotId }): void;
  pickUpgrade(card: number): void;
  leave(): void;

  // ---- host (and solo) only; ignored on guests ----
  setSettings(patch: Partial<RaceSettings>): void;
  startRace(): void;
  /** After results: move on (draft, next cup race, podium or back to the lobby). */
  advance(): void;
  kick(playerId: string): void;

  // ---- race plumbing, called by the game loop ----
  /** The world for the current race (null when the race is torn down). */
  attachWorld(world: IWorld | null): void;
  /** This device has built the world and is ready for the countdown. */
  raceLoaded(raceId: number): void;
  /** Before world.step(): moves remote karts to their interpolated state, applies remote events. */
  beforeStep(): void;
  /** After world.step(): sends snapshots and events; the host also relays and ends the race. */
  afterStep(): void;
  /** Call about once a second outside races too: clock sync, timeouts, draft timers. */
  update(): void;
}
