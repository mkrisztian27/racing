import { describe, expect, it } from 'vitest';
import { gateBlockedSide } from '@/core/hazards';
import { distance, dot, isFiniteVec, vec3, wrapDelta } from '@/core/math';
import type { KartState, SimEvent } from '@/core/sim';
import { makeFrame, type FeatureRuntime, type TrackDef, type TrackRuntime } from '@/core/track';
import { stepHazards } from '@/sim/hazards';
import { coast, hazardWorld, placeKart } from '@/sim/hazards/testkit';
import { place, run, soloWorld } from '@/sim/items/testkit';
import { buildTrack } from '@/sim/track/build';
import { BOOST, DT, KART, TOP_SPEED } from '@/sim/tuning';
import { makeOvalDef } from '@/tracks/placeholder';

type Feature<T extends FeatureRuntime['type']> = Extract<FeatureRuntime, { type: T }>;

const ovalDef = makeOvalDef('megacity', 'Hazard Oval', 'megacity');
const oval = buildTrack(ovalDef);

function feature<T extends FeatureRuntime['type']>(type: T, track: TrackRuntime = oval): Feature<T> {
  const found = track.features.find((f): f is Feature<T> => f.type === type);
  if (!found) throw new Error(`no ${type}`);
  return found;
}

const wallHits = (events: SimEvent[]): SimEvent[] => events.filter((e) => e.type === 'wallHit');

/** Distance along the road from a feature to a kart: negative before it, the short way round the lap. */
function ahead(track: TrackRuntime, k: KartState, f: FeatureRuntime): number {
  return wrapDelta(k.at.s - f.s, track.length);
}

/** Speed of a kart along the road where it is. */
function roadSpeed(track: TrackRuntime, k: KartState): number {
  return dot(k.vel, track.frameAt(k.at.ribbon, k.at.s, makeFrame()).t);
}

describe('pillars', () => {
  const pillar = feature('pillar');
  const reach = pillar.radius + KART.radius;
  const centre = oval.toWorld(pillar.ribbon, pillar.s, pillar.d, 0, vec3());

  it('stop a kart that drives straight into one at 40 m/s', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    placeKart(world, k, pillar.s - 10, pillar.d, { speed: 40 });
    let closest = Infinity;
    const events = coast(world, k, 30, () => (closest = Math.min(closest, distance(k.pos, centre))));
    expect(closest).toBeGreaterThanOrEqual(reach - 1e-6);
    expect(ahead(oval, k, pillar)).toBeLessThan(-reach + 0.1);
    expect(wallHits(events)).toHaveLength(1);
    expect((wallHits(events)[0] as { strength: number }).strength).toBe(1);
    // bounced back, and much slower
    expect(roadSpeed(oval, k)).toBeLessThan(0);
    expect(roadSpeed(oval, k)).toBeGreaterThan(-15);
    expect(k.speed).toBeCloseTo(dot(k.vel, k.fwd), 9);
  });

  it('deflect a glancing kart sideways and let it keep most of its speed', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    placeKart(world, k, pillar.s - 4, pillar.d + 2.45, { speed: 40 }); // reach is 2.6
    let closest = Infinity;
    const events = coast(world, k, 40, () => (closest = Math.min(closest, distance(k.pos, centre))));
    expect(closest).toBeGreaterThanOrEqual(reach - 1e-6);
    expect(wallHits(events).length).toBeGreaterThanOrEqual(1);
    expect(ahead(oval, k, pillar)).toBeGreaterThan(5);
    expect(k.at.d).toBeGreaterThan(pillar.d + reach);
    expect(roadSpeed(oval, k)).toBeGreaterThan(25);
  });

  it('leave a kart that passes clear alone', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    placeKart(world, k, pillar.s - 10, pillar.d + reach + 0.2, { speed: 40 });
    const vel = { ...k.vel };
    expect(coast(world, k, 40)).toEqual([]);
    expect(k.vel).toEqual(vel);
  });

  it('cannot be tunnelled even by a step longer than a thin pillar is wide', () => {
    const def: TrackDef = {
      ...ovalDef,
      features: [{ type: 'pillar', at: { tag: 'hazards' }, d: 1, radius: 0.2 }],
    };
    const track = buildTrack(def);
    const thin = feature('pillar', track);
    for (const speed of [40, 90, 200, -200]) {
      // 200 m/s moves 3.3 m a tick; the pillar plus the kart is 2.6 m across
      for (let offset = 0; offset < 3.4; offset += 0.37) {
        const world = hazardWorld(track);
        const k = world.karts[0]!;
        placeKart(world, k, thin.s - Math.sign(speed) * (8 + offset), thin.d + 0.3, { speed });
        stepHazards(world, DT);
        coast(world, k, 12);
        expect(Math.sign(ahead(track, k, thin))).toBe(-Math.sign(speed));
      }
    }
  });

  it('push out a kart that is already inside, even dead centre', () => {
    const world = hazardWorld(oval, 2);
    const [off, dead] = world.karts;
    placeKart(world, off!, pillar.s + 0.5, pillar.d + 0.5);
    placeKart(world, dead!, pillar.s, pillar.d, { speed: 5 });
    stepHazards(world, DT);
    for (const k of [off!, dead!]) {
      expect(isFiniteVec(k.pos) && isFiniteVec(k.vel)).toBe(true);
      expect(distance(k.pos, centre)).toBeCloseTo(reach + 0.01, 3);
    }
    expect(off!.at.d).toBeGreaterThan(pillar.d);
    expect(ahead(oval, dead!, pillar)).toBeLessThan(0); // backed out the way it was facing
  });

  it('can be cleared by a kart flying high above', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    placeKart(world, k, pillar.s - 5, pillar.d, { speed: 40, h: 7 });
    expect(coast(world, k, 20)).toEqual([]);
    expect(ahead(oval, k, pillar)).toBeGreaterThan(5);
  });

  it('let a warping kart through, as gates and sweepers do', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    placeKart(world, k, pillar.s - 10, pillar.d, { speed: 40 });
    k.warpT = 2;
    const vel = { ...k.vel };
    expect(coast(world, k, 30)).toEqual([]);
    expect(ahead(oval, k, pillar)).toBeGreaterThan(5);
    expect(k.vel).toEqual(vel);
  });

  it('do not hold up a Warp Drive on the real driving model', () => {
    // Warp flies the kart down the centre line, which the pillar's contact circle covers.
    const world = soloWorld(oval, 1);
    const k = world.karts[0]!;
    place(world, 0, pillar.s - 60, 0);
    run(world, 1);
    k.warpT = BOOST.warpTime;
    const from = k.at.s;
    const events = run(world, 120);
    expect(wallHits(events)).toEqual([]);
    // Two seconds at warp speed, none of it lost against the pillar.
    expect(k.at.s - from).toBeGreaterThan(2 * BOOST.warp * TOP_SPEED.race * 0.95);
    expect(ahead(oval, k, pillar)).toBeGreaterThan(20);
  });
});

