/**
 * Networking entry point: the only net module the game layer imports.
 * PLACEHOLDER: a minimal solo session so the game can run before multiplayer exists. The real
 * sessions (design §9, §18.5) replace the bodies; keep the exported names and signatures.
 *
 * The room's rules (RoomAuthority, implemented in game/room.ts) are passed in by the game layer:
 * net never imports game.
 */
import { TransportError, type NetSession, type NetStatus, type RoomAuthority, type SessionHandlers, type Transport } from '@/core/net';
import type { IWorld } from '@/core/sim';
import type { KartControl, PilotId } from '@/core/types';
import { createLocalTransport, createPeerTransport } from './transport';
import { NET } from './tuning';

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
}

/** 'peer' = over the internet; 'local' = between tabs of one browser (tests and development). */
export function createTransport(kind: 'peer' | 'local'): Transport {
  return kind === 'local' ? createLocalTransport() : createPeerTransport();
}

/** A room of one: the same session interface with no network behind it. */
export function createSoloSession(authority: RoomAuthority, profile: Profile, options: SessionOptions = {}): NetSession {
  const me = 'p0';
  let raceId = 0;
  let world: IWorld | null = null;
  const status: NetStatus = { state: 'offline', error: null, hostSilent: false, rttMs: 0 };

  const begin = (): void => {
    const setup = authority.beginRace(options.seed ?? (Math.random() * 0x7fffffff) | 0);
    raceId = setup.raceId;
    const mine = setup.karts.find((k) => k.entrant === me);
    const controls: KartControl[] = setup.karts.map((k) => (k.entrant === me && !options.autopilot ? 'local' : 'ai'));
    session.handlers.raceInit?.(setup, mine ? mine.id : -1, controls);
  };

  const session: NetSession = {
    role: 'solo',
    myPlayerId: me,
    get room() {
      return authority.state;
    },
    status,
    handlers: {} as SessionHandlers,
    hostNow: () => performance.now(),

    setProfile(patch) {
      authority.setProfile(me, patch);
    },
    pickUpgrade(card) {
      authority.pick(me, card);
    },
    leave() {
      session.handlers.closed?.('left', '');
    },
    setSettings(patch) {
      authority.setSettings(patch);
    },
    startRace() {
      const phase = authority.state.phase;
      if (phase === 'loading' || phase === 'racing') return;
      begin();
    },
    advance() {
      if (authority.advance(session.hostNow()) === 'loading') begin();
    },
    kick() {},

    attachWorld(w) {
      world = w;
    },
    raceLoaded(id) {
      if (id !== raceId || authority.state.phase !== 'loading') return;
      authority.raceStarted();
      session.handlers.raceGo?.(session.hostNow() + (options.goDelayMs ?? NET.goDelayMs));
    },
    beforeStep() {},
    afterStep() {
      if (world && authority.state.phase === 'racing' && world.isOver()) {
        const results = world.results();
        authority.endRace(results);
        session.handlers.raceEnd?.(results, authority.state);
      }
    },
    update() {
      authority.update(session.hostNow());
    },
  };
  authority.onChange = (room) => session.handlers.room?.(room);
  authority.addPlayer({ id: me, name: profile.name, pilot: profile.pilot, host: true });
  return session;
}

/** Opens a room that others can join by code. Resolves once the room is reachable. */
export function createHostSession(_transport: Transport, _authority: RoomAuthority, _profile: Profile, _options: SessionOptions = {}): Promise<NetSession> {
  return Promise.reject(new TransportError('signaling', 'Multiplayer is not built yet.'));
}

/** Joins a room by code. Resolves once the host has welcomed this device. */
export function createGuestSession(_transport: Transport, _roomCode: string, _profile: Profile): Promise<NetSession> {
  return Promise.reject(new TransportError('signaling', 'Multiplayer is not built yet.'));
}
