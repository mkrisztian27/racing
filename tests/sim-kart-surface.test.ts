import { describe, expect, it } from 'vitest';
import { dot, length } from '@/core/math';
import type { SimEvent } from '@/core/sim';
import { EDGE_OPEN, makeFrame, SURF_LOWGRAV } from '@/core/track';
import { launchKart } from '@/sim/actions';
import { buildTrack } from '@/sim/track/build';
import { KART, RACE, TOP_SPEED } from '@/sim/tuning';
import { makeOvalDef } from '@/tracks/placeholder';
import {
  bare,
  botInput,
  circuitDef,
  input,
  makeWorld,
  placeKart,
  placeholderDefs,
  plazaDef,
  run,
  seconds,
  skipCountdown,
} from './helpers/bot';

const top = TOP_SPEED.race;
const plaza = buildTrack(plazaDef());
const oval = buildTrack(placeholderDefs()[0]!);
const f = makeFrame();

function ofType<T extends SimEvent['type']>(events: SimEvent[], type: T): Extract<SimEvent, { type: T }>[] {
  return events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
}

/** First and last distance of the open left edge on the placeholder oval (its east straight). */
function openEdge(): { from: number; to: number } {
  const main = oval.main;
  let from = -1;
  let to = -1;
  for (let i = 0; i < main.n; i++) {
    if (main.edgeL[i] === EDGE_OPEN) {
      if (from < 0) from = i * main.step;
      to = i * main.step;
    }
  }
  return { from, to };
}

describe('walls', () => {
  // kept speed = (1 − 0.5·sin a) × the bounce: 95 / 48 / 15 % at 5 / 45 / 90 degrees
  for (const [deg, kept] of [
    [5, 0.95],
    [45, 0.48],
    [90, 0.15],
  ] as const) {
    it(`scrubs speed by how squarely the kart hits: ${deg}° keeps about ${kept * 100}%`, () => {
      const world = skipCountdown(makeWorld(plaza));
      const limit = 40 - KART.radius;
      const angle = (deg * Math.PI) / 180;
      // start close enough to the right-hand wall to hit it within a few ticks
      const k = placeKart(world, 0, {
        s: 110,
        d: limit - Math.max(0.3, Math.sin(angle) * 2),
        angle,
        speed: top,
      });
      world.setInput(0, input());
      const events: SimEvent[] = [];
      let guard = 0;
      let before = top;
      while (ofType(events, 'wallHit').length === 0 && guard++ < 60) {
        before = length(k.vel);
        events.push(...run(world, 1));
      }
      const hit = ofType(events, 'wallHit')[0]!;
      expect(hit).toBeDefined();
      expect(length(k.vel) / before).toBeGreaterThan(kept - 0.04);
      expect(length(k.vel) / before).toBeLessThan(kept + 0.04);
      expect(hit.strength).toBeGreaterThan(0);
      expect(hit.strength).toBeLessThanOrEqual(1);
      // inside the wall, moving away from it or along it
      expect(k.at.d).toBeLessThanOrEqual(limit + 1e-3);
      expect(dot(k.vel, plaza.frameAt(0, k.at.s, f).r)).toBeLessThanOrEqual(1e-6);
    });
  }

  it('hits harder the squarer the impact, and never stops a kart dead: it turns along the wall and drives on', () => {
    const strengths: number[] = [];
    for (const deg of [5, 45, 90]) {
      const world = skipCountdown(makeWorld(plaza));
      const k = placeKart(world, 0, { s: 110, d: 37, angle: (deg * Math.PI) / 180, speed: top });
      world.setInput(0, input({ throttle: 1 }));
      const events = run(world, seconds(3));
      strengths.push(ofType(events, 'wallHit')[0]!.strength);
      expect(ofType(events, 'fall')).toHaveLength(0);
      expect(k.speed).toBeGreaterThan(top * 0.7);
      expect(dot(k.fwd, plaza.frameAt(0, k.at.s, f).t)).toBeGreaterThan(0.9);
      expect(ofType(events, 'wallHit').length).toBeLessThan(6);
    }
    expect(strengths[0]!).toBeLessThan(strengths[1]!);
    expect(strengths[1]!).toBeLessThan(strengths[2]!);
  });
});

