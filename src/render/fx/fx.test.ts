import { Scene, type Mesh, PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import type { EntityKind, EntityState, KartSetup, RaceSetup, SimEvent } from '@/core/sim';
import { makeFrame } from '@/core/track';
import { Item, PILOT_IDS, type Quality } from '@/core/types';
import { buildTrack } from '@/sim/track/build';
import { createWorld, type World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';
import { BUDGETS } from './context';
import { createEffects } from './index';
import { buildBody, type BodyKind } from './models';
import { CYAN } from './palette';
import { seedFx } from './random';
import { RingBatch } from './rings';
import { SpriteBatch } from './sprites';
import { SPARK } from './styles';

const track = buildTrack(makeOvalDef('megacity', 'Test Oval', 'megacity'));
const camera = new PerspectiveCamera(70, 16 / 9, 0.1, 1000);

function makeWorld(karts = 4): World {
  const list: KartSetup[] = [];
  for (let i = 0; i < karts; i++) {
    list.push({
      id: i,
      seat: i,
      name: `K${i}`,
      pilot: PILOT_IDS[i % PILOT_IDS.length]!,
      human: i === 0,
      entrant: `e${i}`,
      upgrades: [],
    });
  }
  const setup: RaceSetup = {
    raceId: 1,
    trackId: 'megacity',
    laps: 3,
    speed: 'race',
    cpu: 'normal',
    seed: 3,
    karts: list,
  };
  return createWorld(setup, track);
}

function makeEntity(world: World, id: number, kind: EntityKind, s: number, d = 0): EntityState {
  const pos = world.track.toWorld(0, s, d, 0, { x: 0, y: 0, z: 0 });
  return {
    id,
    kind,
    owner: 0,
    at: { ribbon: 0, s, d, h: 0 },
    vs: kind === 'bolt' || kind === 'seeker' ? 50 : 0,
    vd: 0,
    age: 0.5,
    ttl: 6,
    bounces: 0,
    target: -1,
    phase: 0,
    radius: kind === 'comet' ? 9 : kind === 'pulse' ? 20 : 1,
    pos,
    prevPos: { ...pos },
  };
}

/** One of every SimEvent, aimed at kart 1 and whatever the oval track offers. */
function everyEvent(world: World): SimEvent[] {
  const pos = { ...world.karts[1]!.pos };
  const geyser = world.track.features.find((f) => f.type === 'geyser')!;
  const boosts = ['pad', 'drift', 'turbo', 'start', 'slip', 'trick', 'warp'] as const;
  return [
    { type: 'countdown', n: 3 },
    ...boosts.map((kind): SimEvent => ({ type: 'boost', kart: 1, kind, tier: 2 })),
    { type: 'driftStart', kart: 1, dir: 1 },
    { type: 'driftTier', kart: 1, tier: 3 },
    { type: 'driftEnd', kart: 1, tier: 3 },
    { type: 'jump', kart: 1 },
    { type: 'land', kart: 1, airTime: 0.8 },
    { type: 'wallHit', kart: 1, strength: 0.7 },
    { type: 'bump', kart: 1, other: 2, strength: 12 },
    { type: 'stall', kart: 1 },
    { type: 'boxTaken', kart: 1, box: 0 },
    { type: 'itemGot', kart: 1, item: Item.Seeker },
    { type: 'itemUsed', kart: 1, item: Item.Shield },
    { type: 'itemUsed', kart: 1, item: Item.Warp },
    { type: 'entitySpawn', id: 4097, kind: 'bolt', owner: 1 },
    { type: 'entityGone', id: 4097, kind: 'bolt', why: 'hit', pos },
    { type: 'entityGone', id: 4098, kind: 'mine', why: 'blocked', pos },
    { type: 'entityGone', id: 4099, kind: 'seeker', why: 'expired', pos },
    { type: 'hit', kart: 1, by: 'seeker', attacker: 0 },
    { type: 'shieldPop', kart: 1 },
    { type: 'targeted', kart: 1, by: 'comet' },
    { type: 'pulse', kart: 1, pos },
    { type: 'cometImpact', pos },
    { type: 'geyser', feature: geyser.id, kart: 1 },
    { type: 'fall', kart: 1 },
    { type: 'respawn', kart: 1 },
    { type: 'lap', kart: 0, lap: 2, lapTime: 30, best: true },
    { type: 'finalLap', kart: 0 },
    { type: 'finish', kart: 0, time: 90, rank: 1 },
    { type: 'finish', kart: 1, time: 91, rank: 2 },
    { type: 'rankChange', kart: 1, from: 3, to: 2 },
    { type: 'raceOver' },
  ];
}

describe('SpriteBatch', () => {
  it('keeps a fixed pool: particles expire, and a full pool reuses the oldest slot', () => {
    const batch = new SpriteBatch(16, 4);
    batch.setUp(0, 1, 0);
    for (let i = 0; i < 40; i++) batch.spawn(SPARK, i, 0, 0, 0, 0, 0, CYAN);
    batch.step(0.01);
    expect(batch.aliveCount).toBe(16);
    batch.step(5);
    expect(batch.aliveCount).toBe(0);
    batch.finish();
    expect(batch.mesh.visible).toBe(false);
  });

  it('appends immediate sprites after the particles and drops what does not fit', () => {
    const batch = new SpriteBatch(4, 2);
    batch.setUp(0, 1, 0);
    batch.spawn(SPARK, 0, 0, 0, 0, 0, 0, CYAN);
    batch.step(0.01);
    for (let i = 0; i < 10; i++) batch.sprite(0, 0, 0, 0, 1, CYAN, 1);
    batch.finish();
    expect(batch.drawnCount).toBeLessThanOrEqual(6);
    expect(batch.mesh.visible).toBe(true);
    // Immediate sprites last one frame.
    batch.step(0.01);
    expect(batch.drawnCount).toBe(1);
  });

  it('pulls particles along the emitter\u2019s down, not world -Y', () => {
    const fall = (ux: number, uy: number, uz: number): number[] => {
      const batch = new SpriteBatch(1, 0);
      batch.setUp(ux, uy, uz);
      batch.spawn({ ...SPARK, drag: 0, lifeVar: 0, life: 10 }, 0, 0, 0, 0, 0, 0, CYAN);
      for (let i = 0; i < 30; i++) batch.step(1 / 60);
      const data = (batch.mesh.geometry.getAttribute('iPos') as unknown as { data: { array: Float32Array } })
        .data.array;
      return [data[0]!, data[1]!, data[2]!];
    };
    const onFloor = fall(0, 1, 0);
    const onCeiling = fall(0, -1, 0);
    const onWall = fall(1, 0, 0);
    expect(onFloor[1]).toBeLessThan(-1);
    expect(onCeiling[1]).toBeGreaterThan(1);
    expect(onWall[0]).toBeLessThan(-1);
    expect(Math.abs(onWall[1]!)).toBeLessThan(1e-6);
  });
});

describe('RingBatch', () => {
  it('grows a timed ring, then retires it', () => {
    const rings = new RingBatch(4, 4);
    rings.spawn(0, 0, 0, 0, 0, 1, 1, 10, 0.5, 0.1, 1, CYAN);
    rings.step(0.1);
    const early = rings.peek(0)!.radius;
    rings.step(0.5);
    const late = rings.peek(0)!;
    expect(late.radius).toBeGreaterThan(early);
    expect(late.normal).toEqual([0, 0, 1]);
    rings.step(1);
    expect(rings.aliveCount).toBe(0);
  });
});

describe('item bodies', () => {
  // One instance of each, per quality tier: what keeps a busy moment inside its triangle budget.
  const LIMITS: Record<BodyKind, [low: number, high: number]> = {
    bolt: [300, 600],
    seeker: [650, 1150],
    mine: [580, 1250],
    comet: [450, 1000],
    rock: [60, 140],
  };

  it.each(Object.keys(LIMITS) as BodyKind[])('%s is a baked, shaded model inside its budget', (kind) => {
    for (const detail of [0, 1] as const) {
      const geo = buildBody(kind, detail);
      const pos = geo.getAttribute('position');
      const color = geo.getAttribute('color');
      const surf = geo.getAttribute('aSurf');
      expect(geo.getAttribute('normal').count).toBe(pos.count);
      expect(color.count).toBe(pos.count);
      expect(surf.count).toBe(pos.count);
      expect(pos.count / 3).toBeLessThanOrEqual(LIMITS[kind][detail]);
      // Every model has one glowing accent and a lit body with shading baked in.
      let glowing = 0;
      let darkest = Infinity;
      let brightest = 0;
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
        if (surf.getY(i) > 0.5) glowing++;
        else {
          const v = Math.max(color.getX(i), color.getY(i), color.getZ(i));
          darkest = Math.min(darkest, v);
          brightest = Math.max(brightest, v);
        }
      }
      // The chunk is the exception: a plain pale gem, coloured per instance by whatever threw it.
      if (kind === 'rock') expect(glowing).toBe(0);
      else expect(glowing).toBeGreaterThan(0);
      expect(glowing).toBeLessThan(pos.count * 0.75);
      expect(brightest).toBeGreaterThan(darkest * (kind === 'rock' ? 1.15 : 1.5));
      geo.dispose();
    }
    const low = buildBody(kind, 0);
    const high = buildBody(kind, 1);
    // The chunk is twenty flat faces on every tier; everything else sheds detail on low.
    if (kind === 'rock') expect(low.getAttribute('position').count).toBe(60);
    else expect(low.getAttribute('position').count).toBeLessThan(high.getAttribute('position').count);
    low.dispose();
    high.dispose();
  });
});

describe('createEffects', () => {
  it('adds a handful of batches to the scene and removes them all on dispose', () => {
    const scene = new Scene();
    const fx = createEffects(scene, 'high', false);
    expect(scene.children.length).toBeLessThanOrEqual(8);
    expect(fx.stats().drawCalls).toBe(0);
    fx.dispose();
    expect(scene.children.length).toBe(0);
  });

  it.each<Quality>(['low', 'medium', 'high'])(
    'handles every event at %s quality and stays inside its pools',
    (quality) => {
      seedFx(1);
      const world = makeWorld();
      const scene = new Scene();
      const fx = createEffects(scene, quality, false);
      for (let round = 0; round < 6; round++) {
        fx.handleEvents(everyEvent(world), world, 0);
        fx.update(world, 0, 0.5, 1 / 60, camera);
      }
      const stats = fx.stats();
      expect(stats.particles).toBeGreaterThan(20);
      expect(stats.particles).toBeLessThanOrEqual(BUDGETS[quality].particles);
      expect(stats.sprites).toBeLessThanOrEqual(BUDGETS[quality].particles + BUDGETS[quality].sprites);
      expect(stats.rings).toBeGreaterThan(3);
      // Everything runs out by itself.
      for (let i = 0; i < 240; i++) fx.update(world, 0, 0.5, 1 / 30, camera);
      expect(fx.stats().particles).toBe(0);
      expect(fx.stats().rings).toBe(0);
      fx.dispose();
    },
  );

  it('survives events that name karts, boxes and features that do not exist', () => {
    const world = makeWorld(2);
    const fx = createEffects(new Scene(), 'medium', false);
    const pos = { x: 1, y: 2, z: 3 };
    const bad: SimEvent[] = [
      { type: 'boost', kart: 9, kind: 'pad', tier: 0 },
      { type: 'bump', kart: 0, other: 7, strength: 1 },
      { type: 'boxTaken', kart: 9, box: 999 },
      { type: 'geyser', feature: 999, kart: -1 },
      { type: 'hit', kart: -1, by: 'hazard', attacker: -1 },
      { type: 'rankChange', kart: 12, from: 1, to: 2 },
      { type: 'targeted', kart: 99, by: 'seeker' },
      { type: 'entityGone', id: 5, kind: 'bolt', why: 'hit', pos },
      { type: 'entitySpawn', id: 5, kind: 'bolt', owner: 0 },
    ];
    expect(() => {
      fx.handleEvents(bad, world, 5);
      fx.update(world, 5, 0, 1 / 60, camera);
    }).not.toThrow();
  });

  it('creates entity visuals as the list changes and drops them when they go', () => {
    const world = makeWorld();
    const scene = new Scene();
    const fx = createEffects(scene, 'high', false);
    fx.update(world, 0, 0, 1 / 60, camera);
    expect(fx.stats().entities).toBe(0);

    const kinds: EntityKind[] = ['bolt', 'seeker', 'mine', 'comet', 'pulse'];
    kinds.forEach((kind, i) => world.entities.push(makeEntity(world, 100 + i, kind, 40 + i * 10)));
    fx.update(world, 0, 0, 1 / 60, camera);
    expect(fx.stats().entities).toBe(5);
    for (const kind of ['bolt', 'seeker', 'mine', 'comet']) {
      const mesh = scene.getObjectByName(`fx-${kind}`) as Mesh & { count: number };
      expect(mesh.visible).toBe(true);
      expect(mesh.count).toBe(1);
    }
    // sprites, rings and four bodies: everything on screen at once, overlay idle.
    expect(fx.stats().drawCalls).toBe(6);

    world.entities.splice(0, 2);
    fx.update(world, 0, 0, 1 / 60, camera);
    expect(fx.stats().entities).toBe(3);
    expect((scene.getObjectByName('fx-bolt') as Mesh).visible).toBe(false);

    world.entities.length = 0;
    fx.update(world, 0, 0, 1 / 60, camera);
    expect(fx.stats().entities).toBe(0);
    fx.dispose();
  });

  it('draws an entity between its previous and current position', () => {
    const world = makeWorld();
    const scene = new Scene();
    const fx = createEffects(scene, 'high', false);
    const mine = makeEntity(world, 7, 'mine', 60);
    mine.prevPos = { x: mine.pos.x, y: mine.pos.y, z: mine.pos.z + 10 };
    world.entities.push(mine);
    const zAt = (alpha: number): number => {
      fx.update(world, 0, alpha, 1 / 60, camera);
      const mesh = scene.getObjectByName('fx-mine') as Mesh & { instanceMatrix: { array: Float32Array } };
      return mesh.instanceMatrix.array[14]!;
    };
    const z0 = zAt(0);
    const z1 = zAt(1);
    const zHalf = zAt(0.5);
    expect(z0 - z1).toBeCloseTo(10, 3);
    expect(zHalf).toBeCloseTo((z0 + z1) / 2, 3);
    fx.dispose();
  });

  it('lays rings on the local surface when the road is upside-down', () => {
    const world = makeWorld();
    const fx = createEffects(new Scene(), 'high', false);
    const k = world.karts[1]!;
    // A kart on a ceiling: its up is world -Y.
    k.up = { x: 0, y: -1, z: 0 };
    k.prevUp = { ...k.up };
    fx.handleEvents([{ type: 'land', kart: 1, airTime: 1 }], world, 0);
    fx.update(world, 0, 1, 1 / 60, camera);
    expect(fx.stats().rings).toBe(1);
    expect(fx.peekRing(0)!.normal).toEqual([0, -1, 0]);
    fx.dispose();
  });

  it('stands entity markers on the track frame, not on world up', () => {
    const world = makeWorld();
    const fx = createEffects(new Scene(), 'high', false);
    // The oval's banked north turn: the surface normal there is tilted.
    const s = track.length * 0.3;
    const n = track.frameAt(0, s, makeFrame()).n;
    expect(Math.abs(n.y)).toBeLessThan(0.9999);
    world.entities.push(makeEntity(world, 9, 'pulse', s));
    fx.update(world, 0, 1, 1 / 60, camera);
    const drawn = fx.peekRing(0)!.normal;
    expect(drawn[0]).toBeCloseTo(n.x, 5);
    expect(drawn[1]).toBeCloseTo(n.y, 5);
    expect(drawn[2]).toBeCloseTo(n.z, 5);
    fx.dispose();
  });

  it('flashes the screen on a comet impact, but never under reduced motion', () => {
    const world = makeWorld();
    const impact: SimEvent[] = [{ type: 'cometImpact', pos: { ...world.karts[0]!.pos } }];
    const normal = createEffects(new Scene(), 'high', false);
    normal.handleEvents(impact, world, 0);
    normal.update(world, 0, 0, 1 / 60, camera);
    expect(normal.stats().flash).toBeGreaterThan(0.3);
    expect(normal.stats().overlay).toBe(true);

    const calm = createEffects(new Scene(), 'high', true);
    calm.handleEvents(impact, world, 0);
    calm.update(world, 0, 0, 1 / 60, camera);
    expect(calm.stats().flash).toBe(0);
    expect(calm.stats().overlay).toBe(false);
    // The blast itself is still drawn.
    expect(calm.stats().particles).toBeGreaterThan(10);
  });

  it('shows speed lines only while the local kart boosts', () => {
    const world = makeWorld();
    const fx = createEffects(new Scene(), 'high', false);
    world.karts[1]!.boostT = 1;
    for (let i = 0; i < 10; i++) fx.update(world, 0, 0, 1 / 60, camera);
    expect(fx.stats().overlay).toBe(false);
    world.karts[0]!.boostT = 1;
    for (let i = 0; i < 10; i++) fx.update(world, 0, 0, 1 / 60, camera);
    expect(fx.stats().overlay).toBe(true);
    world.karts[0]!.boostT = 0;
    world.karts[1]!.boostT = 0;
    for (let i = 0; i < 240; i++) fx.update(world, 0, 0, 1 / 60, camera);
    expect(fx.stats().overlay).toBe(false);
    expect(fx.stats().particles).toBe(0);
  });

  it('draws no speed lines at ordinary racing speed, some flat out, and none with reduced motion', () => {
    const lines = (speed: number, reduced = false): boolean => {
      const world = makeWorld();
      const fx = createEffects(new Scene(), 'medium', reduced);
      world.karts[0]!.speed = speed;
      for (let i = 0; i < 120; i++) fx.update(world, 0, 0, 1 / 60, camera);
      const on = fx.stats().overlay;
      fx.dispose();
      return on;
    };
    // the Race class tops out at 29 m/s: nothing below about 90% of that
    expect(lines(0)).toBe(false);
    expect(lines(20)).toBe(false);
    expect(lines(25.5)).toBe(false);
    expect(lines(29)).toBe(true);
    expect(lines(29, true)).toBe(false);
  });

  it('shows the three drift charges at both rear corners for every kart, and a halo under them on Low', () => {
    const stars = (quality: 'low' | 'medium', kart: number, tier: 0 | 1 | 2 | 3): number => {
      seedFx(9);
      const world = makeWorld();
      const fx = createEffects(new Scene(), quality, true);
      const k = world.karts[kart]!;
      k.driftDir = 1;
      k.driftTier = tier;
      k.speed = 20;
      k.grounded = true;
      fx.update(world, 0, 1, 1 / 600, camera);
      const s = fx.stats();
      fx.dispose();
      return s.sprites - s.particles;
    };
    expect(stars('medium', 0, 0)).toBe(0);
    for (const tier of [1, 2, 3] as const) {
      expect(stars('medium', 0, tier)).toBe(2);
      expect(stars('medium', 2, tier)).toBe(2);
      // Low: the rivals show theirs too, and each sparkle sits on one halo sprite
      expect(stars('low', 2, tier)).toBeGreaterThanOrEqual(4);
    }
  });

  it('shows a rank arrow over the local kart only', () => {
    const shown = (kart: number): number => {
      const world = makeWorld();
      const fx = createEffects(new Scene(), 'high', false);
      fx.handleEvents([{ type: 'rankChange', kart, from: 3, to: 2 }], world, 0);
      fx.update(world, 0, 1, 1 / 60, camera);
      const n = fx.stats().sprites;
      fx.dispose();
      return n;
    };
    expect(shown(0)).toBe(1);
    expect(shown(1)).toBe(0);
  });

  it('leaves the shield bubble to the kart model, and bursts it into shards', () => {
    seedFx(5);
    const world = makeWorld();
    const fx = createEffects(new Scene(), 'high', false);
    fx.update(world, 0, 1, 1 / 60, camera);
    const bare = fx.stats();
    world.karts[1]!.shieldT = 5;
    for (let i = 0; i < 30; i++) fx.update(world, 0, 1, 1 / 60, camera);
    const held = fx.stats();
    // The bubble is part of the kart model: a held shield draws nothing here, so it is never doubled.
    expect(held.sprites - bare.sprites).toBe(0);
    expect(held.rings - bare.rings).toBe(0);
    expect(held.triangles - bare.triangles).toBe(0);

    world.karts[1]!.shieldT = 0;
    fx.handleEvents([{ type: 'shieldPop', kart: 1 }], world, 0);
    for (let i = 0; i < 12; i++) fx.update(world, 0, 1, 1 / 60, camera);
    const popped = fx.stats();
    expect(popped.triangles).toBeGreaterThanOrEqual(5 * 20);
    expect(popped.rings).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < 240; i++) fx.update(world, 0, 1, 1 / 60, camera);
    expect(fx.stats().triangles).toBe(0);
    fx.dispose();
  });

  it('pops a prize up over the player only, and keeps the rank arrow up long enough to read', () => {
    const shown = (event: SimEvent, seconds: number): number => {
      seedFx(6);
      const world = makeWorld();
      const fx = createEffects(new Scene(), 'high', true);
      fx.handleEvents([event], world, 0);
      for (let i = 0; i < Math.round(seconds * 60); i++) fx.update(world, 0, 1, 1 / 60, camera);
      const n = fx.stats().sprites - fx.stats().particles;
      fx.dispose();
      return n;
    };
    expect(shown({ type: 'itemGot', kart: 0, item: Item.Seeker }, 0.2)).toBeGreaterThanOrEqual(2);
    // Rivals show none: the item turning over their pilot already says what they hold.
    expect(shown({ type: 'itemGot', kart: 1, item: Item.Seeker }, 0.2)).toBe(0);
    expect(shown({ type: 'itemGot', kart: 0, item: Item.Seeker }, 0.8)).toBe(0);
    expect(shown({ type: 'rankChange', kart: 0, from: 3, to: 2 }, 0.7)).toBe(1);
    expect(shown({ type: 'rankChange', kart: 0, from: 3, to: 2 }, 1.0)).toBe(0);
  });

  it('throws rocks out of a comet impact and stays inside the busy-moment budgets', () => {
    for (const [quality, calls, triangles] of [
      ['high', 14, 12000],
      ['low', 8, 5000],
    ] as const) {
      seedFx(4);
      const world = makeWorld(8);
      const fx = createEffects(new Scene(), quality, false);
      const kinds: EntityKind[] = ['mine', 'mine', 'bolt', 'bolt', 'seeker', 'seeker', 'comet'];
      kinds.forEach((kind, i) => world.entities.push(makeEntity(world, 20 + i, kind, 60 + i * 6)));
      for (const k of world.karts) {
        k.boostT = 1;
        k.driftDir = 1;
        k.driftTier = 3;
        k.grounded = true;
        k.speed = 30;
      }
      const pos = { ...world.karts[1]!.pos };
      for (let i = 0; i < 20; i++) {
        fx.handleEvents(i === 10 ? [{ type: 'cometImpact', pos }, ...everyEvent(world)] : [], world, 0);
        fx.update(world, 0, 1, 1 / 60, camera);
      }
      const stats = fx.stats();
      expect(stats.entities).toBe(7);
      // Seven bodies alone cannot reach this: the rocks are flying.
      expect(stats.drawCalls).toBeGreaterThanOrEqual(7);
      expect(stats.drawCalls).toBeLessThanOrEqual(calls);
      expect(stats.triangles).toBeLessThanOrEqual(triangles);
      fx.dispose();
    }
  });

  it('draws fewer particles on low quality than on high', () => {
    const count = (quality: Quality): number => {
      seedFx(2);
      const world = makeWorld();
      const fx = createEffects(new Scene(), quality, false);
      fx.handleEvents([{ type: 'finish', kart: 0, time: 80, rank: 1 }], world, 0);
      fx.update(world, 0, 0, 1 / 60, camera);
      return fx.stats().particles;
    };
    expect(count('low')).toBeLessThan(count('high') * 0.6);
  });

  it('clears the air when a new race starts', () => {
    const fx = createEffects(new Scene(), 'high', false);
    const first = makeWorld();
    fx.handleEvents([{ type: 'finish', kart: 0, time: 80, rank: 1 }], first, 0);
    fx.update(first, 0, 0, 1 / 60, camera);
    expect(fx.stats().particles).toBeGreaterThan(0);
    const second = makeWorld();
    fx.update(second, 0, 0, 1 / 60, camera);
    expect(fx.stats().particles).toBe(0);
  });
});
