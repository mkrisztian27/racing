import { describe, expect, it } from 'vitest';
import { gateBlockedSide } from '@/core/hazards';
import type { GateRuntime } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { TRACK_DEFS } from '@/tracks';
import { busHop, gateDoors, leafShut, leafSwaps } from './hazards';
import { LOW_WALL_HEIGHT, WALL_HEIGHT } from './ribbonGeometry';

const gatesOf = (id: 'orbital' | 'alien' | 'megacity') => buildTrack(TRACK_DEFS[id]).features.filter((f): f is GateRuntime => f.type === 'gate');

describe('gate doors', () => {
  it('two gates on one spot are one door, and it shows what the simulation blocks', () => {
    const gates = gatesOf('orbital');
    const doors = gateDoors(gates);
    expect(doors.reduce((n, d) => n + d.length, 0)).toBe(gates.length);
    const tube = doors.find((d) => d.length === 2)!;
    expect(tube).toBeDefined();
    let bothShut = 0;
    for (let t = -3; t < 30; t += 0.05) {
      for (const side of [-1, 1] as const) expect(leafShut(tube, side, t)).toBe(tube.some((g) => gateBlockedSide(g, t) === side));
      if (leafShut(tube, -1, t) && leafShut(tube, 1, t)) bothShut++;
    }
    expect(bothShut).toBeGreaterThan(100);
  });

  it('warns of every change of a leaf, and only then', () => {
    for (const door of gateDoors(gatesOf('orbital'))) {
      for (const side of [-1, 1] as const) {
        for (let t = 0; t < 40; t += 0.05) {
          const now = leafShut(door, side, t);
          let changes = false;
          for (let u = 0.01; u < 1.48; u += 0.01) if (leafShut(door, side, t + u) !== now) changes = true;
          if (changes) expect(leafSwaps(door, side, t, 1.5)).toBe(true);
          if (leafSwaps(door, side, t, 1.5)) {
            let seen = changes;
            for (let u = 1.48; u < 1.55; u += 0.005) if (leafShut(door, side, t + u) !== now) seen = true;
            expect(seen).toBe(true);
          }
        }
      }
    }
  });
});

describe('the bus crossing', () => {
  it('draws the barrier about as tall as it is solid, and the bus clears it', () => {
    expect(LOW_WALL_HEIGHT).toBeGreaterThanOrEqual(1.05);
    expect(LOW_WALL_HEIGHT).toBeLessThan(WALL_HEIGHT); // what marks the striped stretch
    const radius = 2.2;
    const edge = 9;
    // the underside of a bus is 0.24 of its radius up, and it bobs by 0.06
    for (let d = edge - radius; d < edge + 6; d += 0.1) expect(busHop(d, edge, radius) + (0.24 - 0.06) * radius).toBeGreaterThan(LOW_WALL_HEIGHT);
    for (let d = 0; d < edge - 2 * radius; d += 0.1) expect(busHop(-d, edge, radius)).toBe(0);
  });
});