describe('gates', () => {
  const gate = feature('gate');
  const face = 0.5 + KART.radius;
  const LEFT = 1; // race time at which the left half (d < 0) is blocked
  const RIGHT = 4;

  it('block the left half first, then the right half', () => {
    expect(gateBlockedSide(gate, LEFT)).toBe(-1);
    expect(gateBlockedSide(gate, RIGHT)).toBe(1);
  });

  for (const [time, blockedD] of [
    [LEFT, -3],
    [RIGHT, 3],
  ] as const) {
    for (const dir of [1, -1] as const) {
      const label = `${blockedD < 0 ? 'left' : 'right'} half, driving ${dir > 0 ? 'forwards' : 'backwards'}`;

      it(`stop a kart at 40 m/s in the blocked ${label}`, () => {
        const world = hazardWorld(oval);
        const k = world.karts[0]!;
        world.time = time;
        placeKart(world, k, gate.s - dir * 6, blockedD, {
          speed: dir * 40,
          lateral: 4 * Math.sign(blockedD),
        });
        let deepest = Infinity;
        const events = coast(world, k, 24, () => (deepest = Math.min(deepest, -dir * ahead(oval, k, gate))));
        expect(deepest).toBeGreaterThanOrEqual(face - 0.02);
        expect(wallHits(events)).toHaveLength(1);
        // turned around, slowly, and with its sideways speed scrubbed
        expect(dir * roadSpeed(oval, k)).toBeLessThan(0);
        expect(Math.abs(roadSpeed(oval, k))).toBeLessThan(12);
        expect(Math.abs(dot(k.vel, oval.frameAt(0, gate.s, makeFrame()).r))).toBeLessThan(3);
      });

      it(`let a kart through the open half while blocking the ${label}`, () => {
        const world = hazardWorld(oval);
        const k = world.karts[0]!;
        world.time = time;
        placeKart(world, k, gate.s - dir * 6, -blockedD, { speed: dir * 40 });
        const vel = { ...k.vel };
        expect(coast(world, k, 24)).toEqual([]);
        expect(dir * ahead(oval, k, gate)).toBeGreaterThan(5);
        expect(k.vel).toEqual(vel);
      });
    }
  }

  it('push a kart caught by the swap out to the nearer face without a hit', () => {
    for (const offset of [0.4, -0.4]) {
      const world = hazardWorld(oval);
      const k = world.karts[0]!;
      world.time = 2.99; // left blocked; the kart is passing through the open right half
      placeKart(world, k, gate.s + offset, 3, { speed: 1 });
      stepHazards(world, DT);
      expect(ahead(oval, k, gate)).toBeCloseTo(offset, 1);
      world.time = 3.01; // swapped: now the kart is inside the barrier
      stepHazards(world, DT);
      expect(Math.sign(ahead(oval, k, gate))).toBe(Math.sign(offset));
      expect(Math.abs(ahead(oval, k, gate))).toBeCloseTo(face, 1);
      expect(k.at.d).toBeCloseTo(3, 2);
      expect(world.drainEvents()).toEqual([]);
    }
  });

  it('turn a kart that cuts into the end of the barrier back into the open lane', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    world.time = LEFT;
    placeKart(world, k, gate.s - 1, 1, { speed: 5, lateral: -30 });
    stepHazards(world, DT);
    const events = coast(world, k, 6);
    expect(k.at.d).toBeGreaterThan(-0.35);
    expect(dot(k.vel, oval.frameAt(0, gate.s, makeFrame()).r)).toBeGreaterThan(0);
    expect(wallHits(events)).toHaveLength(1);
  });

  it('let warping karts and karts flying over pass', () => {
    const world = hazardWorld(oval, 2);
    const [warping, flying] = world.karts;
    world.time = LEFT;
    placeKart(world, warping!, gate.s - 6, -3, { speed: 40 });
    placeKart(world, flying!, gate.s - 6, -3, { speed: 40, h: 4 });
    warping!.warpT = 2;
    coast(world, warping!, 24);
    world.time = LEFT;
    coast(world, flying!, 24);
    expect(ahead(oval, warping!, gate)).toBeGreaterThan(5);
    expect(ahead(oval, flying!, gate)).toBeGreaterThan(5);
    expect(world.drainEvents()).toEqual([]);
  });

  it('work across the start of the lap, where s wraps', () => {
    const def: TrackDef = {
      ...ovalDef,
      features: [{ type: 'gate', at: { tag: 'start', m: 0.3 }, period: 6 }],
    };
    const track = buildTrack(def);
    const g = feature('gate', track);
    for (const dir of [1, -1] as const) {
      const world = hazardWorld(track);
      const k = world.karts[0]!;
      world.time = LEFT;
      placeKart(world, k, g.s - dir * 6, -3, { speed: dir * 40 });
      const events = coast(world, k, 24);
      expect(-dir * ahead(track, k, g)).toBeGreaterThan(face - 0.02);
      expect(wallHits(events)).toHaveLength(1);
    }
  });
});

