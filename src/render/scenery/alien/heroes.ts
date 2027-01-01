/**
 * Set pieces for the climb back to the outpost: the coiled shell-plant and the pond of bell
 * flowers that fill the islands inside the hairpins, and the tall bell-trees beside the climb.
 */
import { CircleGeometry, IcosahedronGeometry, LatheGeometry, Matrix4, SphereGeometry, TorusGeometry, Vector2 } from 'three';
import type { Rng } from '@/core/rng';
import type { Dress } from './dressing';
import { C, GLOW, tubeGeometry, xf, type Place } from './kit';

const HALF_PI = Math.PI / 2;

function spot(p: Place, d: number, h: number, a: number): { x: number; y: number; z: number } {
  return {
    x: p.pos.x + p.right.x * d + p.up.x * h + p.fwd.x * a,
    y: p.pos.y + p.right.y * d + p.up.y * h + p.fwd.y * a,
    z: p.pos.z + p.right.z * d + p.up.z * h + p.fwd.z * a,
  };
}

/**
 * A giant shell-plant: a fat stalk that coils in on itself like a fiddlehead, ribbed with light,
 * its tip nodding in the wind; pups of it uncurl round its foot. About 2.6 × `size` metres tall.
 */
export function shellPlant(o: Dress, p: Place, size: number, hue: number, rng: Rng): void {
  const coil = (at: Place, s: number, turns: number, sides: number, lean: number): void => {
    const pts: number[] = [];
    const N = Math.round(turns * (o.detail === 0 ? 7 : 11));
    // up the stalk, then round and round towards the heart of the coil
    for (let i = 0; i <= 3; i++) {
      const q = spot(at, lean * (i / 3) * (i / 3) * 0.4 * s, (i / 3) * 0.9 * s - 0.3 * (1 - i / 3), 0);
      pts.push(q.x, q.y, q.z);
    }
    for (let i = 1; i <= N; i++) {
      const turn = (i / N) * turns * Math.PI * 2;
      const a = Math.PI - turn;
      const r = 1.05 * s * Math.exp(-0.2 * turn);
      const q = spot(at, lean * (1.45 * s + Math.cos(a) * r), 0.9 * s + Math.sin(a) * r, 0.3 * s * (i / N));
      pts.push(q.x, q.y, q.z);
    }
    o.glow.add(
      tubeGeometry(pts, (t) => (0.46 - 0.38 * t) * s, sides),
      { c: 0x15544a, c2: hue, gain: 1.12, wind: (t) => 0.5 * s * t * t, fx: (t) => 2 + 0.99 * t, facet: 0.35 },
    );
    // beads of light along the outside of the coil
    const beads = o.detail === 0 ? 4 : 8;
    for (let i = 0; i < beads; i++) {
      const j = 4 + Math.floor(((i + 0.5) / beads) * (N * 0.55));
      o.glow.add(
        new SphereGeometry(0.2 * s, 5, 4),
        { c: 0xffffff, gain: GLOW, wind: 0.2 * s, fx: 3 + rng.range(0.05, 0.9) },
        new Matrix4().makeTranslation(pts[j * 3]!, pts[j * 3 + 1]! + 0.42 * s * (1 - j / (N + 4)), pts[j * 3 + 2]!),
      );
    }
  };
  coil(p, size, 1.6, o.detail === 0 ? 6 : 9, 1);
  const pups = o.detail === 0 ? 2 : 4;
  for (let k = 0; k < pups; k++) {
    const a = (k / pups) * Math.PI * 2 + rng.range(0, 1);
    const q: Place = {
      pos: spot(p, Math.cos(a) * size * 1.5, 0, Math.sin(a) * size * 1.5),
      up: p.up,
      right: { x: p.right.x * Math.cos(a) + p.fwd.x * Math.sin(a), y: p.right.y * Math.cos(a) + p.fwd.y * Math.sin(a), z: p.right.z * Math.cos(a) + p.fwd.z * Math.sin(a) },
      fwd: { x: p.fwd.x * Math.cos(a) - p.right.x * Math.sin(a), y: p.fwd.y * Math.cos(a) - p.right.y * Math.sin(a), z: p.fwd.z * Math.cos(a) - p.right.z * Math.sin(a) },
    };
    coil(q, size * rng.range(0.32, 0.5), 1.2, 5, 1);
  }
  // the cushion of moss it grows from
  o.glow.add(new SphereGeometry(1, 9, 4), { c: 0x0f4034, c2: C.mossGlow, gain: 0.85, fx: 0.6 }, xf(p, 0.3 * size, -0.1, 0, size * 1.5, size * 0.28, size * 1.5));
  if (o.halos) o.motes.push({ ...spot(p, 0.75 * size, 1.6 * size, 0), hue, size: size * 2.2, kind: 2, gain: 0.4 });
}

