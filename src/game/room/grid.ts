/** Who races and in which grid slot (design §6.4). Pure helpers: every function returns new objects. */
import { PILOTS } from '@/core/catalog';
import type { Entrant, LobbyPlayer } from '@/core/net';
import { Rng } from '@/core/rng';
import type { KartSetup } from '@/core/sim';
import { MAX_KARTS, PILOT_IDS, type PilotId } from '@/core/types';
import { bySeat, isConnected } from './players';
import { mixSeed } from './seed';

const PILOT_SALT = 0x70696c6f;
const GRID_SALT = 0x67726964;

/** How many computer drivers join `humans` people: `wanted` if given, else a full grid or none. */
export function cpuCountFor(humans: number, fillCpu: boolean, wanted: number | undefined): number {
  const room = Math.max(0, MAX_KARTS - humans);
  const count =
    typeof wanted === 'number' && Number.isFinite(wanted) ? Math.floor(wanted) : fillCpu ? room : 0;
  return Math.max(0, Math.min(room, count));
}

/**
 * The people who are here plus `cpuCount` computer drivers, with a clean slate. Computer drivers
 * take the seats (colours) and pilots that the people left over, so no two karts look alike.
 */
export function lineUp(players: readonly LobbyPlayer[], cpuCount: number, seed: number): Entrant[] {
  const humans = bySeat(players)
    .filter((p) => p.connected)
    .slice(0, MAX_KARTS);
  const entrants: Entrant[] = humans.map((p) => ({
    id: p.id,
    seat: p.seat,
    name: p.name,
    pilot: p.pilot,
    human: true,
    points: 0,
    bestRank: 0,
    upgrades: [],
  }));

  const seats: number[] = [];
  for (let seat = 0; seat < MAX_KARTS; seat++) if (!humans.some((p) => p.seat === seat)) seats.push(seat);
  const spare: PilotId[] = new Rng(mixSeed(seed, PILOT_SALT)).shuffle(
    PILOT_IDS.filter((pilot) => !humans.some((p) => p.pilot === pilot)),
  );
  const count = Math.min(cpuCount, seats.length);
  for (let i = 0; i < count; i++) {
    const pilot = spare[i] ?? PILOT_IDS[i % PILOT_IDS.length]!;
    entrants.push({
      id: `cpu:${i}`,
      seat: seats[i]!,
      name: PILOTS[pilot].name,
      pilot,
      human: false,
      points: 0,
      bestRank: 0,
      upgrades: [],
    });
  }
  return entrants;
}

/**
 * A first (or only) race: the people in the first rows in a seeded random order, the computer
 * drivers behind them (design §6.4).
 */
export function openingGrid(entrants: readonly Entrant[], seed: number): Entrant[] {
  const people = new Rng(mixSeed(seed, GRID_SALT)).shuffle(
    entrants.filter((e) => e.human).sort((a, b) => a.seat - b.seat),
  );
  return [...people, ...entrants.filter((e) => !e.human)];
}

/** Later cup races: the reverse of the standings, so the leader starts last. */
export function catchUpGrid(standings: readonly Entrant[]): Entrant[] {
  return [...standings].reverse();
}

/**
 * Kart setups for a grid; the kart id is the grid slot. A person who is away (or has left the cup
 * for good) keeps their entrant, and a computer driver takes the wheel: `human` is false.
 */
export function kartsFor(grid: readonly Entrant[], players: readonly LobbyPlayer[]): KartSetup[] {
  return grid.map((e, slot) => ({
    id: slot,
    seat: e.seat,
    name: e.name,
    pilot: e.pilot,
    human: e.human && isConnected(players, e.id),
    entrant: e.id,
    upgrades: [...e.upgrades],
  }));
}
