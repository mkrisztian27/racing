import { describe, expect, it } from 'vitest';
import { distance } from '@/core/math';
import { EDGE_JUNCTION, makeFrame } from '@/core/track';
import { createEntity } from '@/sim/items/entities';
import { run, soloWorld } from '@/sim/items/testkit';
import { buildTrack } from '@/sim/track/build';
import { DT, TICK_RATE } from '@/sim/tuning';
import { ITEMS } from '@/sim/tuning-items';
import { makeOvalDef } from '@/tracks/placeholder';

/** The test oval with a shortcut that cuts across the inside of the first turn. */
function makeForkedTrack() {
  const def = makeOvalDef('megacity', 'Forked Oval', 'megacity');
  def.branches = [
    {
      id: 'cut',
      from: { tag: 'turn1in', m: -30 },
      to: { tag: 'turn1out', m: 30 },
      points: [
        { p: [0, 0, -45], w: 5 },
        { p: [1.5, 0, -62] },
        { p: [14, 0.4, -84] },
        { p: [45, 1.5, -96] },
        { p: [76, 2.6, -84] },
        { p: [88.5, 3, -62] },
        { p: [90, 3, -45] },
      ],
    },
  ];
  return buildTrack(def);
}

describe('entities on a track with a shortcut', () => {
  const track = makeForkedTrack();
  const cut = track.ribbons[1]!;

  it('the fixture has a shortcut joined to the main road at both ends', () => {
    expect(track.ribbons).toHaveLength(2);
    expect(cut.links.length).toBeGreaterThanOrEqual(2);
    expect(track.main.links.length).toBeGreaterThanOrEqual(2);
  });

  it('a seeker and a bolt that run off the end of the shortcut carry on along the main road', () => {
    for (const kind of ['seeker', 'bolt'] as const) {
      const world = soloWorld(track, 1);
      const pins = { 0: [60, 0] as [number, number] };
      run(world, 1, pins);
      const speed = kind === 'bolt' ? ITEMS.boltSpeed : ITEMS.seekerSpeed;
      // The seeker follows the shortcut's curve; the bolt flies straight, so it starts on the last straight bit.
      const back = kind === 'seeker' ? 60 : 14;
      const e = createEntity(
        world,
        kind,
        40,
        0,
        { ribbon: 1, s: cut.length - back, d: 0, h: ITEMS.hover },
        speed,
        0,
        -1,
      )!;
      let hopped = false;
      for (let i = 0; i < TICK_RATE * 2 && world.entities.length > 0; i++) {
        run(world, 1, pins);
        if (world.entities.length === 0) break;
        // No teleporting: one tick never moves it much further than its speed allows.
        expect(distance(e.pos, e.prevPos)).toBeLessThan(speed * DT * 1.6);
        if (e.at.ribbon === 0) hopped = true;
      }
      expect(hopped).toBe(true);
      expect(world.entities).toHaveLength(1);
      expect(e.at.ribbon).toBe(0);
      expect(Math.abs(e.vs)).toBeGreaterThan(speed * 0.8);
      expect(e.vs).toBeGreaterThan(0);
    }
  });

  it('a bolt that crosses a junction edge moves onto the shortcut instead of bouncing', () => {
    const link = track.main.links.find((l) => l.from < 200)!;
    const f = track.frameAt(0, (link.from + link.to) / 2, makeFrame());
    const edge = link.side === 'R' ? f.edgeR : f.edgeL;
    expect(edge).toBe(EDGE_JUNCTION);
    const world = soloWorld(track, 1);
    const pins = { 0: [60, 0] as [number, number] };
    run(world, 1, pins);
    const side = link.side === 'R' ? 1 : -1;
    // Near the end of the junction the shortcut has swung clear of the main road's edge.
    const e = createEntity(
      world,
      'bolt',
      41,
      0,
      { ribbon: 0, s: link.to - 18, d: side * (f.halfWidth - 2), h: ITEMS.hover },
      45,
      side * 30,
      -1,
    )!;
    const speed = Math.hypot(e.vs, e.vd);
    let onCut = false;
    for (let i = 0; i < TICK_RATE && world.entities.length > 0; i++) {
      run(world, 1, pins);
      if (e.at.ribbon === 1) onCut = true;
    }
    expect(onCut).toBe(true);
    // Its speed carries over into the shortcut's own coordinates.
    expect(Math.hypot(e.vs, e.vd)).toBeCloseTo(speed, 0);
  });
});