/** One bell flower: a stalk that bows over and a bell hanging from its tip, swinging. */
function bell(o: Dress, p: Place, height: number, hue: number, lean: number, rng: Rng): void {
  const reach = height * 0.42 * lean;
  const tip = spot(p, reach, height * 0.86, 0);
  const a = spot(p, 0, 0, 0);
  const b = spot(p, reach * 0.1, height * 0.6, 0);
  const c = spot(p, reach * 0.55, height * 1.02, 0);
  o.glow.add(
    tubeGeometry([a.x, a.y - 0.3, a.z, b.x, b.y, b.z, c.x, c.y, c.z, tip.x, tip.y, tip.z], (t) => (0.16 - 0.1 * t) * (0.6 + height * 0.12), 5),
    { c: 0x14503c, c2: 0x4ad890, gain: 1.1, wind: (t) => 0.25 * t * t },
  );
  const r = 0.34 + height * 0.09;
  o.glow.add(
    new LatheGeometry([new Vector2(0.05 * r, 0), new Vector2(0.55 * r, -0.25 * r), new Vector2(0.8 * r, -1.1 * r), new Vector2(1.25 * r, -1.75 * r), new Vector2(1.05 * r, -1.55 * r), new Vector2(0.5 * r, -0.6 * r)], o.detail === 0 ? 6 : 9),
    // dark at the crown, glowing towards the rim: a lamp, not a blob of one colour
    { c: hue, c2: 0x2c2466, gain: 1.25, facet: 0.35, wind: 0.45, fx: 1 },
    new Matrix4().makeTranslation(tip.x, tip.y, tip.z),
  );
  // the clapper: the hot point of light inside
  o.glow.add(new SphereGeometry(0.3 * r, 5, 4), { c: 0xffffff, gain: GLOW * 1.1, wind: 0.45, fx: 3 + rng.range(0.05, 0.9) }, new Matrix4().makeTranslation(tip.x, tip.y - 1.35 * r, tip.z));
  if (o.halos && height > 3) o.motes.push({ x: tip.x, y: tip.y - r, z: tip.z, hue, size: 2.6 + height * 0.25, kind: 2, gain: 0.4 });
}

