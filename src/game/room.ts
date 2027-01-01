/**
 * The rules behind a room: who sits where, race settings, building the grid, cup points and the
 * upgrade draft (design §5.1, §6.4, §6.8, §9.5). Pure logic — no networking, no timers, no DOM,
 * no Math.random. The host's session drives it and mirrors `state` to the guests.
 *
 * Two lists, on purpose:
 *  - `state.players` are the devices in the room. Dropping out of the lobby removes a player;
 *    dropping at any other time keeps the seat, marked disconnected, until the room is next in
 *    the lobby.
 *  - `state.cup.entrants` are the racers of a cup, set when the cup starts and kept in standings
 *    order. A person's entrant has the player's id; it stays in the cup even if the player leaves
 *    for good, and a computer driver then drives its kart. Someone who arrives after the cup began
 *    takes the place of its lowest-placed computer driver between two races, or a free place on the
 *    grid when there is none (see seatNewcomers).
 * Every method tolerates being called at the wrong time or with nonsense: it changes nothing.
 */
import { cleanName } from '@/core/catalog';
import type { CupState, LobbyPlayer, LobbyState, RaceSettings, RoomAuthority, RoomPhase } from '@/core/net';
import type { RaceSetup } from '@/core/sim';
import { CPU_LEVELS, SPEED_CLASSES, TRACK_IDS } from '@/core/types';
import { getTrackDef } from '@/tracks';
import { isLastRace, newCup, scoreRace, seatNewcomers } from './room/cup';
import { DRAFT } from './tuning';
import { isDraftDone, openDraft, settleDraft, takeCard, type DraftClock } from './room/draft';
import { catchUpGrid, cpuCountFor, kartsFor, lineUp, openingGrid } from './room/grid';
import {
  bySeat,
  freeSeat,
  isConnected,
  isPilot,
  isPlayerId,
  makePlayer,
  namesakes,
  ownName,
  successionOf,
} from './room/players';
import { cleanSeed, hashText, mixSeed } from './room/seed';

/** Test and debug overrides (URL flags, design §7.4) and the room's links to the outside. */
export interface RoomOptions {
  laps?: number;
  /** Number of computer drivers, 0..7 (default: fill the grid when settings.fillCpu is on). */
  cpuCount?: number;
  /**
   * Seed for the random choices that do not belong to one race (draft boards, cards taken for
   * someone, names for the nameless). Default: derived from the room code.
   */
  seed?: number;
  /**
   * The host clock in ms. pick() carries no time, so without this the next picker's timer starts
   * from the time of the latest advance()/update() call (up to one update interval early).
   */
  now?: () => number;
  /**
   * Take over a room that is already running (host handover): start from this mirrored state
   * instead of an empty lobby. Pass `raceId` too, so race numbers keep counting up.
   */
  resume?: LobbyState;
  /** The number of the last race the room ran (with `resume`). */
  raceId?: number;
  /**
   * A room of one: nobody else is kept waiting, so the draft clock stops while the game is not
   * running (a hidden page gets no frames and so no update() calls), as a solo race does.
   */
  solo?: boolean;
}

/**
 * Longer than this between two update() calls (ms, normally 500) and a solo game was not running.
 * The same measure as for a race (GAP_MS in race.ts): a machine drawing a frame a second is slow, not away.
 */
const SOLO_GAP_MS = 3000;

export const DEFAULT_RACE_SETTINGS: RaceSettings = {
  mode: 'single',
  track: 'megacity',
  speed: 'race',
  cpu: 'normal',
  fillCpu: true,
};

/** `base` with the valid fields of `patch` applied; the same object if nothing changes. */
function patchSettings(base: RaceSettings, patch: Partial<RaceSettings> | null | undefined): RaceSettings {
  if (!patch || typeof patch !== 'object') return base;
  const known = <T>(list: readonly T[], value: unknown, fallback: T): T =>
    (list as readonly unknown[]).includes(value) ? (value as T) : fallback;
  const next: RaceSettings = {
    mode: known(['single', 'cup'] as const, patch.mode, base.mode),
    track: known(TRACK_IDS, patch.track, base.track),
    speed: known(SPEED_CLASSES, patch.speed, base.speed),
    cpu: known(CPU_LEVELS, patch.cpu, base.cpu),
    fillCpu: typeof patch.fillCpu === 'boolean' ? patch.fillCpu : base.fillCpu,
  };
  const same =
    next.mode === base.mode &&
    next.track === base.track &&
    next.speed === base.speed &&
    next.cpu === base.cpu &&
    next.fillCpu === base.fillCpu;
  return same ? base : next;
}

