import { describe, expect, it } from 'vitest';
import { vec3 } from '@/core/math';
import {
  EDGE_JUNCTION,
  EDGE_WALL,
  makeFrame,
  makeTrackPos,
  type TrackDef,
  type TrackRuntime,
} from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { makeOvalDef } from '@/tracks/placeholder';

/**
 * The placeholder oval plus a narrow lane that leaves the west straight to the right (inside the
 * main road at first), cuts across the infield and joins the east straight from its right side.
 */
function ovalWithShortcut(): TrackDef {
  const def = makeOvalDef('megacity', 'Shortcut test', 'megacity');
  const arc = (deg: number, y: number): [number, number, number] => {
    const a = (deg * Math.PI) / 180;
    return [45 - 41 * Math.cos(a), y, -45 - 41 * Math.sin(a)];
  };
  def.branches = [
    {
      id: 'cut',
      from: { tag: 'boxes1' },
      to: { tag: 'hazards' },
      points: [
        { p: [4, 0, -20], w: 4 },
        { p: [4, 0, -45] },
        { p: arc(30, 0.3) },
        { p: arc(60, 1) },
        { p: arc(90, 1.5) },
        { p: arc(120, 2) },
        { p: arc(150, 2.7) },
        { p: [86, 3, -45] },
        { p: [86, 3, -20] },
      ],
    },
  ];
  return def;
}

function junctionLength(track: TrackRuntime, ribbon: number, side: 'L' | 'R'): number {
  const rb = track.ribbons[ribbon]!;
  const edge = side === 'L' ? rb.edgeL : rb.edgeR;
  let count = 0;
  for (let i = 0; i < rb.n; i++) if (edge[i] === EDGE_JUNCTION) count++;
  return count * rb.step;
}

