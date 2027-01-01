/**
 * The cave behind the waterfall. The track draws the tunnel as a plain shell; this lines it with
 * rock (lumpy walls, a rounded vault, ribs), hangs it with stalactites, glow-worm threads, moss
 * seams and fungus, lets light in through a hole in the roof half-way, and stacks boulders round
 * both openings so that they read as the mouth of a cave.
 *
 * Inside a tunnel the road's own roof is 6.5 m up, so the usual 7 m of clear air cannot be kept.
 * The rule here: below 4.7 m nothing comes more than 0.3 m inside the road's edge; above that the
 * vault may close in. Everything that lives by this rule goes into the `cave` batches, which the
 * test checks against exactly this corridor.
 */
import { CircleGeometry, ConeGeometry, IcosahedronGeometry, OctahedronGeometry, SphereGeometry } from 'three';
import type { Rng } from '@/core/rng';
import type { RibbonRuntime } from '@/core/track';
import type { Dress } from './dressing';
import { C, GLOW, gridGeometry, makeNoise, offsetPlace, tubeGeometry, xf, type Batch, type Place, type RoadPlace } from './kit';
import { samplePlace } from './setpieces';

/** Lowest point of anything solid over the cave road, and how far the walls may swell inwards. */
export const CAVE_CLEAR = 4.7;
export const CAVE_SWELL = 0.28;
/** Height of the barrier the track stands along the tunnel's walls: the lining starts on top of it. */
const BARRIER = 1.1;
const ROOF = 6.5;
const HALF_PI = Math.PI / 2;

export interface CaveBatches {
  rock: Batch;
  glow: Batch;
}

function at(p: Place, d: number, h: number, a = 0): [number, number, number] {
  return [
    p.pos.x + p.right.x * d + p.up.x * h + p.fwd.x * a,
    p.pos.y + p.right.y * d + p.up.y * h + p.fwd.y * a,
    p.pos.z + p.right.z * d + p.up.z * h + p.fwd.z * a,
  ];
}

/**
 * Lines the roofed stretch of `rb` (samples first..last) and dresses it.
 */
