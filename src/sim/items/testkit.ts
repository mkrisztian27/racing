/**
 * Helpers for the item tests (tests/sim-items*.test.ts). Not used by the game.
 *
 * The tests put karts where they need them by writing their state directly and hold them there,
 * so they do not depend on how the driving physics behaves.
 */
import { neutralInput } from '@/core/input';
import { copy, scale, set } from '@/core/math';
import { makeKartNetState, type KartSetup, type NetEvent, type RaceSetup, type SimEvent } from '@/core/sim';
import { makeFrame, type TrackRuntime } from '@/core/track';
import { PILOT_IDS, type ItemId, type UpgradeId } from '@/core/types';
import { COUNTDOWN, TICK_RATE } from '../tuning';
import { createWorld, type World } from '../world';

const frame = makeFrame();

export function makeSetup(karts: number, upgrades: Record<number, UpgradeId[]> = {}, seed = 7): RaceSetup {
  const list: KartSetup[] = [];
  for (let i = 0; i < karts; i++) {
    list.push({
      id: i,
      seat: i,
      name: `K${i}`,
      pilot: PILOT_IDS[i % PILOT_IDS.length]!,
      human: true,
      entrant: `p${i}`,
      upgrades: upgrades[i] ?? [],
    });
  }
  return { raceId: 1, trackId: 'megacity', laps: 3, speed: 'race', cpu: 'normal', seed, karts: list };
}

/** Jumps to the tick of GO, so the next step() starts the race. */
export function skipCountdown(world: World): void {
  world.tick = COUNTDOWN * TICK_RATE;
  world.time = 0;
}

/**
 * Puts a kart at a place on the main ribbon, facing along the road, moving at `speed`.
 * Its race progress is set to match so that a larger s means a better rank.
 */
export function place(world: World, kart: number, s: number, d = 0, speed = 0): void {
  const k = world.karts[kart]!;
  const f = world.track.frameAt(0, s, frame);
  k.at.ribbon = 0;
  k.at.s = s;
  k.at.d = d;
  k.at.h = 0;
  world.track.toWorld(0, s, d, 0, k.pos);
  copy(k.prevPos, k.pos);
  copy(k.fwd, f.t);
  copy(k.up, f.n);
  scale(k.vel, f.t, speed);
  k.speed = speed;
  k.grounded = true;
  k.lastSafe.ribbon = 0;
  k.lastSafe.s = s;
  k.lastSafe.d = d;
  k.lastSafe.h = 0;
  k.progress = s;
  k.maxProgress = Math.max(k.maxProgress, s);
}

/** Where each kart is held during a test: kart id -> [s, d]. */
export type Pins = Record<number, [number, number]>;

function hold(world: World, pins: Pins): void {
  for (const id of Object.keys(pins)) {
    const k = world.karts[Number(id)];
    const pin = pins[Number(id)]!;
    if (k && world.owns(k)) place(world, k.id, pin[0], pin[1]);
  }
}

/** Puts an item straight into a kart's slot. */
export function give(world: World, kart: number, item: ItemId, count = 1): void {
  const k = world.karts[kart]!;
  k.item = item;
  k.itemCount = count;
  k.rouletteT = 0;
}

/** Presses and releases the item button of a local kart: step() must run once in between. */
export function press(world: World, kart: number, lookBack = false): void {
  world.setInput(kart, { ...neutralInput(), item: true, lookBack });
}
export function release(world: World, kart: number): void {
  world.setInput(kart, neutralInput());
}

/** One world in which this device owns every kart; all stand still unless a test moves them. */
export function soloWorld(
  track: TrackRuntime,
  karts: number,
  upgrades: Record<number, UpgradeId[]> = {},
  seed = 7,
): World {
  const world = createWorld(makeSetup(karts, upgrades, seed), track);
  for (const k of world.karts) world.setControl(k.id, 'local');
  skipCountdown(world);
  return world;
}