describe('on road that is not level', () => {
  /** The oval rolled a quarter turn about the Z axis: the road surface is now a wall, "up" is -X. */
  const sideDef: TrackDef = {
    ...ovalDef,
    main: {
      ...ovalDef.main,
      points: ovalDef.main.points.map((c) => ({
        ...c,
        p: [-c.p[1], c.p[0], c.p[2]] as const,
        up: [-1, 0, 0] as const,
      })),
    },
  };
  const side = buildTrack(sideDef);

  function outcome(track: TrackRuntime): unknown[] {
    const out: unknown[] = [];
    const runs: [FeatureRuntime['type'], number, number][] = [
      ['pillar', 0.8, 0],
      ['gate', -3, 1],
      ['sweeper', 0, 1.1],
      ['geyser', 2.5, 4.5],
      ['boostPad', -3, 0],
    ];
    for (const [type, d, time] of runs) {
      const f = feature(type, track);
      const world = hazardWorld(track);
      const k = world.karts[0]!;
      world.time = time;
      placeKart(world, k, f.s - 8, d, { speed: 40 });
      const events = coast(world, k, 20);
      const fr = track.frameAt(k.at.ribbon, k.at.s, makeFrame());
      out.push(
        events,
        [ahead(track, k, f), k.at.d, k.at.h, dot(k.vel, fr.t), dot(k.vel, fr.r), dot(k.vel, fr.n)].map(
          (v) => Math.round(v * 100) / 100,
        ),
      );
    }
    return out;
  }

  it('everything behaves as it does on the flat', () => {
    const f = side.frameAt(0, 10, makeFrame());
    expect(f.n.x).toBeCloseTo(-1, 3);
    const flat = outcome(oval);
    expect(JSON.stringify(flat)).toContain('wallHit');
    expect(JSON.stringify(flat)).toContain('geyser');
    expect(outcome(side)).toEqual(flat);
  });

  it('a pillar in a banked turn still stops a kart', () => {
    const def: TrackDef = {
      ...ovalDef,
      features: [{ type: 'pillar', at: { tag: 'turn1mid' }, d: 2, radius: 1.2 }],
    };
    const track = buildTrack(def);
    const p = feature('pillar', track);
    const centre = track.toWorld(0, p.s, p.d, 0, vec3());
    const world = hazardWorld(track);
    const k = world.karts[0]!;
    placeKart(world, k, p.s - 6, p.d + 0.4, { speed: 40 });
    let closest = Infinity;
    const events = coast(world, k, 15, () => (closest = Math.min(closest, distance(k.pos, centre))));
    expect(closest).toBeGreaterThanOrEqual(p.radius + KART.radius - 0.05);
    expect(wallHits(events).length).toBeGreaterThanOrEqual(1);
  });
});
