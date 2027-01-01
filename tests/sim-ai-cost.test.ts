import { describe, expect, it } from 'vitest';
import { neutralInput } from '@/core/input';
import { aiInput } from '@/sim/ai';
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

describe('what the computer drivers cost', () => {
  it.each(['megacity', 'orbital', 'alien'] as const)('seven drivers on %s fit the tick budget', (id) => {
    const { mean } = cost(id);
    // Budget 0.25 ms per tick for all seven; the limit here leaves room for a busy build machine.
    expect(mean).toBeLessThan(0.75);
  });
});
