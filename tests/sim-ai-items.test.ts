import { describe, expect, it } from 'vitest';
import { copy, scale } from '@/core/math';
import type { EntityKind, EntityState, KartSetup, KartState, RaceSetup } from '@/core/sim';
import { makeFrame } from '@/core/track';
import { Item, PILOT_IDS, type CpuLevel, type ItemId } from '@/core/types';
import { shouldUseItem, underThreat, type ItemView } from '@/sim/ai/use-items';
import { buildTrack } from '@/sim/track/build';
import { COUNTDOWN, TICK_RATE } from '@/sim/tuning';
import { ITEM_AI } from '@/sim/tuning-ai';
import { createWorld, type World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';

const def = makeOvalDef('megacity', 'Long', 'megacity', { straight: 300, radius: 45, bank: 0, rise: 0 });
const track = buildTrack({ ...def, features: [{ type: 'itemRow', at: 0.5 }] });
const frame = makeFrame();

function makeWorld(karts = 4, cpu: CpuLevel = 'hard'): World {
  const list: KartSetup[] = [];
  for (let i = 0; i < karts; i++)
    list.push({
      id: i,
      seat: i,
      name: `K${i}`,
      pilot: PILOT_IDS[i]!,
      human: false,
      entrant: `cpu:${i}`,
      upgrades: [],
    });
  const setup: RaceSetup = {
    raceId: 1,
    trackId: 'megacity',
    laps: 3,
    speed: 'race',
    cpu,
    seed: 11,
    karts: list,
  };
  const world = createWorld(setup, track);
  world.phase = 'racing';
  world.tick = (COUNTDOWN + 40) * TICK_RATE;
  world.time = 40;
  // Park everyone far apart so only the karts a test places matter.
  world.karts.forEach((k, i) => place(world, k, 400 + i * 40, 0, 20));
  return world;
}

/** Puts a kart on the main road at (s, d), moving along the track at `speed`. */
function place(world: World, k: KartState, s: number, d: number, speed: number): void {
  const f = world.track.frameAt(0, s, frame);
  world.track.toWorld(0, s, d, 0, k.pos);
  copy(k.prevPos, k.pos);
  copy(k.fwd, f.t);
  copy(k.up, f.n);
  scale(k.vel, f.t, speed);
  k.at.ribbon = 0;
  k.at.s = s;
  k.at.d = d;
  k.at.h = 0;
  k.speed = speed;
  k.grounded = true;
  k.progress = s - world.track.startS;
}

function rank(world: World, order: number[]): void {
  order.forEach((id, i) => (world.karts[id]!.rank = i + 1));
}

function entity(
  world: World,
  kind: EntityKind,
  owner: number,
  s: number,
  d: number,
  target = -1,
): EntityState {
  const pos = world.track.toWorld(0, s, d, 0, { x: 0, y: 0, z: 0 });
  const e: EntityState = {
    id: owner * 4096 + world.entities.length + 1,
    kind,
    owner,
    at: { ribbon: 0, s, d, h: 0 },
    vs: kind === 'mine' ? 0 : 50,
    vd: 0,
    age: 0,
    ttl: 10,
    bounces: 0,
    target,
    phase: 0,
    radius: 1.2,
    pos,
    prevPos: { ...pos },
  };
  world.entities.push(e);
  return e;
}

function view(over: Partial<ItemView> = {}): ItemView {
  return { skill: 1, straightAhead: true, openAhead: true, heldFor: 1, turbo: 0, ...over };
}

function give(k: KartState, item: ItemId, count = 1): void {
  k.item = item;
  k.itemCount = count;
  k.rouletteT = 0;
}

describe('item decisions', () => {
  it('never uses anything while the roulette spins, during the countdown or while spun out', () => {
    const world = makeWorld();
    const k = world.karts[0]!;
    place(world, k, 100, 0, 27);
    give(k, Item.Turbo);
    expect(shouldUseItem(world, k, view())).toBe(true);
    k.rouletteT = 0.5;
    expect(shouldUseItem(world, k, view())).toBe(false);
    k.rouletteT = 0;
    k.spinT = 0.4;
    expect(shouldUseItem(world, k, view())).toBe(false);
    k.spinT = 0;
    world.phase = 'countdown';
    expect(shouldUseItem(world, k, view())).toBe(false);
  });

  it('spends a turbo on a straight, not in a corner and not on top of another boost', () => {
    const world = makeWorld();
    const k = world.karts[0]!;
    place(world, k, 100, 0, 27);
    for (const item of [Item.Turbo, Item.TripleTurbo]) {
      give(k, item, item === Item.TripleTurbo ? 3 : 1);
      expect(shouldUseItem(world, k, view({ straightAhead: true }))).toBe(true);
      expect(shouldUseItem(world, k, view({ straightAhead: false }))).toBe(false);
      k.boostT = 1;
      expect(shouldUseItem(world, k, view({ straightAhead: true }))).toBe(false);
      k.boostT = 0;
      k.grounded = false;
      expect(shouldUseItem(world, k, view({ straightAhead: true }))).toBe(false);
      k.grounded = true;
    }
    // Rough ground is the other good place: a boost ignores the slowdown.
    k.offroad = true;
    expect(shouldUseItem(world, k, view({ straightAhead: false }))).toBe(true);
  });

  it('fires a bolt only at a kart ahead, in range and in line', () => {
    const world = makeWorld();
    const [k, o] = [world.karts[0]!, world.karts[1]!];
    place(world, k, 100, 1, 27);
    give(k, Item.Bolt);
    expect(shouldUseItem(world, k, view())).toBe(false);
    place(world, o, 100 + ITEM_AI.fireRange - 5, 1.5, 25);
    expect(shouldUseItem(world, k, view())).toBe(true);
    place(world, o, 100 + ITEM_AI.fireRange + 15, 1.5, 25);
    expect(shouldUseItem(world, k, view())).toBe(false);
    place(world, o, 115, 1 + ITEM_AI.fireAlign + 1.5, 25);
    expect(shouldUseItem(world, k, view())).toBe(false);
    // A careless driver fires at the same target anyway.
    expect(shouldUseItem(world, k, view({ skill: 0.2 }))).toBe(true);
    place(world, o, 90, 1, 25);
    expect(shouldUseItem(world, k, view())).toBe(false);
    // Not at a kart that cannot be hit.
    place(world, o, 115, 1, 25);
    o.invulnT = 1;
    expect(shouldUseItem(world, k, view())).toBe(false);
  });

  it('sends a seeker when there is a kart one place ahead within reach, and not when leading', () => {
    const world = makeWorld();
    const [k, o] = [world.karts[0]!, world.karts[1]!];
    place(world, k, 100, 0, 27);
    place(world, o, 150, 0, 27);
    give(k, Item.Seeker);
    rank(world, [1, 0, 2, 3]);
    expect(shouldUseItem(world, k, view())).toBe(true);
    place(world, o, 100 + ITEM_AI.seekerRange + 60, 0, 27);
    expect(shouldUseItem(world, k, view())).toBe(false);
    rank(world, [0, 1, 2, 3]);
    place(world, o, 50, 0, 27);
    expect(shouldUseItem(world, k, view())).toBe(false);
  });

  it('drops a mine when a follower is close, or in the path of a seeker', () => {
    const world = makeWorld();
    const [k, o] = [world.karts[0]!, world.karts[1]!];
    place(world, k, 100, 0, 27);
    give(k, Item.Mine);
    expect(shouldUseItem(world, k, view())).toBe(false);
    place(world, o, 100 - ITEM_AI.mineRange + 1, 0.5, 28);
    expect(shouldUseItem(world, k, view())).toBe(true);
    place(world, o, 100 - ITEM_AI.mineRange - 10, 0.5, 28);
    expect(shouldUseItem(world, k, view())).toBe(false);
    place(world, o, 106, 0, 28);
    expect(shouldUseItem(world, k, view())).toBe(false);
    entity(world, 'seeker', 2, 85, 0, k.id);
    expect(shouldUseItem(world, k, view())).toBe(true);
  });

  it('raises a shield when targeted or leading, and does not waste one otherwise', () => {
    const world = makeWorld();
    const k = world.karts[0]!;
    place(world, k, 100, 0, 27);
    give(k, Item.Shield);
    rank(world, [1, 2, 0, 3]);
    expect(underThreat(world, k)).toBe(false);
    expect(shouldUseItem(world, k, view())).toBe(false);
    const seeker = entity(world, 'seeker', 2, 40, 0, k.id);
    expect(underThreat(world, k)).toBe(true);
    expect(shouldUseItem(world, k, view())).toBe(true);
    seeker.target = 3;
    expect(shouldUseItem(world, k, view())).toBe(false);
    world.entities.length = 0;
    entity(world, 'comet', 2, 100, 0, k.id);
    expect(shouldUseItem(world, k, view())).toBe(true);
    world.entities.length = 0;
    entity(world, 'bolt', 2, 100 - ITEM_AI.threatRange + 5, 0.5);
    expect(shouldUseItem(world, k, view())).toBe(true);
    world.entities.length = 0;
    rank(world, [0, 1, 2, 3]);
    expect(shouldUseItem(world, k, view({ heldFor: 2 }))).toBe(true);
    k.shieldT = 5;
    expect(shouldUseItem(world, k, view({ heldFor: 2 }))).toBe(false);
  });

  it('fires a pulse with karts inside the ring', () => {
    const world = makeWorld();
    const [k, a, b] = [world.karts[0]!, world.karts[1]!, world.karts[2]!];
    place(world, k, 100, 0, 27);
    give(k, Item.Pulse);
    expect(shouldUseItem(world, k, view())).toBe(false);
    place(world, a, 108, 2, 27);
    expect(shouldUseItem(world, k, view())).toBe(false);
    expect(shouldUseItem(world, k, view({ skill: 0.4 }))).toBe(true);
    place(world, b, 94, -2, 27);
    expect(shouldUseItem(world, k, view())).toBe(true);
  });

  it('calls a comet only on someone else, after the first 30 s, one at a time', () => {
    const world = makeWorld();
    const k = world.karts[0]!;
    place(world, k, 100, 0, 27);
    give(k, Item.Comet);
    rank(world, [1, 0, 2, 3]);
    expect(shouldUseItem(world, k, view())).toBe(true);
    world.time = ITEM_AI.cometEarliest - 5;
    expect(shouldUseItem(world, k, view())).toBe(false);
    world.time = 40;
    entity(world, 'comet', 3, 300, 0, 1);
    expect(shouldUseItem(world, k, view())).toBe(false);
    world.entities.length = 0;
    rank(world, [0, 1, 2, 3]);
    expect(shouldUseItem(world, k, view({ heldFor: 100 }))).toBe(false);
  });

  it('warps to catch up, or to escape a threat when leading', () => {
    const world = makeWorld();
    const k = world.karts[0]!;
    place(world, k, 100, 0, 27);
    give(k, Item.Warp);
    rank(world, [1, 2, 3, 0]);
    expect(shouldUseItem(world, k, view())).toBe(true);
    rank(world, [0, 1, 2, 3]);
    expect(shouldUseItem(world, k, view())).toBe(false);
    entity(world, 'seeker', 2, 60, 0, k.id);
    expect(shouldUseItem(world, k, view())).toBe(true);
  });

  it('gives up waiting and frees the slot after a while', () => {
    const world = makeWorld();
    const k = world.karts[0]!;
    place(world, k, 100, 0, 27);
    rank(world, [1, 0, 2, 3]);
    for (const item of [Item.Bolt, Item.Mine, Item.Shield]) {
      give(k, item);
      expect(shouldUseItem(world, k, view({ heldFor: 1 }))).toBe(false);
      expect(shouldUseItem(world, k, view({ heldFor: ITEM_AI.patience + 1 }))).toBe(true);
    }
  });
});

describe('item button', () => {
  function pressTimes(cpu: CpuLevel): number[] {
    const world = makeWorld(1, cpu);
    const k = world.karts[0]!;
    place(world, k, 60, 0, 27);
    give(k, Item.Turbo);
    const start = world.time;
    const presses: number[] = [];
    let was = false;
    for (let i = 0; i < 4 * TICK_RATE; i++) {
      world.step();
      // The first tap uses the item up, so hand it back to watch the following taps.
      if (k.item === Item.None && k.itemCount === 0) give(k, Item.Turbo);
      if (k.at.s > 200) place(world, k, 60, k.at.d, k.speed);
      if (k.input.item && !was) presses.push(world.time - start);
      was = k.input.item;
    }
    return presses;
  }

  it('is pressed as separate taps after a reaction delay that grows on easier levels', () => {
    const hard = pressTimes('hard');
    const easy = pressTimes('easy');
    expect(hard.length).toBeGreaterThan(1);
    expect(easy.length).toBeGreaterThan(0);
    expect(hard[0]!).toBeGreaterThan(0.08);
    expect(hard[0]!).toBeLessThan(0.3);
    expect(easy[0]!).toBeGreaterThan(hard[0]!);
    // Taps are at least a few tenths apart: the sim acts on the press edge.
    for (let i = 1; i < hard.length; i++) expect(hard[i]! - hard[i - 1]!).toBeGreaterThan(0.3);
  });
});
