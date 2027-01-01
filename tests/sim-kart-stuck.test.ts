import { describe, expect, it } from 'vitest';
import { dot } from '@/core/math';
import type { SimEvent } from '@/core/sim';
import { makeFrame, type GateRuntime, type PillarRuntime } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { KART, TOP_SPEED } from '@/sim/tuning';
import type { World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';
import { botInput, input, makeWorld, placeKart, run, seconds, skipCountdown } from './helpers/bot';

// The simple test oval these cases were written on: one gate and one pillar on its straights.
const oval = makeOvalDef('megacity', 'Test oval', 'megacity', { straight: 180, radius: 48, halfWidth: 9 });

const top = TOP_SPEED.race;
const track = buildTrack(oval);
const gate = track.features.find((x): x is GateRuntime => x.type === 'gate')!;
const pillar = track.features.find((x): x is PillarRuntime => x.type === 'pillar')!;
const f = makeFrame();

function falls(events: SimEvent[]): number {
  return events.filter((e) => e.type === 'fall').length;
}

/**
 * Drives kart 0 straight into the obstacle, then holds accelerate + `steer` until the kart has
 * moved 1.5 m to that side, then follows the road on that side until it is `past` (metres along
 * the road) or time runs out.
 */
function drive(world: World, steer: number, past: number, limit: number): { events: SimEvent[]; t: number } {
  const k = world.karts[0]!;
  const events: SimEvent[] = [];
  const inp = input();
  let hitD: number | null = null;
  let clear = false;
  let i = 0;
  for (; i < seconds(limit) && k.at.s < past; i++) {
    if (hitD === null) world.setInput(0, input({ throttle: 1 }));
    else if (!clear) world.setInput(0, input({ throttle: 1, steer }));
    else world.setInput(0, botInput(world, 0, inp, { lane: hitD + steer * 3 }));
    events.push(...run(world, 1));
    if (hitD === null && k.speed < 5) hitD = k.at.d;
    if (hitD !== null && (k.at.d - hitD) * steer > 1.5) clear = true;
  }
  expect(hitD).not.toBeNull();
  return { events, t: i / 60 };
}

describe('a kart resting against something solid', () => {
  it('steers off a gate it ran into and drives on, without the rescue', () => {
    for (const [d, steer] of [
      [-0.25, 1],
      [0.1, -1],
      [0.25, -1],
    ] as const) {
      const world = skipCountdown(makeWorld(track));
      placeKart(world, 0, { s: gate.s - 12, d, speed: top });
      const { events, t } = drive(world, steer, gate.s + 15, 20);
      expect(world.karts[0]!.at.s, `d ${d}`).toBeGreaterThan(gate.s + 15);
      expect(falls(events), `d ${d}`).toBe(0);
      expect(t, `d ${d}`).toBeLessThan(12);
    }
  });

  it('steers round a pillar it ran into and drives on, without the rescue', () => {
    for (const off of [-0.8, -0.3, 0.3, 0.8]) {
      const world = skipCountdown(makeWorld(track));
      placeKart(world, 0, { s: pillar.s - 12, d: pillar.d + off, speed: top });
      const { events, t } = drive(world, off < 0 ? -1 : 1, pillar.s + 15, 20);
      expect(world.karts[0]!.at.s, `offset ${off}`).toBeGreaterThan(pillar.s + 15);
      expect(falls(events), `offset ${off}`).toBe(0);
      expect(t, `offset ${off}`).toBeLessThan(8);
    }
  });

  it('turns the way the driver steers while it is pinned, and is moving forward again within a moment of the bounce', () => {
    const world = skipCountdown(makeWorld(track));
    const k = placeKart(world, 0, { s: gate.s - 12, d: -2, speed: top });
    let backwards = 0;
    let hit = false;
    for (let i = 0; i < seconds(1.5); i++) {
      world.setInput(0, input({ throttle: 1, steer: hit ? 1 : 0 }));
      run(world, 1);
      if (k.speed < 5) hit = true;
      if (k.speed < -0.5) backwards++;
    }
    expect(hit).toBe(true);
    track.frameAt(k.at.ribbon, k.at.s, f);
    expect(backwards).toBeLessThan(seconds(0.35));
    expect(dot(k.fwd, f.r)).toBeGreaterThan(0.3);
    expect(k.speed).toBeGreaterThanOrEqual(0);
  });

  it('is set down a run-up back when the rescue does come, not on the spot where it was stuck', () => {
    const world = skipCountdown(makeWorld(track));
    const k = placeKart(world, 0, { s: gate.s - 8, d: 0.1, speed: 0 });
    const events: SimEvent[] = [];
    // nobody at the wheel: throttle only, straight into the part of the gate that never opens
    for (let i = 0; i < seconds(8) && !events.some((e) => e.type === 'respawn'); i++) {
      world.setInput(0, input({ throttle: 1 }));
      events.push(...run(world, 1));
    }
    expect(falls(events)).toBe(1);
    expect(k.at.s).toBeLessThan(gate.s - 12);
    expect(k.at.s).toBeGreaterThan(gate.s - 12 - KART.stuckRunUp);
    expect(k.grounded).toBe(true);
  });
});