/** Steps a world `ticks` times, holding the pinned karts in place, and returns the events. */
export function run(world: World, ticks: number, pins: Pins = {}, each?: (tick: number) => void): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    hold(world, pins);
    each?.(i);
    world.step();
    events.push(...world.drainEvents());
  }
  return events;
}

/** Presses the item button for one tick, lets go for one tick, and returns the events of both. */
export function tap(world: World, kart: number, pins: Pins = {}, lookBack = false): SimEvent[] {
  press(world, kart, lookBack);
  const events = run(world, 1, pins);
  release(world, kart);
  events.push(...run(world, 1, pins));
  return events;
}

// ---- two devices -----------------------------------------------------------------------------

export interface Pair {
  a: World;
  b: World;
  /** Everything each device has shown so far. */
  eventsA: SimEvent[];
  eventsB: SimEvent[];
  /** Replicated events on their way: [tick they arrive, event]. */
  toA: [number, NetEvent][];
  toB: [number, NetEvent][];
  /** Ticks an event spends on the wire. */
  latency: number;
  ticks: number;
}

/**
 * Two devices in one race: device A owns the karts in `ownedByA`, device B owns the rest. Each
 * sees the other's karts as 'remote'.
 */
export function makePair(
  track: TrackRuntime,
  karts: number,
  ownedByA: number[],
  latency = 0,
  upgrades: Record<number, UpgradeId[]> = {},
): Pair {
  const a = createWorld(makeSetup(karts, upgrades, 11), track);
  const b = createWorld(makeSetup(karts, upgrades, 23), track);
  for (let i = 0; i < karts; i++) {
    const mine = ownedByA.includes(i);
    a.setControl(i, mine ? 'local' : 'remote');
    b.setControl(i, mine ? 'remote' : 'local');
  }
  skipCountdown(a);
  skipCountdown(b);
  return { a, b, eventsA: [], eventsB: [], toA: [], toB: [], latency, ticks: 0 };
}

const net = makeKartNetState();

function deliver(world: World, queue: [number, NetEvent][], now: number): void {
  while (queue.length > 0 && queue[0]![0] <= now) world.applyRemoteEvent(queue.shift()![1]);
}

/** Copies the karts each device owns to the other, as the snapshots would. */
function exchangeKarts(from: World, to: World): void {
  for (const k of from.karts) if (from.owns(k)) to.applyRemoteKart(k.id, from.getNetState(k.id, net));
}

/**
 * Steps both devices once, then exchanges kart states and replicated events (through JSON, as on
 * the wire). Pinned karts are held by the device that owns them.
 */
export function stepPair(pair: Pair, pins: Pins = {}): void {
  const { a, b } = pair;
  hold(a, pins);
  hold(b, pins);
  a.step();
  b.step();
  pair.ticks++;
  exchangeKarts(a, b);
  exchangeKarts(b, a);
  for (const ev of a.drainNetEvents())
    pair.toB.push([pair.ticks + pair.latency, JSON.parse(JSON.stringify(ev)) as NetEvent]);
  for (const ev of b.drainNetEvents())
    pair.toA.push([pair.ticks + pair.latency, JSON.parse(JSON.stringify(ev)) as NetEvent]);
  deliver(a, pair.toA, pair.ticks);
  deliver(b, pair.toB, pair.ticks);
  pair.eventsA.push(...a.drainEvents());
  pair.eventsB.push(...b.drainEvents());
}

export function runPair(pair: Pair, ticks: number, pins: Pins = {}): void {
  for (let i = 0; i < ticks; i++) stepPair(pair, pins);
}

/** Puts the same placement on both devices before the first exchange. */
export function placeBoth(pair: Pair, kart: number, s: number, d = 0): void {
  place(pair.a, kart, s, d);
  place(pair.b, kart, s, d);
}

/** Clears the timers the driving code counts down, so a test can hit the same kart again. */
export function recover(world: World, kart: number): void {
  const k = world.karts[kart]!;
  k.spinT = 0;
  k.invulnT = 0;
  set(k.vel, 0, 0, 0);
}
