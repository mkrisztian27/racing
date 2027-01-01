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
import { neutralInput, type InputState } from '@/core/input';
import type { KartSetup, NetEvent, RaceResult, RaceSetup, SimEvent } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import { MAX_KARTS, PILOT_IDS, type KartControl, type PilotId } from '@/core/types';
import { createGuestSession, createHostSession, type SessionOptions } from '@/net';
import type { TokenStore } from '@/net/session/token';
import { createMemoryHub, type MemoryDevice, type MemoryHub } from '@/net/transport/memory';
import { buildTrack } from '@/sim/track/build';
import { COUNTDOWN, TICK_RATE } from '@/sim/tuning';
import { createWorld, type World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';
import { botInput } from './bot';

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

interface Point {
  x: number;
  y: number;
  z: number;
}

/** Ticks of history a device keeps for pictureAt(): far more than two devices are ever apart. */
const PAST_TICKS = 64;

/** Lateral offsets (m, positive = right) the stand-in players drive at, by kart id. */
const BOT_LANES = [2, 4.5, 6, 3, 5] as const;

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
  /** Called with everything this device's World reported in a tick (effects, sounds, HUD). */
  onSimEvents: ((events: SimEvent[], world: World) => void) | null = null;
  /**
   * The hands on this device's controls: a plain bot that races properly (computer drivers are
   * the World's own business). Each kart keeps to a lane of its own, clear of the test track's
   * pillar. A test can take the wheel by replacing it.
   */
  pilot: (world: World, kart: number, out: InputState) => InputState = (world, kart, out) =>
    botInput(world, kart, out, { lane: BOT_LANES[kart % BOT_LANES.length]! });
  private inject: NetEvent[] = [];
  private frames = 0;
  private readonly input = neutralInput();
  /** Where this device had every kart after each of its last few ticks. */
  private readonly past: { tick: number; karts: Point[] }[] = [];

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

  private remember(world: World): void {
    const slot = (this.past[world.tick % PAST_TICKS] ??= { tick: -1, karts: [] });
    slot.tick = world.tick;
    world.karts.forEach((k, i) => {
      const p = (slot.karts[i] ??= { x: 0, y: 0, z: 0 });
      p.x = k.pos.x;
      p.y = k.pos.y;
      p.z = k.pos.z;
    });
  }

  /**
   * Where this device had a kart after a given tick, or null if that is too long ago or yet to
   * come. Two devices are rarely on the same tick at the same moment: this is how to compare
   * them tick for tick all the same.
   */
  pictureAt(kart: number, tick: number): Point | null {
    const slot = this.past[tick % PAST_TICKS];
    return slot && slot.tick === tick ? (slot.karts[kart] ?? null) : null;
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
        for (const k of this.world.karts)
          if (k.control === 'local') this.world.setInput(k.id, this.pilot(this.world, k.id, this.input));
        this.session.beforeStep();
        this.world.step();
        this.session.afterStep();
        this.remember(this.world);
        const events = this.world.drainEvents();
        if (events.length > 0) this.onSimEvents?.(events, this.world);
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
  /**
   * How far apart two devices have a kart, tick for tick: the median over the next `frames`
   * frames, so that one knock at the wrong moment does not decide a test.
   */
  apart(a: Device, b: Device, kart: number, frames?: number): Promise<number>;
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
  /** Extra session options for the host's device only. */
  hostSession?: SessionOptions;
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
  const sessionOptions: SessionOptions = { seed: 5, goDelayMs: options.goDelayMs ?? 400 };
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
      { ...sessionOptions, now: host.now, ...options.hostSession },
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
        // Waiting for a welcome and knocking again run on the simulated clock like everything else.
        timer: (fn, ms) => hub.after(ms, fn),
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
    async apart(a, b, kart, frames = 45) {
      const seen: number[] = [];
      for (let i = 0; i < frames; i++) {
        await run(FRAME_MS);
        if (!a.world || !b.world) continue;
        const tick = Math.min(a.world.tick, b.world.tick);
        const pa = a.pictureAt(kart, tick);
        const pb = b.pictureAt(kart, tick);
        if (pa && pb) seen.push(dist(pa, pb));
      }
      seen.sort((x, y) => x - y);
      return seen.length > 0 ? seen[seen.length >> 1]! : Infinity;
    },
  };
}

/** Things that change a kart's velocity at once on the device that simulates it. */
const KNOCKS: ReadonlySet<SimEvent['type']> = new Set(['wallHit', 'bump', 'hit', 'geyser']);

/**
 * What no other device can see coming for a kart: a knock (it hit a wall, an obstacle, another
 * kart or an item on its own device, and is suddenly going somewhere else) and the rescue drone
 * (which carries it along a path of its own). Until the news arrives, the other devices' pictures
 * are off by however far the kart did not go.
 */
export interface Upsets {
  /** Race seconds from the kart's last knock on its owner's device to `time` (Infinity: never). */
  sinceKnock(kart: number, time: number): number;
  /** Race seconds from the last moment the rescue drone had the kart to `time` (0 while it has it). */
  sinceRescue(kart: number, time: number): number;
  /** Looks at every kart on its owner's device; call once a frame. */
  note(): void;
  knocks: number;
  rescues: number;
}

export function watchUpsets(devices: Device[], owner: (kart: number) => Device): Upsets {
  const knockedAt = new Map<number, number>();
  const rescuedAt = new Map<number, number>();
  const carried = new Set<number>();
  const since = (at: Map<number, number>, kart: number, time: number): number => {
    const t = at.get(kart);
    return t === undefined ? Infinity : Math.max(0, time - t);
  };
  const upsets: Upsets = {
    knocks: 0,
    rescues: 0,
    sinceKnock: (kart, time) => since(knockedAt, kart, time),
    sinceRescue: (kart, time) => since(rescuedAt, kart, time),
    note() {
      for (const d of devices) {
        for (const k of d.world?.karts ?? []) {
          if (owner(k.id) !== d) continue;
          if (k.respawnT > 0) {
            rescuedAt.set(k.id, d.world!.time);
            if (!carried.has(k.id)) upsets.rescues++;
            carried.add(k.id);
          } else {
            carried.delete(k.id);
          }
        }
      }
    },
  };
  for (const d of devices) {
    d.onSimEvents = (events, world) => {
      for (const ev of events) {
        if (!KNOCKS.has(ev.type) || !('kart' in ev) || owner(ev.kart) !== d) continue;
        knockedAt.set(ev.kart, world.time);
        upsets.knocks++;
      }
    };
  }
  return upsets;
}

/** Running count, mean and worst of a series of errors. */
export class Spread {
  count = 0;
  sum = 0;
  worst = 0;
  add(value: number): void {
    this.count++;
    this.sum += value;
    if (value > this.worst) this.worst = value;
  }
  get mean(): number {
    return this.count > 0 ? this.sum / this.count : 0;
  }
}

/** Distance between two points. */
export function dist(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}