/**
 * The state to resume a room from (RoomOptions.resume) so that the cup race it is loading or running
 * is run again from the grid: standings and upgrades are as they were when that race began, because
 * points are only awarded when a race ends. Null when there is no such race (no cup, or the race
 * has been scored). Resume, then advance(): the room goes straight to 'loading'.
 */
export function rerunState(room: LobbyState): LobbyState | null {
  const cup = room.cup;
  if (!cup || cup.finished || (room.phase !== 'loading' && room.phase !== 'racing')) return null;
  // A draft with no board is a finished draft: the next step from it is the race.
  return { ...room, phase: 'draft', cup: { ...cup, draft: null } };
}

/**
 * The state a device resumes a room from (RoomOptions.resume) when it takes over as host (design
 * §9.6): the room as that device last saw it, with `newHostId` as its host and one generation on.
 *  - Lobby, results, draft and podium carry over as they are.
 *  - A race that was loading or running cannot be carried over (its computer drivers lived on the
 *    old host): everyone goes back to the lobby. A cup keeps its standings and upgrades - points
 *    are only awarded when a race ends - and Start runs the interrupted race again.
 *  - The old host's seat is freed in the lobby; during a cup it waits for them, like any seat.
 * Null when `newHostId` is not a player of the room.
 */
export function handoverState(room: LobbyState, newHostId: string): LobbyState | null {
  if (!room.players.some((p) => p.id === newHostId)) return null;
  let { phase, cup } = room;
  if (phase === 'loading' || phase === 'racing') {
    phase = 'lobby';
    cup = cup && !cup.finished ? { ...cup, draft: null } : null;
  }
  let players = room.players.map((p) =>
    p.id === newHostId
      ? { ...p, host: true, connected: true }
      : p.host
        ? { ...p, host: false, connected: false }
        : p,
  );
  if (phase === 'lobby' && !cup) players = players.filter((p) => p.connected);
  return { ...room, phase, cup, players, generation: Math.max(0, Math.floor(room.generation) || 0) + 1 };
}

/** The part of the state that the phase transitions move. */
type Stage = Pick<LobbyState, 'phase' | 'players' | 'cup'>;

