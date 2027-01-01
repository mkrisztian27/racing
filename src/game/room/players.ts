/** Who is in the room and where they sit. Pure helpers: every function returns new objects. */
import { cleanName, MAX_NAME_LENGTH, RANDOM_NAMES } from '@/core/catalog';
import { MAX_PLAYERS, type CupState, type LobbyPlayer } from '@/core/net';
import { Rng } from '@/core/rng';
import { PILOT_IDS, type PilotId } from '@/core/types';
import { mixSeed } from './seed';

export function isPilot(value: unknown): value is PilotId {
  return (PILOT_IDS as readonly unknown[]).includes(value);
}

/** Computer drivers are entrants 'cpu:N'; a player may not use an id that reads like one. */
export function isPlayerId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !value.startsWith('cpu:');
}

export function isConnected(players: readonly LobbyPlayer[], id: string): boolean {
  return players.some((p) => p.id === id && p.connected);
}

/**
 * The seat for a newcomer, or -1 when the room is full. In the lobby that is simply the lowest
 * free seat. During a cup the seat is also a racer's colour, so the newcomer first avoids every
 * entrant's seat, then at least the seats of people (who may come back to claim theirs).
 */
export function freeSeat(players: readonly LobbyPlayer[], cup: CupState | null, playerId: string): number {
  if (players.length >= MAX_PLAYERS) return -1;
  const open: number[] = [];
  for (let seat = 0; seat < MAX_PLAYERS; seat++) if (!players.some((p) => p.seat === seat)) open.push(seat);
  const entrants = cup ? cup.entrants : [];
  const own = entrants.find((e) => e.id === playerId);
  if (own && open.includes(own.seat)) return own.seat;
  const clear = open.find((seat) => !entrants.some((e) => e.seat === seat));
  const notAPerson = open.find((seat) => !entrants.some((e) => e.seat === seat && e.human));
  return clear ?? notAPerson ?? open[0] ?? -1;
}

interface Named {
  name: string;
}

/**
 * Everyone whose name is taken for the player `playerId`: the others in the room, and whoever has
 * left it but still stands in the cup's standings.
 */
export function namesakes(
  players: readonly LobbyPlayer[],
  cup: CupState | null,
  playerId: string,
): readonly Named[] {
  const gone = (cup?.entrants ?? []).filter((e) => e.human && !players.some((p) => p.id === e.id));
  return [...players, ...gone].filter((p) => p.id !== playerId);
}

/** A name for someone who gave none: one nobody in the room is using, if there is one left. */
export function fallbackName(players: readonly Named[], seed: number): string {
  const unused = RANDOM_NAMES.filter((name) => !players.some((p) => p.name === name));
  return new Rng(seed).pick(unused.length > 0 ? unused : RANDOM_NAMES);
}

/** `name`, or "name 2", "name 3"... when somebody else in the room is called that already. */
export function ownName(name: string, others: readonly Named[]): string {
  const taken = new Set(others.map((p) => p.name.toLowerCase()));
  let own = name;
  // One number more than there are others is always enough.
  for (let n = 2; taken.has(own.toLowerCase()) && n <= others.length + 2; n++) {
    const suffix = ` ${n}`;
    own =
      Array.from(name)
        .slice(0, MAX_NAME_LENGTH - suffix.length)
        .join('')
        .trimEnd() + suffix;
  }
  return own;
}

export function makePlayer(
  request: { id: string; name: unknown; pilot: unknown; host: unknown },
  seat: number,
  others: readonly Named[],
  roomSeed: number,
): LobbyPlayer {
  return {
    id: request.id,
    seat,
    name: ownName(
      cleanName(request.name) || fallbackName(others, mixSeed(roomSeed, seat, others.length)),
      others,
    ),
    pilot: isPilot(request.pilot) ? request.pilot : PILOT_IDS[seat % PILOT_IDS.length]!,
    host: request.host === true,
    connected: true,
  };
}

export function bySeat(players: readonly LobbyPlayer[]): LobbyPlayer[] {
  return [...players].sort((a, b) => a.seat - b.seat);
}

/** Who would take over as host, in order: the connected guests by seat. */
export function successionOf(players: readonly LobbyPlayer[]): string[] {
  return bySeat(players)
    .filter((p) => p.connected && !p.host)
    .map((p) => p.id);
}