describe('shortcut branches', () => {
  const track = buildTrack(ovalWithShortcut());
  const main = track.main;
  const cut = track.ribbons[1]!;

  it('links both ends of the branch to the main road', () => {
    expect(track.ribbons.length).toBe(2);
    expect(main.links.length).toBe(2);
    expect(main.links.every((l) => l.side === 'R' && l.other === 1)).toBe(true);
    expect(cut.links.length).toBe(4);
    expect(cut.mainFrom).toBeGreaterThan(0);
    expect(cut.mainTo).toBeGreaterThan(cut.mainFrom);
  });

  it('opens the main road only on the branch side, and only about as wide as the branch mouth', () => {
    expect(junctionLength(track, 0, 'L')).toBe(0);
    const open = junctionLength(track, 0, 'R');
    // two mouths; each is where an 8 m wide lane peels away at a shallow angle
    expect(open).toBeGreaterThan(20);
    expect(open).toBeLessThan(110);
  });

  it('keeps a wall on the side of the branch that faces away from the main road', () => {
    const mid = Math.floor(cut.n / 2);
    expect(cut.edgeL[mid]).toBe(EDGE_WALL);
    expect(cut.edgeR[mid]).toBe(EDGE_WALL);
    // At its first sample the lane lies inside the main road, flush with its right-hand wall:
    // open toward the main road on the left, walled on the right.
    expect(cut.edgeL[0]).toBe(EDGE_JUNCTION);
    expect(cut.edgeR[0]).toBe(EDGE_WALL);
    const firstWall = (edge: Uint8Array) => {
      for (let i = 0; i < cut.n; i++) if (edge[i] === EDGE_WALL) return i;
      return -1;
    };
    // The left side stays open until the lane has peeled clear of the main road.
    expect(firstWall(cut.edgeL) * cut.step).toBeGreaterThan(25);
    expect(firstWall(cut.edgeL) * cut.step).toBeLessThan(80);
    // Beyond every junction sample of the branch there really is main road.
    const f = makeFrame();
    const tp = makeTrackPos();
    const p = vec3();
    for (let i = 0; i < cut.n; i++) {
      for (const sign of [-1, 1]) {
        const edge = sign < 0 ? cut.edgeL[i] : cut.edgeR[i];
        if (edge !== EDGE_JUNCTION) continue;
        track.frameAt(1, i * cut.step, f);
        const reach = f.halfWidth + (sign < 0 ? f.shoulderL : f.shoulderR) + 0.6;
        p.x = f.p.x + f.r.x * reach * sign;
        p.y = f.p.y + f.r.y * reach * sign;
        p.z = f.p.z + f.r.z * reach * sign;
        track.locateGlobal(p, tp);
        if (tp.ribbon !== 0) track.locate(0, track.mainS(1, i * cut.step), p, tp, 45);
        track.frameAt(0, tp.s, f);
        expect(Math.abs(tp.d)).toBeLessThanOrEqual(f.halfWidth + Math.max(f.shoulderL, f.shoulderR) + 0.31);
      }
    }
  });

  it('carries a kart from the main road onto the branch and back', () => {
    const pos = vec3();
    const f = makeFrame();
    const cur = makeTrackPos();
    const next = makeTrackPos();
    // start on the main road, 12 m before the branch begins, in the right-hand half
    track.locateGlobal(vec3(4, 0, -8), cur);
    expect(cur.ribbon).toBe(0);
    const visited: number[] = [];
    const step = (x: number, y: number, z: number) => {
      pos.x = x;
      pos.y = y;
      pos.z = z;
      track.resolve(pos, cur, next);
      cur.ribbon = next.ribbon;
      cur.s = next.s;
      cur.d = next.d;
      cur.h = next.h;
      track.frameAt(cur.ribbon, cur.s, f);
      // always on some drivable surface
      expect(cur.d).toBeGreaterThanOrEqual(-(f.halfWidth + f.shoulderL) - 0.01);
      expect(cur.d).toBeLessThanOrEqual(f.halfWidth + f.shoulderR + 0.01);
      expect(Math.abs(cur.h)).toBeLessThan(0.5);
      visited.push(cur.ribbon);
    };
    for (let z = -8; z > -20; z -= 1) step(4, 0, z);
    // along the branch centre line, 1 m at a time
    for (let s = 0; s <= cut.length; s += 1) {
      track.frameAt(1, s, f);
      step(f.p.x, f.p.y, f.p.z);
      if (s > 70 && s < cut.length - 70) expect(cur.ribbon).toBe(1);
    }
    // past the end of the branch, carry on down the east straight
    for (let z = -19; z < 10; z += 1) step(86, 3, z);
    expect(cur.ribbon).toBe(0);
    expect(visited).toContain(1);
    // one switch out and one switch back, no flickering
    let switches = 0;
    for (let i = 1; i < visited.length; i++) if (visited[i] !== visited[i - 1]) switches++;
    expect(switches).toBe(2);
  });

  it('leaves karts that stay on the main road alone', () => {
    const f = makeFrame();
    const pos = vec3();
    const cur = makeTrackPos();
    const next = makeTrackPos();
    for (const d of [-6, 0, 6]) {
      cur.ribbon = 0;
      cur.s = 0;
      cur.d = d;
      cur.h = 0;
      for (let s = 0; s < main.length; s += 1) {
        track.frameAt(0, s, f);
        pos.x = f.p.x + f.r.x * d;
        pos.y = f.p.y + f.r.y * d;
        pos.z = f.p.z + f.r.z * d;
        track.resolve(pos, cur, next);
        expect(next.ribbon).toBe(0);
        cur.s = next.s;
        cur.d = next.d;
      }
    }
  });

  it('measures race progress along the branch between its two ends, never backwards', () => {
    // (the anchors are the author's tags; the branch really leaves and joins a few metres from them)
    let prev = track.mainS(1, 0);
    expect(Math.abs(prev - cut.mainFrom)).toBeLessThan(8);
    for (let s = 2; s <= cut.length; s += 2) {
      const m = track.mainS(1, s);
      expect(m).toBeGreaterThanOrEqual(prev);
      prev = m;
    }
    expect(Math.abs(track.mainS(1, cut.length) - cut.mainTo)).toBeLessThan(8);
    expect(prev - track.mainS(1, 0)).toBeGreaterThan(cut.length);
  });

  it('gives a point in a junction the same progress on either road', () => {
    const f = makeFrame();
    const at = makeTrackPos();
    const pos = vec3();
    let checked = 0;
    for (const link of cut.links) {
      for (let s = link.from; s <= link.to; s += 2) {
        track.frameAt(1, s, f);
        pos.x = f.p.x;
        pos.y = f.p.y;
        pos.z = f.p.z;
        track.locate(0, link.otherS, pos, at, 40);
        track.frameAt(0, at.s, f);
        // only where the branch really lies on or beside the main road
        if (Math.abs(at.d) > f.halfWidth + 4 + 1 || Math.abs(at.h) > 2) continue;
        let step = track.mainS(1, s) - at.s;
        if (step > track.length / 2) step -= track.length;
        if (step < -track.length / 2) step += track.length;
        expect(Math.abs(step), `branch s ${s}`).toBeLessThan(0.5);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('handles a junction that straddles the start of the lap', () => {
    // Rotate the main ribbon's control points so that s = 0 falls inside the branch mouth.
    const def = ovalWithShortcut();
    const pts = def.main.points;
    const k = pts.findIndex((p) => p.tag === 'boxes1');
    def.main.points = [...pts.slice(k), ...pts.slice(0, k)];
    const rotated = buildTrack(def);
    expect(rotated.main.links.length).toBe(2);
    expect(rotated.ribbons[1]!.links.length).toBe(4);
    const open = junctionLength(rotated, 0, 'R');
    expect(open).toBeGreaterThan(20);
    expect(open).toBeLessThan(110);
    // and a kart can still take it
    const pos = vec3();
    const f = makeFrame();
    const cur = makeTrackPos();
    const next = makeTrackPos();
    rotated.locateGlobal(vec3(4, 0, -8), cur);
    let onBranch = false;
    for (let s = 0; s <= rotated.ribbons[1]!.length; s += 1) {
      rotated.frameAt(1, s, f);
      pos.x = f.p.x;
      pos.y = f.p.y;
      pos.z = f.p.z;
      rotated.resolve(pos, cur, next);
      cur.ribbon = next.ribbon;
      cur.s = next.s;
      cur.d = next.d;
      cur.h = next.h;
      if (cur.ribbon === 1) onBranch = true;
    }
    expect(onBranch).toBe(true);
  });
});
