import { describe, expect, it } from 'vitest';
import { neutralInput } from '@/core/input';
import { aiInput, prepareDrivers } from '@/sim/ai';
import { raceSetup } from '@/sim/ai/testkit';
import { buildTrack } from '@/sim/track/build';
import { TICK_RATE } from '@/sim/tuning';
import { createWorld } from '@/sim/world';
import { TRACK_DEFS } from '@/tracks';

/**
 * Seven computer drivers for sixty simulated seconds, timing only their thinking. The karts are
 * set to 'local' and fed what aiInput() returns, which is what the World does for 'ai' karts.
 */
function cost(trackId: keyof typeof TRACK_DEFS): { mean: number; worst: number } {
  const track = buildTrack(TRACK_DEFS[trackId]);
  const world = createWorld(raceSetup(track, { cpu: 'hard', seed: 5, karts: 7, laps: 9 }), track);
  const inputs = world.karts.map(() => neutralInput());
  for (const k of world.karts) world.setControl(k.id, 'local');
  let total = 0;
  let worst = 0;
  let ticks = 0;
  // The first second bakes the racing line and fills the caches: not part of the per-tick cost.
  for (let tick = 0; tick < 64 * TICK_RATE; tick++) {
    const t0 = performance.now();
    for (const k of world.karts) aiInput(world, k, inputs[k.id]!);
    const dt = performance.now() - t0;
    for (const k of world.karts) world.setInput(k.id, inputs[k.id]!);
    world.step();
    world.drainEvents();
    world.drainNetEvents();
    if (tick < TICK_RATE) continue;
    total += dt;
    worst = Math.max(worst, dt);
    ticks++;
  }
  return { mean: total / ticks, worst };
}

/**
 * What each tick of the first twenty seconds of a race costs, from the very first tick: the
 * countdown, the green light and the first corners. On a track built afresh, as for a new race.
 */
function tickCosts(trackId: keyof typeof TRACK_DEFS): Float64Array {
  const track = buildTrack(TRACK_DEFS[trackId]);
  const world = createWorld(raceSetup(track, { cpu: 'hard', seed: 5, karts: 7, laps: 9 }), track);
  const inputs = world.karts.map(() => neutralInput());
  for (const k of world.karts) world.setControl(k.id, 'local');
  const costs = new Float64Array(20 * TICK_RATE);
  for (let tick = 0; tick < costs.length; tick++) {
    const t0 = performance.now();
    for (const k of world.karts) aiInput(world, k, inputs[k.id]!);
    costs[tick] = performance.now() - t0;
    for (const k of world.karts) world.setInput(k.id, inputs[k.id]!);
    world.step();
    world.drainEvents();
    world.drainNetEvents();
  }
  return costs;
}

describe('what the computer drivers cost', () => {
  it.each(['megacity', 'orbital', 'alien'] as const)('seven drivers on %s fit the tick budget', (id) => {
    const { mean } = cost(id);
    // Budget 0.25 ms per tick for all seven; the limit here leaves room for a busy build machine.
    expect(mean).toBeLessThan(0.75);
  });

  it.each(['megacity', 'orbital', 'alien'] as const)(
    'no single tick on %s stalls the game',
    (id) => {
      // The racing line, the speed profiles and the shortcut sums used to be worked out the first
      // time a driver asked for them: on the tick of the green light, which then cost 19-65 ms
      // (a tick has 16.7 ms). They are made when the race is set up now (prepareDrivers), and the
      // worst tick of a race is 1-4 ms on an idle machine (under 0.1 ms counted as below).
      //
      // The race is deterministic, so the same tick does the same work in every run: a tick
      // counts as dear only if it was dear in every one of the runs. That keeps a busy machine
      // (another process taking the core for a moment, a garbage collection, code not yet
      // compiled in the first run) out of the result; the limit is loose for the same reason.
      const runs = [0, 1, 2, 3, 4, 5].map(() => tickCosts(id));
      let worst = 0;
      for (let tick = 0; tick < runs[0]!.length; tick++) {
        worst = Math.max(worst, Math.min(...runs.map((run) => run[tick]!)));
      }
      expect(worst).toBeLessThan(4);
    },
    60_000,
  );

  it('the racing line and the shortcut sums are ready when the race is set up', () => {
    for (const id of ['megacity', 'orbital', 'alien'] as const) {
      const track = buildTrack(TRACK_DEFS[id]);
      // (a fresh track, so nothing is left over from another race)
      const t0 = performance.now();
      prepareDrivers(track, 'race');
      const first = performance.now() - t0;
      const t1 = performance.now();
      prepareDrivers(track, 'race');
      const again = performance.now() - t1;
      // Everything is kept per track: asking again costs next to nothing.
      expect(again).toBeLessThan(Math.max(1, first / 4));
    }
  });
});