export function createRoomAuthority(
  roomCode: string,
  settings: Partial<RaceSettings> = {},
  options: RoomOptions = {},
): RoomAuthority {
  const roomSeed = cleanSeed(options.seed ?? hashText(roomCode));
  let raceId = Math.max(0, Math.floor(cleanSeed(options.raceId)));
  /** Seed of the latest race: makes the draft after it differ from cup to cup. */
  let raceSeed = 0;
  let lastNow = 0;
  let state: LobbyState = options.resume
    ? { ...options.resume, roomCode, succession: successionOf(options.resume.players), races: raceId }
    : {
        roomCode,
        phase: 'lobby',
        players: [],
        settings: { ...patchSettings(DEFAULT_RACE_SETTINGS, settings) },
        cup: null,
        succession: [],
        generation: 0,
        races: raceId,
      };
  // A draft taken over from another host: whoever is picking gets a full clock on this one.
  if (
    options.resume &&
    options.now &&
    state.phase === 'draft' &&
    state.cup?.draft &&
    !isDraftDone(state.cup)
  ) {
    const draft = state.cup.draft;
    state = {
      ...state,
      cup: { ...state.cup, draft: { ...draft, deadline: options.now() + DRAFT.pickSeconds * 1000 } },
    };
  }

  /** The one place the state changes: a fresh object, announced once. */
  const commit = (patch: Partial<LobbyState>): void => {
    const players = patch.players ?? state.players;
    state = { ...state, ...patch, succession: successionOf(players) };
    authority.onChange?.(state);
  };

  const seen = (nowMs: number): number => {
    if (Number.isFinite(nowMs)) lastNow = nowMs;
    return lastNow;
  };
  const clock = (): number => seen(options.now ? options.now() : lastNow);

  const draftClock = (cup: CupState, players: readonly LobbyPlayer[], now: number): DraftClock => ({
    now,
    seed: mixSeed(roomSeed, raceSeed, cup.raceIndex),
    picksAlone: (entrant) => !entrant.human || !isConnected(players, entrant.id),
  });

  /** The cup after a change of players or of time during a draft; untouched outside a draft. */
  const settled = (stage: Stage, now: number): CupState | null =>
    stage.phase === 'draft' && stage.cup
      ? settleDraft(stage.cup, draftClock(stage.cup, stage.players, now))
      : stage.cup;

  const toLobby = (stage: Stage): Stage => ({
    phase: 'lobby',
    players: stage.players.filter((p) => p.connected),
    cup: null,
  });

  /** The transition advance() makes from `stage`, or `stage` itself when there is none. */
  const moveOn = (stage: Stage, now: number): Stage => {
    const { phase, cup } = stage;
    if (phase === 'results') {
      if (!cup) return toLobby(stage);
      if (isLastRace(cup)) return { ...stage, phase: 'podium', cup: { ...cup, finished: true } };
      // Whoever arrived during the race is in the cup from here: they pick in this draft too.
      const next = seatNewcomers({ ...cup, raceIndex: cup.raceIndex + 1 }, stage.players);
      const draft: Stage = {
        ...stage,
        phase: 'draft',
        cup: openDraft(next, draftClock(next, stage.players, now).seed, now),
      };
      return { ...draft, cup: settled(draft, now) };
    }
    if (phase === 'draft' && cup && isDraftDone(cup))
      return { ...stage, phase: 'loading', cup: { ...cup, draft: null } };
    if (phase === 'podium') return toLobby(stage);
    return stage;
  };

  /** In the lobby with a cup under way: the cup's race was interrupted by a host handover. */
  const cupOnHold = (): boolean => state.phase === 'lobby' && state.cup !== null && !state.cup.finished;

  const settingsLocked = (): boolean =>
    state.phase === 'loading' ||
    state.phase === 'racing' ||
    (state.cup !== null && !state.cup.finished && !cupOnHold());

  const authority: RoomAuthority = {
    get state() {
      return state;
    },
    onChange: null,

    addPlayer(player) {
      if (!player || !isPlayerId(player.id)) return 'full';
      if (state.players.some((p) => p.id === player.id)) {
        authority.restorePlayer(player.id);
        return 'ok';
      }
      const seat = freeSeat(state.players, state.cup, player.id);
      if (seat < 0) return 'full';
      const others = namesakes(state.players, state.cup, player.id);
      commit({ players: bySeat([...state.players, makePlayer(player, seat, others, roomSeed)]) });
      return 'ok';
    },

    dropPlayer(playerId) {
      const player = state.players.find((p) => p.id === playerId);
      if (!player) return;
      if (state.phase === 'lobby') return authority.removePlayer(playerId);
      if (!player.connected) return;
      const players = state.players.map((p) => (p === player ? { ...p, connected: false } : p));
      commit({ players, cup: settled({ ...state, players }, clock()) });
    },

    restorePlayer(playerId) {
      const player = state.players.find((p) => p.id === playerId);
      if (!player) return false;
      if (!player.connected)
        commit({ players: state.players.map((p) => (p === player ? { ...p, connected: true } : p)) });
      return true;
    },

    removePlayer(playerId) {
      if (!state.players.some((p) => p.id === playerId)) return;
      const players = state.players.filter((p) => p.id !== playerId);
      commit({ players, cup: settled({ ...state, players }, clock()) });
    },

    setProfile(playerId, patch) {
      const player = state.players.find((p) => p.id === playerId);
      if (!player || !patch || typeof patch !== 'object') return;
      const wanted = cleanName(patch.name);
      const name = wanted ? ownName(wanted, namesakes(state.players, state.cup, playerId)) : player.name;
      const pilot = isPilot(patch.pilot) ? patch.pilot : player.pilot;
      if (name === player.name && pilot === player.pilot) return;
      const cup = state.cup;
      commit({
        players: state.players.map((p) => (p === player ? { ...p, name, pilot } : p)),
        // The racer in a running cup is the same person: the standings and the next grid follow.
        cup: cup && {
          ...cup,
          entrants: cup.entrants.map((e) => (e.human && e.id === playerId ? { ...e, name, pilot } : e)),
        },
      });
    },

    setSettings(patch) {
      if (settingsLocked()) return;
      const next = patchSettings(state.settings, patch);
      if (next === state.settings) return;
      // Choosing a single race in the lobby gives up a cup that was waiting to go on.
      if (cupOnHold() && next.mode === 'single') commit({ settings: next, cup: null });
      else commit({ settings: next });
    },

    beginRace(seed): RaceSetup {
      const now = clock();
      const raceSeedNow = cleanSeed(seed);
      // Expected from the lobby or right after a draft. From anywhere else, do what advance()
      // would have done first, so a caller that skips a step still gets a sensible race: a draft
      // left open is finished with a card taken for everyone who had not picked.
      let stage: Stage = state;
      if (stage.phase === 'results') stage = moveOn(stage, now);
      if (stage.phase === 'draft' && stage.cup) {
        stage = moveOn(
          { ...stage, cup: settleDraft(stage.cup, draftClock(stage.cup, stage.players, now), true) },
          now,
        );
      }
      if (stage.phase === 'podium') stage = moveOn(stage, now);

      const { settings } = state;
      const fresh = (): ReturnType<typeof lineUp> => {
        const humans = stage.players.filter((p) => p.connected).length;
        return lineUp(stage.players, cpuCountFor(humans, settings.fillCpu, options.cpuCount), raceSeedNow);
      };
      let cup = stage.cup;
      if (stage.phase === 'lobby') {
        // A cup waiting in the lobby (its race was interrupted by a host handover) carries on.
        const onHold = stage.cup && !stage.cup.finished && settings.mode === 'cup' ? stage.cup : null;
        cup = onHold
          ? seatNewcomers(onHold, stage.players)
          : settings.mode === 'cup'
            ? newCup(fresh())
            : null;
      }
      // Someone who arrived during the draft, or while the cup was on hold, races from here.
      else if (cup) cup = seatNewcomers(cup, stage.players);
      // No cup outside the lobby means a single race is being run again (a restart).
      const entrants = cup ? cup.entrants : fresh();
      const grid = !cup || cup.raceIndex === 0 ? openingGrid(entrants, raceSeedNow) : catchUpGrid(entrants);
      const trackId = (cup && cup.tracks[cup.raceIndex]) ?? settings.track;
      const laps = options.laps ?? getTrackDef(trackId).laps;

      raceId++;
      raceSeed = raceSeedNow;
      const setup: RaceSetup = {
        raceId,
        trackId,
        laps,
        speed: settings.speed,
        cpu: settings.cpu,
        seed: raceSeedNow,
        karts: kartsFor(grid, stage.players),
      };
      commit({ phase: 'loading', players: stage.players, cup, races: raceId });
      return setup;
    },

    raceStarted() {
      if (state.phase === 'loading') commit({ phase: 'racing' });
    },

    endRace(results) {
      // 'loading' too: a race can be called off before the countdown ends.
      if (state.phase !== 'racing' && state.phase !== 'loading') return;
      commit({ phase: 'results', cup: state.cup && scoreRace(state.cup, results) });
    },

    advance(nowMs): RoomPhase {
      const next = moveOn(state, seen(nowMs));
      if (next !== state) commit(next);
      return state.phase;
    },

    pick(entrantId, card) {
      const cup = state.cup;
      const draft = cup?.draft;
      if (state.phase !== 'draft' || !cup || !draft || draft.order[draft.turn] !== entrantId) return false;
      const now = clock();
      const taken = takeCard(cup, card, now);
      if (!taken) return false;
      commit({ cup: settled({ ...state, cup: taken }, now) });
      return true;
    },

    update(nowMs) {
      const before = lastNow;
      const now = seen(nowMs);
      const draft = state.phase === 'draft' ? state.cup?.draft : null;
      if (options.solo && state.cup && draft && now - before > SOLO_GAP_MS) {
        // Time the player did not see does not count against their pick.
        commit({ cup: { ...state.cup, draft: { ...draft, deadline: draft.deadline + (now - before) } } });
      }
      const cup = settled(state, now);
      if (cup !== state.cup) commit({ cup });
    },
  };
  return authority;
}
