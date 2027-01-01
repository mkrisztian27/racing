import { describe, expect, it } from 'vitest';
import { geyserPhase, sweeperActive, sweeperD } from '@/core/hazards';
import { dot, isFiniteVec } from '@/core/math';
import { Rng } from '@/core/rng';
import type { FeatureRuntime, TrackDef } from '@/core/track';
import { stepHazards } from '@/sim/hazards';
import { coast, hazardWorld, placeKart } from '@/sim/hazards/testkit';
import { buildTrack } from '@/sim/track/build';
import { BOOST, DT } from '@/sim/tuning';
import { HIT } from '@/sim/tuning-items';
import { makeOvalDef } from '@/tracks/placeholder';

type Feature<T extends FeatureRuntime['type']> = Extract<FeatureRuntime, { type: T }>;

const ovalDef = makeOvalDef('megacity', 'Hazard Oval', 'megacity');
const oval = buildTrack(ovalDef);

function feature<T extends FeatureRuntime['type']>(type: T, nth = 0, track = oval): Feature<T> {
  const found = track.features.filter((f): f is Feature<T> => f.type === type)[nth];
  if (!found) throw new Error(`no ${type} #${nth}`);
  return found;
}

describe('boost pads', () => {
  const pad = feature('boostPad', 0);

  it('boost a kart once as it drives over', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    placeKart(world, k, pad.s - 10, pad.d, { speed: 30 });
    const events = coast(world, k, 40);
    expect(events.filter((e) => e.type === 'boost')).toEqual([
      { type: 'boost', kart: 0, kind: 'pad', tier: 0 },
    ]);
    expect(k.boostMul).toBe(BOOST.pad);
    expect(k.boostT).toBeCloseTo(BOOST.padTime * k.mods.boostDuration, 6);
  });

  it('boost only once while a kart sits on the pad, and again on the next pass', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    placeKart(world, k, pad.s, pad.d);
    expect(coast(world, k, 60).filter((e) => e.type === 'boost')).toHaveLength(1);
    placeKart(world, k, pad.s + 30, pad.d);
    expect(coast(world, k, 2)).toHaveLength(0);
    placeKart(world, k, pad.s - 1, pad.d);
    expect(coast(world, k, 2).filter((e) => e.type === 'boost')).toHaveLength(1);
  });

  it('do nothing beside the pad or above it, and boost on landing', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    placeKart(world, k, pad.s - 10, 0, { speed: 30 }); // between the two pads (each 4 m wide at d = ±3)
    expect(coast(world, k, 40)).toHaveLength(0);
    placeKart(world, k, pad.s - 1, pad.d, { h: 1 });
    expect(coast(world, k, 3)).toHaveLength(0);
    k.grounded = true;
    expect(coast(world, k, 3).filter((e) => e.type === 'boost')).toHaveLength(1);
  });
});

describe('boost pads on awkward road', () => {
  it('bend with the road: a long pad in a turn is tested in track coordinates', () => {
    const def: TrackDef = {
      ...ovalDef,
      features: [{ type: 'boostPad', at: { tag: 'turn1mid' }, d: 4, width: 3, length: 50 }],
    };
    const track = buildTrack(def);
    const long = feature('boostPad', 0, track);
    const world = hazardWorld(track, 2);
    const [on, off] = world.karts;
    placeKart(world, on!, long.s + 24, 5);
    placeKart(world, off!, long.s + 24, 1.5);
    stepHazards(world, DT);
    expect(on!.boostT).toBeGreaterThan(0);
    expect(off!.boostT).toBe(0);
  });

  it('work across the start of the lap, where s wraps', () => {
    const def: TrackDef = { ...ovalDef, features: [{ type: 'boostPad', at: { tag: 'start', m: 1 } }] };
    const track = buildTrack(def);
    const world = hazardWorld(track);
    const k = world.karts[0]!;
    placeKart(world, k, track.length - 12, 0, { speed: 30 });
    expect(coast(world, k, 40).filter((e) => e.type === 'boost')).toHaveLength(1);
  });
});

