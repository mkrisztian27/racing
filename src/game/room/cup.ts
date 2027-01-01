/** Cup points and standings (design §6.4). Pure helpers: every function returns new objects. */
import { CUP_POINTS } from '@/core/catalog';
import type { CupState, Entrant, LobbyPlayer } from '@/core/net';
import { MAX_KARTS } from '@/core/types';
import { CUP_TRACKS } from '@/tracks';
import { bySeat } from './players';

/** Points first, then the best single finish, then the seat (so the order is never ambiguous). */
export function sortStandings(entrants: readonly Entrant[]): Entrant[] {
  const finish = (e: Entrant): number => (e.bestRank > 0 ? e.bestRank : Number.MAX_SAFE_INTEGER);
  return [...entrants].sort((a, b) => b.points - a.points || finish(a) - finish(b) || a.seat - b.seat);
}

export function newCup(entrants: readonly Entrant[]): CupState {
  return {
    tracks: [...CUP_TRACKS],
    raceIndex: 0,
    entrants: sortStandings(entrants),
    draft: null,
    finished: false,
  };
}

export function isLastRace(cup: CupState): boolean {
  return cup.raceIndex >= cup.tracks.length - 1;
}

/**
 * Adds one race's points. Each entrant is scored once, by the first result that names them with a
 * whole-numbered place; anything else in the list (it may have crossed a network) is ignored.
 */
export function scoreRace(cup: CupState, results: unknown): CupState {
  const rankOf = new Map<string, number>();
  for (const result of Array.isArray(results) ? results : []) {
    if (!result || typeof result !== 'object') continue;
    const { entrant, rank } = result as { entrant?: unknown; rank?: unknown };
    if (typeof entrant !== 'string' || typeof rank !== 'number' || !Number.isInteger(rank) || rank < 1)
      continue;
    if (!rankOf.has(entrant)) rankOf.set(entrant, rank);
  }
  const entrants = cup.entrants.map((e) => {
    const rank = rankOf.get(e.id);
    if (rank === undefined) return e;
    return {
      ...e,
      points: e.points + (CUP_POINTS[rank - 1] ?? 0),
      bestRank: e.bestRank > 0 ? Math.min(e.bestRank, rank) : rank,
    };
  });
  return { ...cup, entrants: sortStandings(entrants) };
}

/** The racer a newcomer may replace: the lowest-placed computer driver, else a person who has left for good. */
function spareRacer(entrants: readonly Entrant[], players: readonly LobbyPlayer[]): Entrant | undefined {
  const fromLast = [...entrants].reverse();
  return (
    fromLast.find((e) => !e.human) ?? fromLast.find((e) => e.human && !players.some((p) => p.id === e.id))
  );
}

/** `wanted`, or the lowest seat (colour) no racer has. Only for a grid with a free place. */
function ownColour(entrants: readonly Entrant[], wanted: number): number {
  const taken = (seat: number): boolean => entrants.some((e) => e.seat === seat);
  let seat = wanted;
  for (let next = 0; taken(seat); next++) seat = next;
  return seat;
}

/**
 * People who arrived after the cup began join it between races (design §9.5): each takes the place
 * of the lowest-placed computer driver, with that driver's points and upgrades, so they are not
 * hopelessly behind. The replaced driver leaves the standings; nobody appears twice. The newcomer
 * races in their own colour; a computer driver that had it takes the colour that came free.
 * With nobody to replace (a cup of friends only) the newcomer gets a kart of their own, with no
 * points, while the grid has places. Returns the same object when nobody is waiting, or eight
 * people race already.
 */
export function seatNewcomers(cup: CupState, players: readonly LobbyPlayer[]): CupState {
  if (cup.finished || cup.draft) return cup;
  let entrants = cup.entrants;
  for (const player of bySeat(players)) {
    if (!player.connected || entrants.some((e) => e.id === player.id)) continue;
    const out = spareRacer(entrants, players);
    if (!out) {
      if (entrants.length >= MAX_KARTS) break;
      const { id, name, pilot } = player;
      const seat = ownColour(entrants, player.seat);
      entrants = [...entrants, { id, seat, name, pilot, human: true, points: 0, bestRank: 0, upgrades: [] }];
      continue;
    }
    const clash = entrants.find((e) => e !== out && e.seat === player.seat);
    const movable = clash !== undefined && !clash.human;
    const seat = clash && !movable ? out.seat : player.seat;
    entrants = entrants.map((e) =>
      e === out
        ? { ...out, id: player.id, seat, name: player.name, pilot: player.pilot, human: true }
        : movable && e === clash
          ? { ...e, seat: out.seat }
          : e,
    );
  }
  return entrants === cup.entrants ? cup : { ...cup, entrants: sortStandings(entrants) };
}
