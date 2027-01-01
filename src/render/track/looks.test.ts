import { describe, expect, it } from 'vitest';
import { buildTrack } from '@/sim/track/build';
import { TRACK_DEFS } from '@/tracks';
import { PALETTES } from '../core/palette';
import { buildSweeperModel, pillarLook, stripeTile, sweeperLook, type SweeperLook } from './looks';

describe('hazard looks', () => {
  it('gives every look string used by the real tracks its own shape', () => {
    const seen = new Map<string, string>();
    for (const def of Object.values(TRACK_DEFS)) {
      for (const f of buildTrack(def).features) {
        if (f.type === 'sweeper') seen.set(f.look, sweeperLook(f.look));
        if (f.type === 'pillar') seen.set(f.look, pillarLook(f.look));
      }
    }
    expect(seen.get('hoverBus')).toBe('bus');
    expect(seen.get('cargo-drone')).toBe('drone'); // "cargo" contains "car": it is still not a bus
    expect(seen.get('colossusTail')).toBe('tail');
    expect(seen.get('mushroomStem')).toBe('stem');
    for (const [look, shape] of seen) expect(shape, look).not.toBe('orb');
  });

  it('falls back to a generic shape for a look nobody has drawn yet', () => {
    expect(sweeperLook('')).toBe('orb');
    expect(sweeperLook('laser-wall')).toBe('orb');
    expect(pillarLook('')).toBe('post');
  });

  it('keeps what stands on the road inside the circle the simulation collides with', () => {
    for (const look of ['bus', 'drone', 'orb', 'tail'] as SweeperLook[]) {
      const m = buildSweeperModel(look, PALETTES.megacity);
      expect(m.indices.length / 3, look).toBeGreaterThan(20);
      expect(m.indices.length / 3, look).toBeLessThan(900);
      let reach = 0;
      for (let v = 0; v < m.positions.length; v += 3) {
        expect(Number.isFinite(m.positions[v]! + m.positions[v + 1]! + m.positions[v + 2]!)).toBe(true);
        expect(m.positions[v + 1]!).toBeGreaterThanOrEqual(0);
        // below bumper height: this is what a kart can touch
        if (m.positions[v + 1]! < 0.7) reach = Math.max(reach, Math.hypot(m.positions[v]!, m.positions[v + 2]!));
      }
      expect(reach, look).toBeLessThanOrEqual(1.08);
      expect(reach, look).toBeGreaterThan(0.5);
    }
  });

  it('paints diagonal warning stripes in two colours', () => {
    const tile = stripeTile(8, [1, 1, 0], [0, 0, 0]);
    expect(tile.length).toBe(8 * 8 * 4);
    const colours = new Set<number>();
    for (let i = 0; i < tile.length; i += 4) colours.add(tile[i]!);
    expect([...colours].sort()).toEqual([0, 255]);
    // diagonal: moving one pixel right and one up stays on the same stripe
    expect(tile[(1 * 8 + 2) * 4]).toBe(tile[(2 * 8 + 1) * 4]);
  });
});