describe('sweepers', () => {
  const sw = feature('sweeper');
  const mid = sw.period / 4; // a ping-pong sweeper is on the centre line a quarter of the way in

  it('spin out a kart that touches one', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    world.time = mid;
    expect(sweeperD(sw, world.time)).toBeCloseTo(0, 6);
    placeKart(world, k, sw.s, 0.5, { speed: 20 });
    k.boostT = 1;
    stepHazards(world, DT);
    expect(k.spinT).toBeCloseTo(HIT.hazardSpinTime * k.mods.spinDuration, 6);
    expect(k.boostT).toBe(0);
    expect(world.drainEvents()).toEqual([{ type: 'hit', kart: 0, by: 'hazard', attacker: -1 }]);
    expect(world.drainNetEvents()).toEqual([{ e: 'hit', kart: 0, by: 'hazard', attacker: -1, entity: 0 }]);
  });

  it('hit only within their radius plus the kart radius', () => {
    const world = hazardWorld(oval, 3);
    world.time = mid;
    const [near, far, across] = world.karts;
    placeKart(world, near!, sw.s + 2.0, 1.5); // 2.5 m from the centre; reach is 1.6 + 1.1
    placeKart(world, far!, sw.s + 2.5, 1.5); // 2.9 m
    placeKart(world, across!, sw.s, 5);
    stepHazards(world, DT);
    expect(near!.spinT).toBeGreaterThan(0);
    expect(far!.spinT).toBe(0);
    expect(across!.spinT).toBe(0);
  });

  it('follow the clock: the same spot is safe once the sweeper has moved on', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    world.time = mid + sw.period / 4; // now at the far right
    placeKart(world, k, sw.s, 0);
    stepHazards(world, DT);
    expect(k.spinT).toBe(0);
    placeKart(world, k, sw.s, sweeperD(sw, world.time));
    stepHazards(world, DT);
    expect(k.spinT).toBeGreaterThan(0);
  });

  it('respect shields, invulnerability and warp', () => {
    const world = hazardWorld(oval, 3);
    world.time = mid;
    const [shielded, flashing, warping] = world.karts;
    for (const k of world.karts) placeKart(world, k, sw.s, 0);
    shielded!.shieldT = 5;
    flashing!.invulnT = 1;
    warping!.warpT = 1;
    stepHazards(world, DT);
    expect(world.karts.map((k) => k.spinT)).toEqual([0, 0, 0]);
    expect(shielded!.shieldT).toBe(0);
    expect(world.drainEvents()).toEqual([{ type: 'shieldPop', kart: 0 }]);
  });

  it('of the crossing kind are harmless while they are away', () => {
    const def: TrackDef = {
      ...ovalDef,
      features: [{ type: 'sweeper', at: { tag: 'hazards' }, radius: 1.5, period: 4, motion: 'cross' }],
    };
    const track = buildTrack(def);
    const cross = feature('sweeper', 0, track);
    const world = hazardWorld(track);
    const k = world.karts[0]!;
    world.time = 2;
    expect(sweeperActive(cross, world.time)).toBe(false);
    placeKart(world, k, cross.s, sweeperD(cross, world.time));
    stepHazards(world, DT);
    expect(k.spinT).toBe(0);
    world.time = 0.7;
    expect(sweeperActive(cross, world.time)).toBe(true);
    placeKart(world, k, cross.s, sweeperD(cross, world.time));
    stepHazards(world, DT);
    expect(k.spinT).toBeGreaterThan(0);
  });
});

describe('geysers', () => {
  const g = feature('geyser');
  const erupting = g.period - 0.4;

  it('throw a grounded kart upward during the eruption, once', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    world.time = erupting;
    expect(geyserPhase(g, world.time)).toBe(2);
    placeKart(world, k, g.s + 1, g.d - 1, { speed: 10 });
    stepHazards(world, DT);
    expect(k.grounded).toBe(false);
    expect(dot(k.vel, k.up)).toBeCloseTo(g.power, 6);
    expect(dot(k.vel, k.fwd)).toBeCloseTo(10, 6);
    expect(k.spinT).toBe(0); // a launch, not a spin-out
    expect(world.drainEvents()).toEqual([{ type: 'geyser', feature: g.id, kart: 0 }]);
    expect(world.drainNetEvents()).toEqual([]);

    // Even if it were back on the ground before the eruption ends, it is not thrown twice …
    placeKart(world, k, g.s, g.d);
    world.time += 0.2;
    stepHazards(world, DT);
    expect(k.grounded).toBe(true);
    expect(world.drainEvents()).toEqual([]);
    // … but the next eruption throws it again.
    world.time = erupting + g.period;
    stepHazards(world, DT);
    expect(k.grounded).toBe(false);
    expect(world.drainEvents()).toHaveLength(1);
  });

  it('do nothing while idle or warning, outside the radius, or to a kart in the air', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    for (const time of [1, g.period - 0.5 - g.warn / 2]) {
      world.time = time;
      expect(geyserPhase(g, time)).not.toBe(2);
      placeKart(world, k, g.s, g.d);
      stepHazards(world, DT);
      expect(k.grounded).toBe(true);
    }
    world.time = erupting;
    placeKart(world, k, g.s + g.radius + 0.3, g.d);
    stepHazards(world, DT);
    expect(k.grounded).toBe(true);
    placeKart(world, k, g.s, g.d, { h: 1 });
    stepHazards(world, DT);
    expect(dot(k.vel, k.up)).toBe(0);
    expect(world.drainEvents()).toEqual([]);
  });
});

