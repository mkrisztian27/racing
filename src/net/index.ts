/**
 * Networking entry point: the only net module the game layer imports.
 * PLACEHOLDER: a minimal solo session so the game can run before multiplayer exists. The real
 * sessions (design §9) replace the bodies; keep the exported names and signatures.
 */
import { RANDOM_NAMES } from '@/core/catalog';
import {
  TransportError,
  type LobbyState,
  type NetSession,
  type NetStatus,
  type RaceSettings,
  type SessionHandlers,
  type Transport,
} from '@/core/net';
import type { IWorld, KartSetup, RaceSetup } from '@/core/sim';
import { MAX_KARTS, PILOT_IDS, type KartControl, type PilotId } from '@/core/types';
import { getTrackDef } from '@/tracks';
import { NET } from './tuning';

export interface Profile {
  name: string;
  pilot: PilotId;
}

/** Test and debug overrides (URL flags, design §7.4). */
export interface SessionOptions {
  laps?: number;
  /** Number of computer drivers, 0..7. */
  cpuCount?: number;
  seed?: number;
  /** Milliseconds between "everyone loaded" and GO. */
  goDelayMs?: number;
  /** The local player's kart is driven by a computer driver. */
  autopilot?: boolean;
}

export const DEFAULT_RACE_SETTINGS: RaceSettings = {
  mode: 'single',
  track: 'megacity',
  speed: 'race',
  cpu: 'normal',
  fillCpu: true,
};

/** 'peer' = over the internet; 'local' = between tabs of one browser (tests and development). */
export function createTransport(_kind: 'peer' | 'local'): Transport {
  const fail = (): Promise<never> => Promise.reject(new TransportError('signaling', 'Multiplayer is not built yet.'));
  return { host: fail, join: fail };
}

export function createSoloSession(profile: Profile, settings: Partial<RaceSettings> = {}, options: SessionOptions = {}): NetSession {
  const me = 'p0';
  let raceId = 0;
  let world: IWorld | null = null;
  const status: NetStatus = { state: 'offline', error: null, hostSilent: false, rttMs: 0 };
  let room: LobbyState = {
    roomCode: '',
    phase: 'lobby',
    players: [{ id: me, seat: 0, name: profile.name, pilot: profile.pilot, host: true, connected: true }],
    settings: { ...DEFAULT_RACE_SETTINGS, ...settings },
    cup: null,
    succession: [me],
    generation: 0,
  };
  const setRoom = (patch: Partial<LobbyState>): void => {
    room = { ...room, ...patch };
    session.handlers.room?.(room);
  };

  const session: NetSession = {
    role: 'solo',
    myPlayerId: me,
    get room() {
      return room;
    },
    status,
    handlers: {} as SessionHandlers,
    hostNow: () => performance.now(),

    setProfile(patch) {
      setRoom({ players: room.players.map((p) => ({ ...p, ...patch })) });
    },
    pickUpgrade() {},
    leave() {
      session.handlers.closed?.('left', '');
    },
    setSettings(patch) {
      setRoom({ settings: { ...room.settings, ...patch } });
    },
    startRace() {
      if (room.phase === 'loading' || room.phase === 'racing') return;
      raceId++;
      const player = room.players[0]!;
      const cpuCount = Math.min(MAX_KARTS - 1, options.cpuCount ?? (room.settings.fillCpu ? MAX_KARTS - 1 : 0));
      const total = cpuCount + 1;
      const spare = PILOT_IDS.filter((p) => p !== player.pilot);
      const karts: KartSetup[] = [];
      for (let i = 0; i < cpuCount; i++) {
        karts.push({
          id: i,
          seat: i + 1,
          name: RANDOM_NAMES[i % RANDOM_NAMES.length]!,
          pilot: spare[i % spare.length]!,
          human: false,
          entrant: `cpu:${i}`,
          upgrades: [],
        });
      }
      // A solo player starts at the back of the grid.
      karts.push({ id: total - 1, seat: 0, name: player.name, pilot: player.pilot, human: true, entrant: me, upgrades: [] });
      const setup: RaceSetup = {
        raceId,
        trackId: room.settings.track,
        laps: options.laps ?? getTrackDef(room.settings.track).laps,
        speed: room.settings.speed,
        cpu: room.settings.cpu,
        seed: options.seed ?? (Math.random() * 0x7fffffff) | 0,
        karts,
      };
      const controls: KartControl[] = karts.map((k) => (k.human && !options.autopilot ? 'local' : 'ai'));
      setRoom({ phase: 'loading' });
      session.handlers.raceInit?.(setup, total - 1, controls);
    },
    advance() {
      if (room.phase === 'results') setRoom({ phase: 'lobby' });
    },
    kick() {},

    attachWorld(w) {
      world = w;
    },
    raceLoaded(id) {
      if (id !== raceId || room.phase !== 'loading') return;
      setRoom({ phase: 'racing' });
      session.handlers.raceGo?.(session.hostNow() + (options.goDelayMs ?? NET.goDelayMs));
    },
    beforeStep() {},
    afterStep() {
      if (world && room.phase === 'racing' && world.isOver()) {
        const results = world.results();
        setRoom({ phase: 'results' });
        session.handlers.raceEnd?.(results, room);
      }
    },
    update() {},
  };
  return session;
}

export function createHostSession(_transport: Transport, _profile: Profile, _settings: Partial<RaceSettings> = {}, _options: SessionOptions = {}): Promise<NetSession> {
  return Promise.reject(new TransportError('signaling', 'Multiplayer is not built yet.'));
}

export function createGuestSession(_transport: Transport, _roomCode: string, _profile: Profile): Promise<NetSession> {
  return Promise.reject(new TransportError('signaling', 'Multiplayer is not built yet.'));
}