export function caveInterior(o: Dress, cave: CaveBatches, rb: RibbonRuntime, first: number, last: number, seed: number, rng: Rng): void {
  const noise = makeNoise(seed ^ 0x3c7e);
  const n = last - first + 1;
  if (n < 6) return;
  const rows: Float32Array[] = [];
  const places: RoadPlace[] = [];
  /** Where the vault's haunch is in each row, per side: what hangs from the roof hangs from here. */
  const haunch: Array<[number, number, number, number]> = [];
  const stations: Array<{ i: number; a: number }> = [{ i: first, a: -rb.step / 2 + 0.25 }];
  for (let i = first; i <= last; i++) stations.push({ i, a: 0 });
  stations.push({ i: last, a: rb.step / 2 - 0.25 });
  stations.forEach(({ i, a }, r) => {
    const p = samplePlace(rb, i);
    const hw = p.halfWidth;
    // a rib of rock wherever the track's shell has one of its square frames: the rock swallows it
    const rib = a === 0 && i % 4 === 0 ? 1 : 0;
    const pts: number[] = [];
    const sideRow: number[] = [];
    for (const side of [-1, 1]) {
      const q = (k: number): number => noise(r * 0.9 + k * 3.7, side * 5.3 + k);
      const swell = (k: number): number => (rib ? 0.12 : 0.04) + (rib ? 0.04 : CAVE_SWELL - 0.17) * Math.min(1, q(k) * 0.9);
      // wall from the top of the barrier up, then the vault closing over the road
      const profile: Array<[number, number]> = [
        [hw + 0.12, BARRIER + 0.02],
        [hw - swell(1), BARRIER + 0.55 + 0.5 * q(2)],
        [hw - swell(3), 2.9 + 0.5 * q(4)],
        [hw - swell(5), 4.3 + 0.25 * q(6)],
        [hw - 0.7 - 0.5 * q(7) - 0.35 * rib, 5.3 + 0.25 * q(8) - 0.25 * rib],
        [hw * (0.5 + 0.12 * q(9)), 5.95 + 0.25 * q(10) - 0.35 * rib],
      ];
      sideRow.push(profile[4]![0], profile[4]![1]);
      const ordered = side < 0 ? profile : profile.slice().reverse();
      if (side > 0) pts.push(...at(p, 0.3 * (noise(r * 0.7, 2.2) - 0.5), Math.max(CAVE_CLEAR + 0.8, 6.3 - 0.25 * noise(r * 0.8, 9.1) - 0.45 * rib), a));
      for (const [d, h] of ordered) pts.push(...at(p, side * d, h, a));
    }
    rows.push(Float32Array.from(pts));
    if (rib)
      for (const side of [-1, 1]) {
        // a slab of fallen rock leans on the barrier in front of the frame's foot
        cave.rock.add(
          new IcosahedronGeometry(1, 0),
          { c: 0x1c1a40, c2: 0x5a548c, mottle: 0.2, facet: 0.5 },
          xf(p, side * (hw + 0.03), 0.75, 0.2, 0.19, 1.25, 0.55, 0, 0, 0),
        );
      }
    places.push(a === 0 ? p : offsetPlace(p, 0, 0, a));
    haunch.push([sideRow[0]!, sideRow[1]!, sideRow[2]!, sideRow[3]!]);
  });
  cave.rock.add(gridGeometry(rows), { c: 0x34306c, c2: 0x0c0e24, mottle: 0.25, facet: 0.55 });

  const R = rows.length;
  const low = o.detail === 0;
  // ---- the two seams of glowmoss along the vault (green to the left, violet to the right) and a
  // thinner vein along each wall: light runs down them the way the karts go
  for (const side of [-1, 1]) {
    const hue = side < 0 ? C.mossGlow : C.violet;
    const pieces = 3;
    for (let k = 0; k < pieces; k++) {
      const r0 = Math.floor((k * (R - 1)) / pieces);
      const r1 = Math.floor(((k + 1) * (R - 1)) / pieces);
      const vault: number[] = [];
      const wall: number[] = [];
      for (let r = r0; r <= r1; r++) {
        const p = places[r]!;
        const hw = p.halfWidth;
        const w = noise(r * 0.45, side * 3.1) - 0.5;
        const hd = haunch[r]![side < 0 ? 0 : 2]!;
        const hh = haunch[r]![side < 0 ? 1 : 3]!;
        // half-way between the haunch and the crown, just under the rock
        vault.push(...at(p, side * (hd * 0.62 + w * 0.5), Math.max(CAVE_CLEAR + 0.35, hh + 0.28 - Math.abs(w) * 0.2)));
        // (it surfaces where the wall is hollow and dives where it swells)
        wall.push(...at(p, side * (hw - 0.07), 2.4 + w * 1.6));
      }
      cave.glow.add(tubeGeometry(vault, () => 0.11, low ? 3 : 4), { c: hue, gain: 1.45, fx: (t) => 2 + 0.99 * t });
      if (!low || k === 1) cave.glow.add(tubeGeometry(wall, () => 0.05, 3), { c: hue, gain: 1.2, fx: (t) => 2 + 0.99 * t });
    }
  }

  // ---- what hangs from the roof ------------------------------------------------------------------
  const mid = Math.floor(R / 2);
  for (let r = 1; r < R - 1; r++) {
    const p = places[r]!;
    const hw = p.halfWidth;
    if (Math.abs(r - mid) < 2) continue; // the roof is open here
    for (const side of [-1, 1]) {
      const hd = haunch[r]![side < 0 ? 0 : 2]!;
      const hh = haunch[r]![side < 0 ? 1 : 3]!;
      // stalactites: the longest hang at the haunches, where the vault meets the wall
      if (!low || (r + (side > 0 ? 1 : 0)) % 2 === 0) {
        const count = o.detail === 2 ? 2 : 1;
        for (let j = 0; j < count; j++) {
          const d = hd - rng.range(0, 1.2) * j;
          const top = hh + 0.25 + j * 0.25;
          const len = Math.min(top - CAVE_CLEAR - 0.05, rng.range(0.5, 1.3));
          if (len < 0.3) continue;
          cave.rock.add(
            new ConeGeometry(0.16 + len * 0.16, len, low ? 4 : 5),
            { c: 0x1c1a40, c2: 0x8a84c0, facet: 0.5 },
            xf(p, side * d, top - len / 2, rng.range(-0.8, 0.8), 1, -1, 1),
          );
        }
      }
      // a cluster of glowing caps growing out of the haunch, every few metres, now left, now right
      if ((r + (side > 0 ? 2 : 0)) % 4 === 0) {
        const hue = [C.cyan, C.pink, C.amber, C.green][(r >> 2) % 4]!;
        const caps = low ? 2 : 3;
        for (let j = 0; j < caps; j++) {
          const s = 0.42 - j * 0.09;
          cave.glow.add(
            new SphereGeometry(s, low ? 5 : 7, 3, 0, Math.PI * 2, 0, HALF_PI),
            { c: hue, c2: 0xffffff, gain: 1.5, fx: 1 },
            xf(p, side * (hd + 0.25 - j * 0.1), Math.max(CAVE_CLEAR + 0.5, hh - 0.1 - j * 0.12), (j - 1) * 0.55, 1, 0.6, 1, 0, 0, side * 0.9),
          );
        }
        if (o.halos) {
          const [x, y, z] = at(p, side * (hd - 0.1), hh - 0.2);
          o.motes.push({ x, y, z, hue, size: 2.6, kind: 2, gain: 0.45 });
        }
      }
      // a few shards of crystal between them
      if ((r + (side > 0 ? 0 : 2)) % 4 === 0 && !low) {
        for (let j = 0; j < 2; j++) {
          const len = rng.range(0.45, 0.8);
          cave.glow.add(
            new ConeGeometry(0.1, len, 4),
            { c: 0x6a4aa8, c2: C.violet, gain: GLOW, facet: 0.5, fx: 3 + rng.range(0.05, 0.9) },
            xf(p, side * (hd - 0.15), Math.max(CAVE_CLEAR + len * 0.5 + 0.1, hh - 0.15), (j - 0.5) * 0.7, 1, -1, 1, 0, rng.range(-0.4, 0.4), side * rng.range(-0.7, -0.2)),
          );
        }
      }
    }
    // glow-worm threads: strings of beads hanging from the crown between the ribs
    if (r % 3 === 0 && (!low || r % 6 === 0)) {
      const threads = o.detail === 2 ? 6 : 3;
      for (let j = 0; j < threads; j++) {
        const d = rng.range(-hw * 0.55, hw * 0.55);
        const top = 6.0;
        const len = Math.min(top - CAVE_CLEAR - 0.15, rng.range(0.5, 1.25));
        const a = rng.range(-0.9, 0.9);
        const hue = j % 3 === 0 ? C.green : C.cyan;
        cave.glow.add(new ConeGeometry(0.025, len, 3), { c: hue, gain: 0.8, wind: (t) => 0.12 * (1 - t) }, xf(p, d, top - len / 2, a, 1, -1, 1));
        cave.glow.add(
          new OctahedronGeometry(0.075, 0),
          { c: hue, c2: 0xffffff, gain: GLOW, wind: 0.12, fx: 3 + rng.range(0.05, 0.9) },
          xf(p, d, top - len, a),
        );
      }
    }
    // eyes in the dark, low on the wall; and a puddle under a drip, glowing where it ripples
    if (r % 7 === 3) {
      const side = (r / 7) % 2 < 1 ? -1 : 1;
      const blink = 4 + rng.range(0.05, 0.9);
      const h = rng.range(1.7, 3.2);
      for (const e of [-0.2, 0.2])
        cave.glow.add(
          new SphereGeometry(0.13, 5, 4),
          { c: r % 2 === 0 ? C.amber : C.green, gain: GLOW * 1.15, fx: blink },
          xf(p, side * (hw - CAVE_SWELL + 0.15), h, e, 0.4, 1.25, 1),
        );
    }
    if (r % 5 === 2) {
      const side = (r / 5) % 2 < 1 ? 1 : -1;
      cave.glow.add(
        new CircleGeometry(rng.range(0.5, 0.85), 8),
        { c: C.cyan, gain: 0.85, fx: 3 + rng.range(0.05, 0.9) },
        xf(p, side * (hw - 1.1), 0.05, rng.range(-0.6, 0.6), 1, 1, 1, 0, -HALF_PI),
      );
    }
  }

  // ---- the hole in the roof half-way: a ring of pale sky, a shaft of light, a bright patch of floor
  const hole = places[mid]!;
  cave.glow.add(new CircleGeometry(1.25, 10), { c: 0xbfffe0, gain: 1.55, fx: 0.4 }, xf(hole, 0.4, 5.9, 0, 1, 1, 1, 0, HALF_PI));
  cave.glow.add(new CircleGeometry(2.0, 10), { c: 0x2a8a70, gain: 0.55, fx: 0.4 }, xf(hole, 0.1, 0.05, 0.4, 1, 1, 1.5, 0, -HALF_PI));
  o.vapour.cone(offsetPlace(hole, 0.1, 0.05, 0.4), 2.0, 1.1, 5.9, 0xbfffe0, 0.26, low ? 6 : 8);
  for (let j = 0; j < (low ? 4 : 9); j++) {
    const [x, y, z] = at(hole, 0.2 + rng.range(-1.2, 1.2), rng.range(0.8, 5.4), rng.range(-1.2, 1.2));
    o.motes.push({ x, y, z, hue: 0xfff0c0, size: 0.3, kind: 0, gain: 0.8 });
  }
  if (o.halos) {
    const [x, y, z] = at(hole, 0.4, 5.7);
    o.motes.push({ x, y, z, hue: 0xbfffe0, size: 5, kind: 2, gain: 0.5 });
  }
}