/** A pond with a ring of stones, lily pads, and a stand of bell flowers bowing over the water. */
export function bellPond(o: Dress, p: Place, radius: number, rng: Rng): void {
  o.glow.add(new CircleGeometry(radius, o.detail === 0 ? 10 : 16), { c: 0x1a8a9a, c2: C.cyan, gain: 0.8, fx: 3.4 }, xf(p, 0, 0.12, 0, 1, 1, 0.8, 0, -HALF_PI));
  o.glow.add(new TorusGeometry(radius * 0.96, 0.1, 3, o.detail === 0 ? 10 : 16), { c: C.water, gain: 1.3, fx: 1 }, xf(p, 0, 0.16, 0, 1, 1, 0.8, 0, -HALF_PI));
  const stones = o.detail === 0 ? 6 : 11;
  for (let k = 0; k < stones; k++) {
    const a = (k / stones) * Math.PI * 2 + rng.range(-0.15, 0.15);
    const s = rng.range(0.4, 0.75);
    o.lit.add(new IcosahedronGeometry(s, 0), { c: 0x3a3860, c2: 0x8a84b8, mottle: 0.2 }, xf(p, Math.cos(a) * (radius + 0.3), 0.15, Math.sin(a) * (radius * 0.8 + 0.3), 1, 0.65, 1, rng.range(0, 3)));
  }
  for (let k = 0; k < (o.detail === 0 ? 2 : 4); k++) {
    const a = k * 1.9 + 0.4;
    o.glow.add(new CircleGeometry(rng.range(0.45, 0.7), 7, 0.5, Math.PI * 1.75), { c: 0x2c8a4a, c2: C.green, gain: 0.95, fx: 0.5 }, xf(p, Math.cos(a) * radius * 0.5, 0.2, Math.sin(a) * radius * 0.4, 1, 1, 1, rng.range(0, 6), -HALF_PI));
  }
  const bells = o.detail === 0 ? 4 : 7;
  const hues = [C.amber, C.pink, C.violet];
  for (let k = 0; k < bells; k++) {
    const a = (k / bells) * Math.PI * 2 + 0.3;
    const q: Place = {
      pos: spot(p, Math.cos(a) * (radius + 0.9), 0, Math.sin(a) * (radius * 0.8 + 0.9)),
      up: p.up,
      // each bows in over the water
      right: { x: -(p.right.x * Math.cos(a) + p.fwd.x * Math.sin(a)), y: -(p.right.y * Math.cos(a) + p.fwd.y * Math.sin(a)), z: -(p.right.z * Math.cos(a) + p.fwd.z * Math.sin(a)) },
      fwd: p.fwd,
    };
    bell(o, q, rng.range(1.8, 3.1), hues[k % 3]!, 1, rng);
  }
}

/** Low growth for the inside of a bend, where nothing may stand tall: a moss cushion, two small bells, stones. */
export function vergeTuft(o: Dress, p: Place, towards: number, rng: Rng): void {
  o.glow.add(
    new SphereGeometry(1, o.detail === 2 ? 7 : 5, 2, 0, Math.PI * 2, 0, HALF_PI),
    { c: 0x0f4034, c2: C.mossGlow, gain: 0.9, fx: 0.6 },
    xf(p, 0, -0.05, 0, rng.range(1.1, 1.6), 0.4, rng.range(1.4, 2.2)),
  );
  const hues = [C.amber, C.pink, C.cyan, C.violet];
  for (let k = 0; k < (o.detail === 0 ? 1 : 2); k++) {
    const q: Place = { ...p, pos: spot(p, rng.range(-0.5, 0.5), 0, (k - 0.5) * 1.6) };
    bell(o, q, rng.range(1.2, 1.9), hues[Math.floor(rng.range(0, 3.99))]!, towards, rng);
  }
  for (let k = 0; k < (o.detail === 2 ? 2 : 1); k++) {
    const s = rng.range(0.25, 0.45);
    o.lit.add(new IcosahedronGeometry(s, 0), { c: 0x3a3860, c2: 0x8a84b8, mottle: 0.2 }, xf(p, rng.range(-1.2, 1.2), s * 0.4, rng.range(-2, 2), 1, 0.7, 1, rng.range(0, 3)));
  }
}

/** A stand of tall bell-trees: three great flowers of different heights, bowing towards the road. */
export function bellTrees(o: Dress, p: Place, towards: number, rng: Rng): void {
  const hues = [C.pink, C.amber, C.cyan];
  for (let k = 0; k < (o.detail === 0 ? 2 : 3); k++) {
    const q: Place = { ...p, pos: spot(p, k * 1.1 * -towards, 0, (k - 1) * 2.2 + rng.range(-0.4, 0.4)) };
    bell(o, q, 8.5 - k * 2.1 + rng.range(-0.5, 0.5), hues[(k + (towards > 0 ? 1 : 0)) % 3]!, towards, rng);
  }
  o.glow.add(new SphereGeometry(1, 7, 4), { c: 0x0f4034, c2: C.mossGlow, gain: 0.85, fx: 0.6 }, xf(p, 0, -0.1, 0, 2.2, 0.35, 3.2));
}
