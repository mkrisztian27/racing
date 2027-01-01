/**
 * The rules behind a room: who sits where, race settings, building the grid, cup points and the
 * upgrade draft (design §5.1, §6.4, §6.8). Pure logic — no networking, no timers, no DOM.
 * PLACEHOLDER: single races only (no cup, no draft, no reconnect seats). The real authority
 * replaces the body; keep the exported names.
 */
import { RANDOM_NAMES } from '@/core/catalog';
import { MAX_PLAYERS, type LobbyPlayer, type LobbyState, type RaceSettings, type RoomAuthority, type RoomPhase } from '@/core/net';
import type { KartSetup, RaceResult, RaceSetup } from '@/core/sim';
import { MAX_KARTS, PILOT_IDS, type PilotId } from '@/core/types';
import { getTrackDef } from '@/tracks';

/** Test and debug overrides (URL flags, design §7.4). */
export interface RoomOptions {
  laps?: number;
  /** Number of computer drivers, 0..7 (default: fill the grid when settings.fillCpu is on). */
  cpuCount?: number;
}

export const DEFAULT_RACE_SETTINGS: RaceSettings = {
  mode: 'single',
  track: 'megacity',
  speed: 'race',
  cpu: 'normal',
  fillCpu: true,
};

export function createRoomAuthority(roomCode: string, settings: Partial<RaceSettings> = {}, options: RoomOptions = {}): RoomAuthority {
  let raceId = 0;
  let state: LobbyState = {
    roomCode,
    phase: 'lobby',
    players: [],
    settings: { ...DEFAULT_RACE_SETTINGS, ...settings },
    cup: null,
    succession: [],
    generation: 0,
  };
  const change = (patch: Partial<LobbyState>): void => {
    state = { ...state, ...patch };
    state.succession = state.players.filter((p) => p.connected).map((p) => p.id);
    authority.onChange?.(state);
  };

  const authority: RoomAuthority = {
    get state() {
      return state;
    },
    onChange: null,

    addPlayer(player) {
      if (state.players.some((p) => p.id === player.id)) return 'ok';
      if (state.players.length >= MAX_PLAYERS) return 'full';
      let seat = 0;
      while (state.players.some((p) => p.seat === seat)) seat++;
      const entry: LobbyPlayer = { ...player, seat, connected: true };
      change({ players: [...state.players, entry] });
      return 'ok';
    },
    dropPlayer(playerId) {
      change({ players: state.players.filter((p) => p.id !== playerId) });
    },
    restorePlayer() {
      return false;
    },
    removePlayer(playerId) {
      change({ players: state.players.filter((p) => p.id !== playerId) });
    },
    setProfile(playerId, patch) {
      change({ players: state.players.map((p) => (p.id === playerId ? { ...p, ...patch } : p)) });
    },
    setSettings(patch) {
      change({ settings: { ...state.settings, ...patch } });
    },

    beginRace(seed): RaceSetup {
      raceId++;
      const humans = state.players.slice(0, MAX_KARTS);
      const room = MAX_KARTS - humans.length;
      const cpuCount = Math.max(0, Math.min(room, options.cpuCount ?? (state.settings.fillCpu ? room : 0)));
      const taken = new Set<PilotId>(humans.map((p) => p.pilot));
      const spare = PILOT_IDS.filter((p) => !taken.has(p));
      const freeSeats: number[] = [];
      for (let s = 0; s < MAX_KARTS; s++) if (!humans.some((p) => p.seat === s)) freeSeats.push(s);
      const karts: KartSetup[] = [];
      // Computer drivers take the front of the grid; people start behind them.
      for (let i = 0; i < cpuCount; i++) {
        karts.push({
          id: karts.length,
          seat: freeSeats[i] ?? i,
          name: RANDOM_NAMES[i % RANDOM_NAMES.length]!,
          pilot: spare.length > 0 ? spare[i % spare.length]! : PILOT_IDS[i % PILOT_IDS.length]!,
          human: false,
          entrant: `cpu:${i}`,
          upgrades: [],
        });
      }
      for (const p of humans) {
        karts.push({ id: karts.length, seat: p.seat, name: p.name, pilot: p.pilot, human: true, entrant: p.id, upgrades: [] });
      }
      change({ phase: 'loading' });
      return {
        raceId,
        trackId: state.settings.track,
        laps: options.laps ?? getTrackDef(state.settings.track).laps,
        speed: state.settings.speed,
        cpu: state.settings.cpu,
        seed,
        karts,
      };
    },
    raceStarted() {
      if (state.phase === 'loading') change({ phase: 'racing' });
    },
    endRace(_results: RaceResult[]) {
      if (state.phase === 'racing' || state.phase === 'loading') change({ phase: 'results' });
    },
    advance(_nowMs): RoomPhase {
      if (state.phase === 'results' || state.phase === 'podium' || state.phase === 'draft') change({ phase: 'lobby' });
      return state.phase;
    },
    pick() {
      return false;
    },
    update() {},
  };
  return authority;
}
