/**
 * A test bench for the sessions: several "devices" on an in-memory network, each with its own
 * session, its own World and a small stand-in for the game loop that keeps the World in step with
 * the host clock. Time only moves when run() is called, so every test is deterministic.
 */
import { RANDOM_NAMES } from '@/core/catalog';
import {
  MAX_PLAYERS,
  type LobbyPlayer,
  type LobbyState,
  type NetSession,
  type NetStatus,
  type RaceSettings,
  type RoomAuthority,
  type RoomPhase,
} from '@/core/net';
import type { KartSetup, NetEvent, RaceResult, RaceSetup } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import { MAX_KARTS, PILOT_IDS, type KartControl, type PilotId } from '@/core/types';
import { createGuestSession, createHostSession, type SessionOptions } from '@/net';
import type { TokenStore } from '@/net/session/token';
import { createMemoryHub, type MemoryDevice, type MemoryHub } from '@/net/transport/memory';
import { buildTrack } from '@/sim/track/build';
import { COUNTDOWN, TICK_RATE } from '@/sim/tuning';
import { createWorld, type World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';

export const FRAME_MS = 1000 / TICK_RATE;

let sharedTrack: TrackRuntime | null = null;
export function testTrack(): TrackRuntime {
  return (sharedTrack ??= buildTrack(makeOvalDef('megacity', 'Test Oval', 'megacity')));
}

// =================================================================================================
// Room rules for tests
// =================================================================================================

export interface TestAuthority extends RoomAuthority {
  picks: { entrant: string; card: number }[];
  lastResults: RaceResult[] | null;
}

/**
 * Small, predictable room rules: single races, computer drivers at the front of the grid, and —
 * unlike the early placeholder in game/room.ts — seats that wait for a dropped player mid-race.
 */
export function createTestAuthority(
  roomCode = 'TESTS',
  options: { laps?: number; cpuCount?: number } = {},
): TestAuthority {
  let raceId = 0;
  let state: LobbyState = {
    roomCode,
    phase: 'lobby',
    players: [],
    settings: { mode: 'single', track: 'megacity', speed: 'race', cpu: 'normal', fillCpu: true },
    cup: null,
    succession: [],
    generation: 0,
  };
  const change = (patch: Partial<LobbyState>): void => {
    state = { ...state, ...patch };
    state.succession = state.players.filter((p) => p.connected && !p.host).map((p) => p.id);
    authority.onChange?.(state);
  };
  const setPhase = (phase: RoomPhase): void => change({ phase });

  const authority: TestAuthority = {
    picks: [],
    lastResults: null,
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
    dropPlayer(id) {
      if (state.phase === 'lobby') change({ players: state.players.filter((p) => p.id !== id) });
      else change({ players: state.players.map((p) => (p.id === id ? { ...p, connected: false } : p)) });
    },
    restorePlayer(id) {
      const seat = state.players.find((p) => p.id === id);
      if (!seat || seat.connected) return false;
      change({ players: state.players.map((p) => (p.id === id ? { ...p, connected: true } : p)) });
      return true;
    },
    removePlayer(id) {
      change({ players: state.players.filter((p) => p.id !== id) });
    },
    setProfile(id, patch) {
      change({ players: state.players.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
    },
    setSettings(patch: Partial<RaceSettings>) {
      change({ settings: { ...state.settings, ...patch } });
    },
    beginRace(seed): RaceSetup {
      raceId++;
      const humans = state.players.slice(0, MAX_KARTS);
      const cpuCount = Math.max(
        0,
        Math.min(MAX_KARTS - humans.length, options.cpuCount ?? MAX_KARTS - humans.length),
      );
      const karts: KartSetup[] = [];
      for (let i = 0; i < cpuCount; i++) {
        karts.push({
          id: karts.length,
          seat: 7 - i,
          name: RANDOM_NAMES[i % RANDOM_NAMES.length]!,
          pilot: PILOT_IDS[(i + 3) % PILOT_IDS.length]!,
          human: false,
          entrant: `cpu:${i}`,
          upgrades: [],
        });
      }
      for (const p of humans)
        karts.push({
          id: karts.length,
          seat: p.seat,
          name: p.name,
          pilot: p.pilot,
          human: true,
          entrant: p.id,
          upgrades: [],
        });
      setPhase('loading');
      return {
        raceId,
        trackId: 'megacity',
        laps: options.laps ?? 1,
        speed: 'race',
        cpu: 'normal',
        seed,
        karts,
      };
    },
    raceStarted() {
      if (state.phase === 'loading') setPhase('racing');
    },
    endRace(results) {
      authority.lastResults = results;
      if (state.phase === 'racing' || state.phase === 'loading') setPhase('results');
    },
    advance(): RoomPhase {
      if (state.phase === 'results')
        change({ phase: 'lobby', players: state.players.filter((p) => p.connected) });
      return state.phase;
    },
    pick(entrant, card) {
      authority.picks.push({ entrant, card });
      return true;
    },
    update() {},
  };
  return authority;
}

// =================================================================================================
// Devices
// =================================================================================================

export function memoryStore(): TokenStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

/** Events with a box number from here up are test markers: recorded, not given to the World. */
export const MARKER_BOX = 1000;

export class Device {
  session!: NetSession;
  world: World | null = null;
  setup: RaceSetup | null = null;
  myKart = -1;
  controls: KartControl[] = [];
  goAt = 0;
  raceInits = 0;
  results: RaceResult[] | null = null;
  rooms: LobbyState[] = [];
  statuses: NetStatus[] = [];
  closed: { reason: string; message: string; at: number } | null = null;
  /** Remote events handed to this device's World, in order. */
  applied: NetEvent[] = [];
  /** Events this device's World produced (plus injected markers), in order. */
  emitted: NetEvent[] = [];
  /** A device that is "asleep" runs nothing. */
  frozen = false;
  private inject: NetEvent[] = [];
  private frames = 0;

  constructor(
    readonly name: string,
    readonly transport: MemoryDevice,
    readonly track: TrackRuntime,
    /** This device's own clock: the hub's time plus a fixed offset nobody else knows. */
    readonly now: () => number,
  ) {}

  adopt(session: NetSession): void {
    this.session = session;
    session.handlers = {
      room: (room) => this.rooms.push(room),
      status: (status) => this.statuses.push({ ...status }),
      closed: (reason, message) => (this.closed = { reason, message, at: this.now() }),
      raceInit: (setup, myKart, controls) => {
        this.raceInits++;
        this.setup = setup;
        this.myKart = myKart;
        this.controls = controls.slice();
        this.goAt = 0;
        this.results = null;
        this.applied = [];
        this.emitted = [];
        const world = createWorld(setup, this.track);
        controls.forEach((control, kart) => world.setControl(kart, control));
        const apply = world.applyRemoteEvent.bind(world);
        world.applyRemoteEvent = (ev) => {
          this.applied.push(ev);
          if (!(ev.e === 'box' && ev.box >= MARKER_BOX)) apply(ev);
        };
        const drain = world.drainNetEvents.bind(world);
        world.drainNetEvents = () => {
          const out = [...drain(), ...this.inject];
          this.inject = [];
          this.emitted.push(...out);
          return out;
        };
        this.world = world;
        session.attachWorld(world);
        session.raceLoaded(setup.raceId);
      },
      raceGo: (goAt) => (this.goAt = goAt),
      raceEnd: (results) => (this.results = results),
    };
  }

  /** Queues a marker event as if this device's World had produced it. */
  mark(box: number): void {
    this.inject.push({ e: 'box', kart: this.myKart, box: MARKER_BOX + box });
  }

  /** One display frame of the stand-in game loop. */
  frame(): void {
    if (this.frozen || !this.session) return;
    if (this.world && this.goAt !== 0 && !this.closed) {
      const target = Math.floor(((this.session.hostNow() - this.goAt) / 1000 + COUNTDOWN) * TICK_RATE);
      let guard = 0;
      while (this.world.tick < target && guard++ < 100000) {
        this.session.beforeStep();
        this.world.step();
        this.session.afterStep();
      }
    }
    if (this.frames++ % 15 === 0) this.session.update();
  }
}

export interface Rig {
  hub: MemoryHub;
  authority: TestAuthority;
  host: Device;
  guests: Device[];
  devices: Device[];
  /** Moves simulated time forward frame by frame, running every device's loop. */
  run(ms: number): Promise<void>;
  /** Runs until `done()` or until `maxMs` has passed; returns whether it became true. */
  runUntil(done: () => boolean, maxMs: number): Promise<boolean>;
  addGuest(
    name: string,
    options?: { pilot?: PilotId; store?: TokenStore | null; clockOffset?: number; session?: SessionOptions },
  ): Promise<Device>;
  /** Starts a join without waiting for it (for joins that are expected to fail). */
  tryJoin(name: string, store?: TokenStore | null): { device: Device; result: Promise<NetSession> };
}

export interface RigOptions {
  laps?: number;
  cpuCount?: number;
  latencyMs?: number;
  jitterMs?: number;
  fastLoss?: number;
  goDelayMs?: number;
  seed?: number;
  authority?: RoomAuthority;
}

export async function createRig(options: RigOptions = {}): Promise<Rig> {
  const hub = createMemoryHub({ seed: options.seed ?? 11 });
  hub.setConditions({
    latencyMs: options.latencyMs ?? 0,
    jitterMs: options.jitterMs ?? 0,
    fastLoss: options.fastLoss ?? 0,
  });
  const track = testTrack();
  const authority = (options.authority as TestAuthority | undefined) ?? createTestAuthority('TESTS', options);
  const sessionOptions: SessionOptions = { seed: 5, goDelayMs: options.goDelayMs ?? 400, autopilot: true };
  const devices: Device[] = [];
  const guests: Device[] = [];

  const flush = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  };
  const run = async (ms: number): Promise<void> => {
    for (let t = 0; t < ms; t += FRAME_MS) {
      hub.advance(FRAME_MS);
      await flush();
      for (const d of devices) d.frame();
      await flush();
    }
  };
  const runUntil = async (done: () => boolean, maxMs: number): Promise<boolean> => {
    for (let t = 0; t < maxMs && !done(); t += FRAME_MS) await run(FRAME_MS);
    return done();
  };

  const host = new Device('host', hub.transport(), track, hub.now);
  host.adopt(
    await createHostSession(
      host.transport,
      authority,
      { name: 'Hosty', pilot: 'pix' },
      { ...sessionOptions, now: host.now },
    ),
  );
  devices.push(host);

  const makeGuest = (
    name: string,
    o: { pilot?: PilotId; store?: TokenStore | null; clockOffset?: number; session?: SessionOptions } = {},
  ): { device: Device; result: Promise<NetSession> } => {
    const offset = o.clockOffset ?? 1000 * (devices.length + guests.length + 1) + 0.37;
    const device = new Device(name, hub.transport(), track, () => hub.now() + offset);
    const result = createGuestSession(
      device.transport,
      host.session.room.roomCode,
      { name, pilot: o.pilot ?? 'nova' },
      {
        ...sessionOptions,
        now: device.now,
        storage: o.store === undefined ? memoryStore() : o.store,
        ...o.session,
      },
    );
    return { device, result };
  };

  return {
    hub,
    authority,
    host,
    guests,
    devices,
    run,
    runUntil,
    async addGuest(name, o) {
      const { device, result } = makeGuest(name, o);
      let session: NetSession | null = null;
      let failure: unknown = null;
      result.then(
        (s) => (session = s),
        (e) => (failure = e),
      );
      await runUntil(() => session !== null || failure !== null, 3000);
      if (!session) throw failure ?? new Error(`${name} could not join`);
      device.adopt(session);
      devices.push(device);
      guests.push(device);
      // Let the first burst of clock pings finish.
      await run(Math.max(200, 12 * (options.latencyMs ?? 0)));
      return device;
    },
    tryJoin(name, store) {
      return makeGuest(name, { store });
    },
  };
}

/** Distance between two points. */
export function dist(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}
