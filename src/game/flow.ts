/** Small pure rules of the screen flow (design §5.1): which screen a room phase means, and wording. */
import type { Screen } from '@/core/app';
import {
  RELOAD_TO_PLAY,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  TransportError,
  type LobbyState,
  type RoomPhase,
} from '@/core/net';
import type { PilotId } from '@/core/types';

export type Mode = 'solo' | 'host' | 'guest';

const AFTER_RACE: readonly Screen[] = ['results', 'draft', 'podium', 'loading'];

/**
 * The screen to show after a room update.
 *  - 'results' is entered by the race-end handler, never from here: a player who joined too late
 *    for this race has no results to show and keeps watching from the lobby.
 *  - While a race is loading or running the race controller owns the screen; without a race on
 *    this device (late joiner) the lobby stays up.
 */
export function screenForRoom(phase: RoomPhase, mode: Mode, current: Screen, hasRace: boolean): Screen {
  const waitingRoom: Screen = mode === 'solo' ? 'setup' : 'lobby';
  switch (phase) {
    case 'lobby':
      return waitingRoom;
    case 'draft':
      return 'draft';
    case 'podium':
      return 'podium';
    case 'results':
      // A device still loading this race waits for its results too: the race-end handler shows them.
      return hasRace || current === 'results' || current === 'race' ? current : waitingRoom;
    case 'loading':
    case 'racing':
      if (hasRace) return current;
      // Between cup races the next one is on its way: show the spinner, not the lobby.
      return AFTER_RACE.includes(current) ? 'loading' : waitingRoom;
  }
}

/** The service that introduces the players to each other cannot be reached. */
export const CONNECT_FAILED = 'The meeting service did not answer - check your connection and try again.';
const UNKNOWN_FAILURE = 'Could not connect - try again.';

/** One friendly sentence for a failed attempt to open or join a room. */
export function connectErrorMessage(error: unknown): string {
  const reason = typeof error === 'object' && error !== null ? (error as { reason?: unknown }).reason : undefined;
  if (reason === 'full') return 'That race is full.';
  if (reason === 'version') return 'That race runs another version of the game - reload the page and try again.';
  if (reason === 'kicked') return 'The host removed you from that race.';
  if (reason === 'closed') return 'That race has ended.';
  if (error instanceof TransportError) {
    switch (error.kind) {
      case 'room-not-found':
        return 'That race could not be found. It may have ended, or the host has closed the game.';
      case 'unreachable':
        return 'Your two networks cannot connect directly - try the same Wi-Fi or another network.';
      case 'timeout':
        return 'The host did not answer - ask them to come back to the game, then try again.';
      case 'closed':
        return 'That race has ended.';
      case 'load-failed':
        return RELOAD_TO_PLAY;
      case 'offline':
        return 'This device is offline - check the connection and try again.';
      case 'unsupported':
        return 'This browser cannot connect to other players - open the link in Chrome, Safari, Firefox or Edge.';
      case 'signaling':
        return CONNECT_FAILED;
    }
  }
  return UNKNOWN_FAILURE;
}

/** The sentence shown when a session ends by itself. '' when the player chose to leave. */
export function closedMessage(reason: 'kicked' | 'host-left' | 'left' | 'error', message: string): string {
  if (reason === 'left') return '';
  if (message) return message;
  if (reason === 'kicked') return 'The host removed you from the race.';
  if (reason === 'host-left') return 'The host left, so the race is over.';
  return 'The connection was lost.';
}

export function makeRoomCode(random: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[Math.min(ROOM_CODE_ALPHABET.length - 1, Math.floor(random() * ROOM_CODE_ALPHABET.length))];
  }
  return code;
}

/** What a share link may carry: the same shape parseFlags accepts for ?r=, and as forgiving. */
export function normalizeRoomCode(raw: string): string | null {
  const code = raw.replace(/[^a-z0-9]/gi, '').toUpperCase();
  return /^[A-Z0-9]{4,8}$/.test(code) ? code : null;
}

/** `baseUrl` is the page address without query or fragment. */
export function shareLink(baseUrl: string, roomCode: string): string {
  return `${baseUrl}?r=${encodeURIComponent(roomCode)}`;
}

export interface LineupEntry {
  pilot: PilotId;
  seat: number;
  name: string;
}

/** Who stands on the launch pad behind the menus: the room's players, or just this device's pilot. */
export function menuLineup(room: LobbyState | null, me: { name: string; pilot: PilotId }): LineupEntry[] {
  if (!room || room.players.length === 0) return [{ pilot: me.pilot, seat: 0, name: me.name }];
  return room.players.map((p) => ({ pilot: p.pilot, seat: p.seat, name: p.name }));
}