describe('stepHazards', () => {
  const sw = feature('sweeper');
  const gate = feature('gate');
  const pillar = feature('pillar');
  const pad = feature('boostPad');
  const g = feature('geyser');

  it('never touches remote karts or karts being rescued', () => {
    const spots: [number, number, number][] = [
      [sw.s, 0, sw.period / 4],
      [gate.s, -3, 1],
      [pillar.s, pillar.d, 0],
      [pad.s, pad.d, 0],
      [g.s, g.d, g.period - 0.4],
    ];
    for (const mode of ['remote', 'rescued'] as const) {
      for (const [s, d, time] of spots) {
        const world = hazardWorld(oval);
        const k = world.karts[0]!;
        world.time = time;
        placeKart(world, k, s, d, { speed: 30 });
        if (mode === 'remote') world.setControl(0, 'remote');
        else k.respawnT = 0.5;
        const before = JSON.stringify(k);
        stepHazards(world, DT);
        stepHazards(world, DT);
        expect(JSON.stringify(k)).toBe(before);
        expect(world.drainEvents()).toEqual([]);
        expect(world.drainNetEvents()).toEqual([]);
      }
    }
  });

  it('does not sweep from a stale position after a kart was handed over or rescued', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    world.time = 4; // right half blocked
    placeKart(world, k, gate.s - 2, 3);
    stepHazards(world, DT);
    // Carried past the gate while being rescued: it must not be dragged back to the near side.
    k.respawnT = 0.5;
    placeKart(world, k, gate.s + 3, 3);
    const put = k.at.s;
    stepHazards(world, DT);
    k.respawnT = 0;
    stepHazards(world, DT);
    expect(k.at.s).toBe(put);
    expect(world.drainEvents()).toEqual([]);
  });

  function scramble(seed: number): string {
    const world = hazardWorld(oval, 4);
    const rng = new Rng(seed);
    const log: unknown[] = [];
    const targets = oval.features;
    for (let round = 0; round < 40; round++) {
      for (const k of world.karts) {
        const f = targets[rng.int(targets.length)]!;
        const speed = rng.range(-45, 45);
        placeKart(world, k, f.s - Math.sign(speed) * rng.range(0, 8), rng.range(-9, 9), {
          speed,
          lateral: rng.range(-10, 10),
          h: rng.chance(0.2) ? rng.range(0, 4) : 0,
        });
        k.invulnT = 0;
        k.spinT = 0;
      }
      world.time = rng.range(-3, 60);
      for (let i = 0; i < 20; i++) {
        for (const k of world.karts) {
          k.pos.x += k.vel.x * DT;
          k.pos.y += k.vel.y * DT;
          k.pos.z += k.vel.z * DT;
          oval.locate(k.at.ribbon, k.at.s, k.pos, k.at);
        }
        stepHazards(world, DT);
        world.time += DT;
        log.push(...world.drainEvents());
      }
      for (const k of world.karts) {
        expect(isFiniteVec(k.pos) && isFiniteVec(k.vel)).toBe(true);
        expect(Number.isFinite(k.at.s + k.at.d + k.at.h + k.speed + k.boostT + k.spinT)).toBe(true);
        log.push(k.pos.x, k.pos.y, k.pos.z, k.vel.x, k.vel.y, k.vel.z, k.at.s, k.at.d);
      }
    }
    return JSON.stringify(log);
  }

  it('is deterministic and never produces NaN, whatever the karts do', () => {
    const a = scramble(11);
    expect(a).toBe(scramble(11));
    expect(a).not.toBe(scramble(12));
    expect(a).toContain('wallHit');
    expect(a).toContain('"hit"');
    expect(a).toContain('boost');
  });

  it('copes with a kart whose state is already broken', () => {
    const world = hazardWorld(oval);
    const k = world.karts[0]!;
    placeKart(world, k, pillar.s, pillar.d);
    k.pos.x = Number.NaN;
    expect(() => stepHazards(world, DT)).not.toThrow();
    expect(world.drainEvents()).toEqual([]);
  });
});