/**
 * Boulders stacked round a tunnel opening, hiding the square frame the track builds there: a pile
 * up each side, a row of keystones across the top, fungus lamps studded along the arch and moss
 * hanging over the lip. `p` is the road at the opening with `fwd` pointing INTO the tunnel.
 */
export function caveArch(
  o: Dress,
  cave: CaveBatches,
  p: RoadPlace,
  rng: Rng,
  hueA: number,
  hueB: number,
  /** Distance from a point to the nearest road of all (0 at its edge). */
  clear: (x: number, y: number, z: number) => number,
): void {
  const edge = p.halfWidth;
  const lumps = o.detail === 0 ? 0 : 1;
  const stone = { c: 0x1e1c40, c2: 0x6a64a4, mottle: 0.22, facet: 0.45, ao: 0.2 };
  const boulder = (batch: Batch, d: number, h: number, a: number, r: number): void =>
    batch.add(
      new IcosahedronGeometry(r, r > 1 ? lumps : 0),
      stone,
      xf(p, d, h, a, rng.range(0.95, 1.25), rng.range(0.72, 0.92), rng.range(0.9, 1.2), rng.range(0, 3), rng.range(-0.25, 0.25), rng.range(-0.25, 0.25)),
    );
  const lamp = (batch: Batch, d: number, h: number, a: number, hue: number, halo: boolean): void => {
    batch.add(o.detail === 2 ? new SphereGeometry(0.34, 6, 4) : new OctahedronGeometry(0.36, o.detail), { c: hue, c2: 0xffffff, gain: GLOW, fx: 1 }, xf(p, d, h, a));
    if (halo && o.halos) {
      const [x, y, z] = at(p, d, h, a - 0.2);
      o.motes.push({ x, y, z, hue, size: 2.8, kind: 2, gain: 0.45 });
    }
  };
  // the piles: big stones at the bottom, leaning in towards the top; none of them over the road.
  // A fungus lamp nestles against each stone on the side of the opening: together they ring the arch
  for (const side of [-1, 1]) {
    let h = 0.7;
    let stones = 0;
    for (let j = 0; j < 5 && stones < 7; j++) {
      stones++;
      const full = 1.55 - j * 0.12 + rng.range(-0.1, 0.15);
      const a = -0.7 - rng.range(0, 0.5);
      // another road may run right beside the opening: the stones on that side are as small as the gap
      let r = full;
      let d = 0;
      for (let tries = 0; tries < 7; tries++) {
        d = edge + r * 1.22 + (r < full ? 0 : j === 0 ? 0.5 : j === 1 ? 0.2 : 0);
        const [x, y, z] = at(p, side * d, h, a);
        if (clear(x, y, z) >= r * 1.08) break;
        r *= 0.75;
      }
      if (r >= 0.3) {
        boulder(o.lit, side * d, h, a, r);
        lamp(o.glow, side * (d - r * 0.45), h + r * 0.25, a - r * 0.86, (j + (side > 0 ? 1 : 0)) % 2 === 0 ? hueA : hueB, j % 2 === 1);
        const [x2, y2, z2] = at(p, side * (d + r * 1.3), h * 0.8, -1.7);
        if (j < 2 && clear(x2, y2, z2) >= r * 1.15) boulder(o.lit, side * (d + r * 1.3), h * 0.8, -1.3 - rng.range(0, 0.8), r * 0.85);
      }
      h += Math.max(0.45, r) * 1.25;
      if (r < full && r >= 0.3 && h < ROOF + 1) j--;
    }
  }
  // the keystones over the road sit on the portal's own lintel, no lower than the tunnel's roof
  const keys = 5;
  for (let j = 0; j < keys; j++) {
    const u = (j + 0.5) / keys - 0.5;
    const r = 1.25 + 0.25 * Math.cos(u * Math.PI) + rng.range(-0.1, 0.1);
    const d = u * 2 * (edge + 0.4);
    const h = ROOF - 0.3 + r * 0.8 + 0.5 * Math.cos(u * Math.PI);
    const a = -0.6 - rng.range(0, 0.4);
    boulder(cave.rock, d, h, a, r);
    lamp(cave.glow, d + r * 0.2, h - r * 0.3, a - r * 0.9, j % 2 === 0 ? hueB : hueA, j === 2);
  }
  // moss and roots over the lip
  const strands = o.detail === 0 ? 5 : 9;
  for (let j = 0; j < strands; j++) {
    const d = ((j + 0.5) / strands - 0.5) * 2 * (edge + 1.2);
    const len = rng.range(0.5, 1.2);
    cave.glow.add(
      tubeGeometry(
        [...at(p, d, ROOF + 2.5, -1.5), ...at(p, d, ROOF + 1.7, -2.55), ...at(p, d + rng.range(-0.2, 0.2), ROOF + 1.0 - len * 0.5, -2.7), ...at(p, d, ROOF + 0.6 - len, -2.65)],
        (t) => 0.11 - 0.07 * t,
        3,
      ),
      { c: 0x14503c, c2: 0x4ad890, gain: 1.15, wind: (t) => 0.5 * (1 - t) * (1 - t), fx: (t) => 2 + 0.99 * (1 - t) },
    );
  }
}
