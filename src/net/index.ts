/**
 * Networking entry point: the only net module the game layer imports (design §9, §18.5).
 *
 * Three roles, one interface (NetSession): solo (a room of one, no network), host (runs the room
 * and relays between guests) and guest. The room's rules (RoomAuthority, implemented in
 * game/room.ts) are passed in by the game layer: net never imports game.
 */
import type { NetSession, NetStatus, RoomAuthority, Transport } from '@/core/net';
import type { PilotId } from '@/core/types';
import { createGuest } from './session/guest';
import { createRoomSession } from './session/host';
import type { RemoteProbe } from './session/remote';
import type { TokenStore } from './session/token';
import { createLocalTransport, createPeerTransport } from './transport';

export { JoinRejected } from './session/guest';
export type { RemoteProbe } from './session/remote';

export interface Profile {
  name: string;
  pilot: PilotId;
}

/** Test and debug overrides (URL flags, design §7.4). */
export interface SessionOptions {
  seed?: number;
  /** Milliseconds between "everyone loaded" and GO. */
  goDelayMs?: number;
  /** This device's own kart is driven by a computer driver. */
  autopilot?: boolean;
  /** This device's clock in ms (tests). Defaults to performance.now(). */
  now?: () => number;
  /** Guests: where the rejoin token is kept (tests). Defaults to localStorage; null = memory only. */
  storage?: TokenStore | null;
  /**
   * Guests: called when the status changes while createGuestSession is still pending. With
   * `waitingForHost` set the room has not answered yet and the join is being retried: show
   * "Waiting for the host…".
   */
  onStatus?: (status: NetStatus) => void;
  /** Guests: a join that finds no room is tried again this often, for this long, ms (tests). */
  joinRetryMs?: number;
  joinPatienceMs?: number;
  /** Guests: runs `fn` after `ms`, returns how to call it off (tests). Defaults to setTimeout. */
  timer?: (fn: () => void, ms: number) => () => void;
  /** Told what the replication does with the snapshots it receives (tests). */
  probe?: RemoteProbe;
}

/** 'peer' = over the internet; 'local' = between tabs of one browser (tests and development). */
export function createTransport(kind: 'peer' | 'local'): Transport {
  return kind === 'local' ? createLocalTransport() : createPeerTransport();
}

/** A room of one: the same session as a host's, with no network behind it. */
export function createSoloSession(
  authority: RoomAuthority,
  profile: Profile,
  options: SessionOptions = {},
): NetSession {
  return createRoomSession('solo', null, authority, profile, options);
}

/**
 * Opens a room that others can join by code. Resolves once the room is reachable; rejects with a
 * TransportError. The authority's state carries its own room code: pass `roomCode` to open that
 * exact room (a host whose page came back), otherwise the transport picks a free one.
 */
export async function createHostSession(
  transport: Transport,
  authority: RoomAuthority,
  profile: Profile,
  options: SessionOptions & { roomCode?: string } = {},
): Promise<NetSession> {
  const port = await transport.host(options.roomCode);
  return createRoomSession('host', port, authority, profile, options);
}

/**
 * Joins a room by code. Resolves once the host has welcomed this device; rejects with a
 * TransportError (could not connect) or a JoinRejected (room full, wrong version, kicked).
 * A room that is not there yet is tried again every 2 s for 20 s first (see `onStatus`).
 */
export function createGuestSession(
  transport: Transport,
  roomCode: string,
  profile: Profile,
  options: SessionOptions = {},
): Promise<NetSession> {
  return createGuest(transport, roomCode, profile, options);
}