describe('off-road', () => {
  const def = bare(
    makeOvalDef('megacity', 'Shoulders', 'megacity', {
      straight: 400,
      radius: 60,
      halfWidth: 8,
      bank: 0,
      rise: 0,
    }),
  );
  for (const p of def.main.points) {
    p.sl = 6;
    p.sr = 6;
  }
  const track = buildTrack({
    ...def,
    main: {
      points: def.main.points,
      surfaces: [{ from: { tag: 'turn1out', m: 40 }, to: { tag: 'turn1out', m: 240 }, kind: 'rough' }],
    },
  });

  it('caps speed at 55% on the shoulder, halves the penalty with All-Terrain, and ignores it while boosting', () => {
    const world = skipCountdown(makeWorld(track, { karts: 3, upgrades: [[], ['allTerrain'], []] }));
    // the middle third of the long straight is dead straight, so a kart with the wheel centred keeps its lane
    placeKart(world, 0, { s: 140, d: 11, speed: top });
    placeKart(world, 1, { s: 160, d: 11, speed: top });
    const onRoad = placeKart(world, 2, { s: 140, d: 0, speed: top });
    for (const k of world.karts) world.setInput(k.id, input({ throttle: 1 }));
    run(world, seconds(4));
    const [plain, terrain] = world.karts;
    expect(plain!.offroad).toBe(true);
    expect(plain!.speed).toBeCloseTo(top * KART.offroadSpeed, 0);
    expect(terrain!.speed).toBeCloseTo(top * (1 - (1 - KART.offroadSpeed) / 2), 0);
    expect(onRoad.offroad).toBe(false);
    expect(onRoad.speed).toBeGreaterThan(top * 0.99);

    // a boost carries the kart across the rough at full boost speed
    plain!.boostT = 1.5;
    plain!.boostMul = 1.25;
    run(world, seconds(1));
    expect(plain!.offroad).toBe(true);
    expect(plain!.speed).toBeGreaterThan(top * 1.2);
  });

  it('bleeds speed off when arriving on the rough instead of cutting it', () => {
    const world = skipCountdown(makeWorld(track));
    const k = placeKart(world, 0, { s: 140, d: 11, speed: top });
    world.setInput(0, input({ throttle: 1 }));
    run(world, seconds(0.25));
    expect(k.speed).toBeLessThan(top * 0.95);
    expect(k.speed).toBeGreaterThan(top * 0.7);
  });

  it('treats a rough span as off-road across the whole road', () => {
    const world = skipCountdown(makeWorld(track));
    const from = track.main.surface.findIndex((s) => (s & 8) !== 0) * track.main.step;
    const k = placeKart(world, 0, { s: from + 10, d: 0, speed: top });
    world.setInput(0, input({ throttle: 1 }));
    run(world, seconds(3));
    expect(k.offroad).toBe(true);
    expect(k.speed).toBeCloseTo(top * KART.offroadSpeed, 0);
  });
});

describe('open edges and the rescue', () => {
  it('lets a kart fall off the open edge, then carries it back to the road facing forward', () => {
    const edge = openEdge();
    expect(edge.to - edge.from).toBeGreaterThan(15);
    const world = makeWorld(oval);
    // drive there properly first, so the last safe place is a real one
    const inp = input();
    const k = world.karts[0]!;
    let guard = 0;
    while (k.at.s < edge.from + 4 && guard++ < seconds(40)) {
      world.setInput(0, botInput(world, 0, inp));
      world.step();
    }
    world.drainEvents();
    expect(k.at.s).toBeGreaterThanOrEqual(edge.from + 4);
    const safeBefore = { ...k.lastSafe };

    world.setInput(0, input({ throttle: 1, steer: -1 }));
    const events: SimEvent[] = [];
    let fellAt = -1;
    let fellS = 0;
    let maxDepth = 0;
    guard = 0;
    while (ofType(events, 'respawn').length === 0 && guard++ < seconds(8)) {
      events.push(...run(world, 1));
      if (fellAt < 0) {
        maxDepth = Math.min(maxDepth, k.at.h);
        fellS = k.at.s;
        if (ofType(events, 'fall').length > 0) fellAt = world.time;
      }
      expect(Number.isFinite(k.pos.x + k.pos.y + k.pos.z)).toBe(true);
    }
    expect(ofType(events, 'fall')).toHaveLength(1);
    expect(ofType(events, 'respawn')).toHaveLength(1);
    expect(ofType(events, 'wallHit')).toHaveLength(0);
    expect(maxDepth).toBeLessThan(-KART.fallDepth + 1);
    expect(world.time - fellAt).toBeCloseTo(KART.respawnTime, 1);

    const here = oval.frameAt(k.at.ribbon, k.at.s, f);
    expect(k.grounded).toBe(true);
    expect(k.respawnT).toBe(0);
    // set down well clear of the brink it fell from
    expect(Math.abs(k.at.d)).toBeLessThanOrEqual(here.halfWidth - RACE.safeInset + 1e-6);
    expect(Math.abs(k.at.h)).toBeLessThan(0.01);
    expect(dot(k.fwd, here.t)).toBeGreaterThan(0.999);
    expect(length(k.vel)).toBe(0);
    expect(k.invulnT).toBeCloseTo(KART.respawnInvuln, 1);
    // put back where it last drove safely, not further up the road
    expect(k.at.s).toBeLessThan(fellS);
    expect(k.at.s).toBeGreaterThan(safeBefore.s - 1);

    // and it drives on
    world.setInput(0, input({ throttle: 1 }));
    run(world, seconds(2));
    expect(k.speed).toBeGreaterThan(15);
  });

  it('holds a kart at a wall everywhere else on the same track', () => {
    const edge = openEdge();
    const world = skipCountdown(makeWorld(oval));
    const k = placeKart(world, 0, { s: edge.to + 40, d: -4, angle: -0.6, speed: top });
    world.setInput(0, input({ throttle: 1, steer: -1 }));
    const events = run(world, seconds(2));
    expect(ofType(events, 'fall')).toHaveLength(0);
    expect(ofType(events, 'wallHit').length).toBeGreaterThan(0);
    expect(k.grounded).toBe(true);
  });
});

