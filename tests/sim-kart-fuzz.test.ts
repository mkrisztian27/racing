import { describe, expect, it } from 'vitest';
import { isFiniteVec, length } from '@/core/math';
import { Rng } from '@/core/rng';
import type { KartState } from '@/core/sim';
import { makeFrame, type TrackRuntime } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { BOOST, KART, TICK_RATE, TOP_SPEED } from '@/sim/tuning';
import type { World } from '@/sim/world';
import { circuitDef, input, makeWorld, placeholderDefs } from './helpers/bot';

const f = makeFrame();

/** Holds each random input for a random while, like a player mashing buttons. */
function randomDriver(seed: number): (world: World, kart: number) => void {
  const rng = new Rng(seed);
  const state = [0, 1, 2, 3, 4, 5, 6, 7].map(() => ({ inp: input(), until: 0 }));
  return (world, kart) => {
    const st = state[kart]!;
    if (world.tick >= st.until) {
      st.until = world.tick + 1 + Math.floor(rng.next() * 50);
      st.inp.steer = rng.next() < 0.3 ? 0 : rng.next() * 2 - 1;
      st.inp.throttle = rng.next() < 0.8 ? 1 : 0;
      st.inp.brake = rng.next() < 0.12 ? 1 : 0;
      st.inp.drift = rng.next() < 0.4;
    }
    world.setInput(kart, st.inp);
  };
}

function numbersOf(k: KartState): number[] {
  // prettier-ignore
  return [
    k.pos.x, k.pos.y, k.pos.z, k.vel.x, k.vel.y, k.vel.z, k.fwd.x, k.fwd.y, k.fwd.z, k.up.x, k.up.y, k.up.z,
    k.at.s, k.at.d, k.at.h, k.speed, k.steer, k.yawRate, k.driftCharge, k.boostT, k.boostMul, k.spinT, k.invulnT,
    k.stallT, k.warpT, k.respawnT, k.slipT, k.hopT, k.airTime, k.progress, k.maxProgress, k.lastSafe.s, k.lastSafe.d,
  ];
}

/** On the track, in the air for a bounded time, or in the rescue drone's hands. */
function accountedFor(track: TrackRuntime, k: KartState): boolean {
  if (k.respawnT > 0) return true;
  const fr = track.frameAt(k.at.ribbon, k.at.s, f);
  if (!k.grounded) return k.airTime <= KART.maxAirTime + 0.05 && k.at.h > -KART.fallDepth - 2;
  const onFloor =
    k.at.d <= fr.halfWidth + fr.shoulderR + 0.5 && k.at.d >= -(fr.halfWidth + fr.shoulderL + 0.5);
  return onFloor && Math.abs(k.at.h) < 0.2;
}

const tracks = [...placeholderDefs(), circuitDef({ ramp: true, launch: true, radius: 18, halfWidth: 7 })].map(
  (def) => buildTrack(def),
);

describe('ten minutes of random input', () => {
  tracks.forEach((track, index) => {
    it(`leaves every number finite and every kart accounted for on ${track.def.name}`, () => {
      const world = makeWorld(track, {
        karts: 4,
        laps: 99,
        pilots: ['pix', 'nova', 'boulder', 'zazz'],
        seed: 11 + index,
      });
      const drive = randomDriver(100 + index);
      const top = TOP_SPEED.race * 1.02 * BOOST.warp;
      let falls = 0;
      let respawns = 0;
      let moved = 0;
      for (let tick = 0; tick < TICK_RATE * 600; tick++) {
        for (const k of world.karts) drive(world, k.id);
        world.step();
        for (const ev of world.drainEvents()) {
          if (ev.type === 'fall') falls++;
          if (ev.type === 'respawn') respawns++;
        }
        for (const k of world.karts) {
          const bad = numbersOf(k).findIndex((n) => !Number.isFinite(n));
          if (bad >= 0 || !isFiniteVec(k.pos) || !accountedFor(track, k) || length(k.vel) > top + 70) {
            throw new Error(
              `kart ${k.id} went wrong at tick ${tick}: value #${bad}, at ${JSON.stringify(k.at)}, grounded ${k.grounded}, air ${k.airTime}`,
            );
          }
          expect(Math.abs(length(k.fwd) - 1)).toBeLessThan(1e-3);
        }
      }
      // every fall ended in a rescue (the last one may still be in flight)
      expect(falls - respawns).toBeGreaterThanOrEqual(0);
      expect(falls - respawns).toBeLessThanOrEqual(world.karts.length);
      // and mashing buttons still gets somebody somewhere: nobody is pinned for good
      for (const k of world.karts) moved = Math.max(moved, k.maxProgress);
      expect(moved).toBeGreaterThan(track.length / 2);
    });
  });
});

describe('determinism', () => {
  it('gives identical state for the same seed and the same inputs', () => {
    const runOnce = (): number[] => {
      const world = makeWorld(tracks[0]!, {
        karts: 4,
        laps: 99,
        pilots: ['pix', 'nova', 'boulder', 'zazz'],
        seed: 5,
      });
      const drive = randomDriver(42);
      for (let tick = 0; tick < TICK_RATE * 60; tick++) {
        for (const k of world.karts) drive(world, k.id);
        world.step();
      }
      return world.karts.flatMap(numbersOf);
    };
    const a = runOnce();
    expect(a.every(Number.isFinite)).toBe(true);
    expect(runOnce()).toEqual(a);
  });
});