describe('gravity and jumps', () => {
  it('flies longer in the low-gravity span than in normal gravity', () => {
    const main = oval.main;
    const low = main.surface.findIndex((s) => (s & SURF_LOWGRAV) !== 0) * main.step + 8;
    expect(low).toBeGreaterThan(8);
    const airTime = (s: number): number => {
      const world = skipCountdown(makeWorld(oval));
      const k = placeKart(world, 0, { s, d: 0, speed: 0 });
      world.setInput(0, input());
      run(world, 1);
      launchKart(world, k, 12);
      const events = run(world, seconds(6));
      expect(ofType(events, 'jump')).toHaveLength(1);
      expect(ofType(events, 'land')).toHaveLength(1);
      expect(k.grounded).toBe(true);
      return ofType(events, 'land')[0]!.airTime;
    };
    const normal = airTime(low - 60);
    const floaty = airTime(low);
    // 12 m/s up: 22 m/s² rising, 33 m/s² falling → about 1 s; at 40% gravity about 2.5 times that
    expect(normal).toBeGreaterThan(0.8);
    expect(normal).toBeLessThan(1.2);
    expect(floaty).toBeGreaterThan(normal * 2);
    expect(floaty).toBeLessThan(normal * 3);
  });

  it('takes off from a ramp only where the track says launch, and lands with a trick boost if Drift was tapped', () => {
    const glued = skipCountdown(makeWorld(circuitDef({ ramp: true })));
    const launch = buildTrack(circuitDef({ ramp: true, launch: true }));
    const rampS = launch.main.surface.findIndex((s) => (s & 2) !== 0) * launch.main.step;

    const a = placeKart(glued, 0, { s: rampS - 20, speed: top });
    glued.setInput(0, input({ throttle: 1 }));
    const gluedEvents = run(glued, seconds(4));
    expect(ofType(gluedEvents, 'jump')).toHaveLength(0);
    expect(a.grounded).toBe(true);
    expect(a.speed).toBeGreaterThan(top * 0.97);

    const fly = (tapDrift: boolean): SimEvent[] => {
      const world = skipCountdown(makeWorld(launch));
      const k = placeKart(world, 0, { s: rampS - 20, speed: top });
      const events: SimEvent[] = [];
      let drift = false;
      for (let i = 0; i < seconds(4); i++) {
        world.setInput(0, input({ throttle: 1, drift }));
        const tick = run(world, 1);
        drift = tapDrift && ofType(tick, 'jump').length > 0;
        events.push(...tick);
      }
      expect(k.grounded).toBe(true);
      expect(k.at.s).toBeGreaterThan(rampS + 60);
      return events;
    };
    const plain = fly(false);
    expect(ofType(plain, 'jump')).toHaveLength(1);
    expect(ofType(plain, 'land')).toHaveLength(1);
    expect(ofType(plain, 'land')[0]!.airTime).toBeGreaterThan(0.25);
    expect(ofType(plain, 'fall')).toHaveLength(0);
    expect(ofType(plain, 'boost')).toHaveLength(0);

    const trick = fly(true);
    expect(ofType(trick, 'boost').map((e) => e.kind)).toEqual(['trick']);
  });

  it('only lands on the road from above: a kart well under the surface keeps falling until the rescue', () => {
    const world = skipCountdown(makeWorld(oval));
    const k = placeKart(world, 0, { s: 40, speed: 0 });
    k.pos.y -= KART.captureDepth + 1.5;
    k.grounded = false;
    world.setInput(0, input());
    const events = run(world, seconds(1.2));
    expect(ofType(events, 'land')).toHaveLength(0);
    expect(ofType(events, 'fall')).toHaveLength(1);

    // just under the surface is forgiven
    const near = skipCountdown(makeWorld(oval));
    const n = placeKart(near, 0, { s: 40, speed: 0 });
    n.pos.y -= KART.captureDepth - 0.3;
    n.grounded = false;
    near.setInput(0, input());
    const nearEvents = run(near, 5);
    expect(ofType(nearEvents, 'land')).toHaveLength(1);
    expect(n.grounded).toBe(true);
  });
});
