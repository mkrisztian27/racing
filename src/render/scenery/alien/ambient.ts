/**
 * Sky objects and everything that moves in the air: moons, the ringed planet and a meteor; motes
 * (fireflies, spores, pollen, seed clouds, halos); vapour (ground fog, steam, light shafts, breath,
 * a rainbow); and the sheets the water shaders are drawn on. All of it is animated in the shaders.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Matrix4,
  Mesh,
  Points,
  RingGeometry,
  SphereGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Rng } from '@/core/rng';
import type { TrackRuntime } from '@/core/track';
import { scatterAlongRoad } from '../common/placement';
import { Batch, C, GLOW, lin, type Place } from './kit';
import { bufferSize, type ShaderKit } from './shaders';

/** Distance of the sky objects from the camera: inside the star dome (900 m) and the far plane. */
const SKY_R = 820;

/** Moons, a ringed planet and a meteor, merged into one mesh that stays centred on the camera. */
export function buildSkyObjects(kit: ShaderKit, detail: number): Mesh {
  const b = new Batch();
  const at = (azimuth: number, elevation: number): Vector3 =>
    new Vector3(
      Math.sin(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      -Math.cos(azimuth) * Math.cos(elevation),
    ).multiplyScalar(SKY_R);
  const round = [14, 18, 22][detail]!;
  const body = (dir: Vector3, radius: number, c: number, c2: number, gain: number, kind = 0): void => {
    b.add(
      new SphereGeometry(radius, round, Math.round(round * 0.65)),
      { c, c2, gain, facet: kind === 1 ? 0 : 0.8, wind: kind },
      new Matrix4().makeTranslation(dir.x, dir.y, dir.z).multiply(new Matrix4().makeRotationZ(0.4)),
    );
  };
  // the big pale moon hangs north, ahead of the start straight
  const moon = at(-0.35, 0.42);
  body(moon, 95, 0x9fd8d0, 0xf2fff4, 1.0);
  const toCamera = moon.clone().normalize().negate();
  const east = new Vector3(0, 1, 0).cross(toCamera).normalize();
  const north = toCamera.clone().cross(east);
  for (const [dx, dy, r] of [
    [-0.32, 0.22, 17],
    [0.3, -0.2, 12],
    [0.08, 0.45, 9],
    [-0.12, -0.45, 14],
  ] as const) {
    // craters: shallow domes let into the face that looks at the track
    const n = toCamera.clone().addScaledVector(east, dx).addScaledVector(north, dy).normalize();
    const q = moon.clone().addScaledVector(n, 95 - r * 0.72);
    b.add(
      new SphereGeometry(r, detail === 0 ? 6 : 10, detail === 0 ? 4 : 7),
      { c: 0x6fa8a8, c2: 0x8fc8c4, gain: 0.95 },
      new Matrix4().makeTranslation(q.x, q.y, q.z),
    );
  }
  // two small moons: pink in the west over the bridge and the climb, amber high in the east
  body(at(-1.75, 0.3), 36, 0xc060a0, 0xffc8ec, 1.0);
  body(at(1.1, 0.62), 20, 0xc08a40, 0xffe8b0, 1.0);
  // the ringed planet, low in the south-east over the valley
  const planet = at(2.2, 0.27);
  body(planet, 130, 0x5a3aa8, 0x6ff0e0, 0.9, 1);
  kit.planet.value.copy(planet);
  kit.planetRadius.value = 130;
  const tilt = new Matrix4().makeRotationZ(0.45).multiply(new Matrix4().makeRotationX(1.25));
  const ring = new Matrix4().makeTranslation(planet.x, planet.y, planet.z).multiply(tilt);
  b.add(new RingGeometry(160, 216, 56, 1), { c: 0xd8a8ff, gain: 0.85, wind: 2 }, ring);
  b.add(new RingGeometry(224, 264, 56, 1), { c: 0x7fe8d8, gain: 0.6, wind: 2 }, ring);
  // the meteor: a bright needle high in the north-east; the shader flies it and hides it
  const start = at(0.9, 0.75);
  b.add(
    new SphereGeometry(1, 6, 4),
    { c: 0xffffff, c2: 0xbfffe8, gain: GLOW * 1.3, wind: 3 },
    new Matrix4()
      .makeTranslation(start.x, start.y, start.z)
      .multiply(new Matrix4().lookAt(new Vector3(), new Vector3(-260, -120, 90), new Vector3(0, 1, 0)))
      .multiply(new Matrix4().makeScale(1.6, 1.6, 34)),
  );
  const mesh = b.mesh(kit.sky, 'skyObjects')!;
  // drawn right after the star dome and before the world, which then covers it where it should
  mesh.renderOrder = -9;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = true;
  return mesh;
}

export interface MoteSpec {
  x: number;
  y: number;
  z: number;
  hue: number;
  /** World size in metres. */
  size: number;
  /** 0 wander (firefly, pollen), 1 drift with the wind (spores, seed clouds), 2 still (halo). */
  kind: number;
  gain?: number;
}

/**
 * Every point sprite of the world in one draw call: fireflies close to the road, bigger and
 * slower lights in the middle distance, spores and seed clouds far out, plus whatever the set
 * pieces ask for (pollen in light shafts, fireflies round the bridge, halos on Low).
 */
export function buildMotes(
  track: TrackRuntime,
  rng: Rng,
  count: number,
  ground: (x: number, z: number) => number,
  extra: readonly MoteSpec[],
  kit: ShaderKit,
): Points {
  const specs: MoteSpec[] = [];
  const hues = [C.green, C.green, C.cyan, C.pink, C.amber];
  const layer = (n: number, minOffset: number, maxOffset: number, lift: [number, number], size: [number, number], kind: number): void => {
    const spots = scatterAlongRoad(track, rng, {
      spacing: Math.max(1.2, (track.length * 2.2) / n),
      minOffset,
      maxOffset,
      margin: 2.5,
    });
    for (let i = 0; i < Math.min(n, spots.length); i++) {
      const s = spots[i]!;
      const up = rng.range(lift[0], lift[1]);
      const land = ground(s.pos.x, s.pos.z);
      specs.push({
        x: s.pos.x + s.up.x * up,
        y: Math.max(land + 0.8, s.pos.y + s.up.y * up - 1.5),
        z: s.pos.z + s.up.z * up,
        hue: rng.pick(hues),
        size: rng.range(size[0], size[1]),
        kind,
        gain: rng.range(0.6, 1),
      });
    }
  };
  layer(Math.round(count * 0.5), 2.5, 24, [0.8, 9], [0.45, 0.8], 0);
  layer(Math.round(count * 0.3), 26, 70, [3, 22], [0.9, 1.6], 0);
  layer(Math.round(count * 0.2), 50, 160, [25, 80], [2.2, 4.5], 1);
  specs.push(...extra);

  const n = specs.length;
  const position = new Float32Array(n * 3);
  const color = new Float32Array(n * 3);
  const mote = new Float32Array(n * 4);
  const rgb: [number, number, number] = [0, 0, 0];
  specs.forEach((s, i) => {
    position.set([s.x, s.y, s.z], i * 3);
    lin(s.hue, GLOW * (s.gain ?? 1), rgb);
    color.set(rgb, i * 3);
    mote.set([rng.range(0, 6.28), rng.range(0.25, 0.8), s.size, s.kind], i * 4);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('color', new BufferAttribute(color, 3));
  geometry.setAttribute('aMote', new BufferAttribute(mote, 4));
  const points = new Points(geometry, kit.motes);
  points.name = 'fireflies';
  points.frustumCulled = false;
  points.matrixAutoUpdate = false;
  // sprites are sized in metres: the shader needs the height of the picture in pixels
  points.onBeforeRender = (renderer) => {
    kit.pixels.value = renderer.getDrawingBufferSize(bufferSize).y * 0.5;
  };
  return points;
}

/** Vapour is merged into one mesh: soft additive cards and cones that never write depth. */
export class Vapour {
  private parts: BufferGeometry[] = [];
  /** Layers requested so far, for the budget of see-through surfaces. */
  count = 0;

  private push(g: BufferGeometry, hue: number, strength: number, volume: number, phase: number): void {
    const n = g.getAttribute('position').count;
    const rgb = lin(hue, strength);
    const col = new Float32Array(n * 3);
    const fx = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      col.set(rgb, i * 3);
      fx[i * 2] = volume;
      fx[i * 2 + 1] = phase;
    }
    g.setAttribute('color', new BufferAttribute(col, 3));
    g.setAttribute('aFx', new BufferAttribute(fx, 2));
    g.computeVertexNormals();
    this.parts.push(g);
    this.count++;
  }

  /** A flat card lying in the place's ground plane (or standing, with `upright`), soft at the rim. */
  card(p: Place, width: number, length: number, hue: number, strength: number, upright = false): void {
    const g = new BufferGeometry();
    const P = (u: number, v: number): number[] => {
      const d = (u - 0.5) * width;
      const a = upright ? 0 : (v - 0.5) * length;
      const h = upright ? v * length : 0;
      return [
        p.pos.x + p.right.x * d + p.fwd.x * a + p.up.x * h,
        p.pos.y + p.right.y * d + p.fwd.y * a + p.up.y * h,
        p.pos.z + p.right.z * d + p.fwd.z * a + p.up.z * h,
      ];
    };
    const quad: Array<[number, number]> = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
      [1, 1],
      [0, 1],
    ];
    g.setAttribute('position', new BufferAttribute(Float32Array.from(quad.flatMap(([u, v]) => P(u, v))), 3));
    // v runs 0.2..0.6 so the mask is whole across the card and fades to both ends
    g.setAttribute('uv', new BufferAttribute(Float32Array.from(quad.flatMap(([u, v]) => [u, v])), 2));
    this.push(g, hue, strength, 0, (p.pos.x + p.pos.z) * 0.13);
  }

  /** A cone of light or steam from `p` along its up axis: seen through its sides, soft at the edges. */
  cone(p: Place, r0: number, r1: number, height: number, hue: number, strength: number, sides = 8): void {
    const pos: number[] = [];
    const uv: number[] = [];
    const ring = (k: number, r: number, h: number): number[] => {
      const a = (k / sides) * Math.PI * 2;
      const d = Math.cos(a) * r;
      const f = Math.sin(a) * r;
      return [
        p.pos.x + p.right.x * d + p.fwd.x * f + p.up.x * h,
        p.pos.y + p.right.y * d + p.fwd.y * f + p.up.y * h,
        p.pos.z + p.right.z * d + p.fwd.z * f + p.up.z * h,
      ];
    };
    for (let k = 0; k < sides; k++) {
      const a = ring(k, r0, 0);
      const b = ring(k + 1, r0, 0);
      const c = ring(k + 1, r1, height);
      const d = ring(k, r1, height);
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      uv.push(0.5, 0, 0.5, 0, 0.5, 1, 0.5, 0, 0.5, 1, 0.5, 1);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
    g.setAttribute('uv', new BufferAttribute(Float32Array.from(uv), 2));
    this.push(g, hue, strength, 1, (p.pos.x - p.pos.z) * 0.21);
  }

  mesh(kit: ShaderKit): Mesh | null {
    if (this.parts.length === 0) return null;
    const merged = mergeGeometries(this.parts, false)!;
    for (const part of this.parts) part.dispose();
    this.parts = [];
    const mesh = new Mesh(merged, kit.vapour);
    mesh.name = 'vapour';
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    // light, not matter: it is driven through
    mesh.userData.ignoreRoadCheck = true;
    mesh.renderOrder = 5;
    return mesh;
  }
}

/**
 * A sheet for the water shaders in a place's frame. Upright (a fall): uv = metres across and up,
 * colour = (height along the fall 0..1, opacity). Flat (a river): uv = metres across and along.
 */
export function sheet(
  place: Place,
  d0: number,
  d1: number,
  v0: number,
  v1: number,
  upright: boolean,
  opacity = 1,
): BufferGeometry {
  const rows = upright ? 4 : 1;
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const P = (d: number, v: number): void => {
    const h = upright ? v : 0;
    const a = upright ? 0 : v;
    pos.push(
      place.pos.x + place.right.x * d + place.up.x * h + place.fwd.x * a,
      place.pos.y + place.right.y * d + place.up.y * h + place.fwd.y * a,
      place.pos.z + place.right.z * d + place.up.z * h + place.fwd.z * a,
    );
    uv.push(d, v);
    col.push((v - v0) / (v1 - v0), opacity, 0);
  };
  for (let r = 0; r < rows; r++) {
    const a = v0 + ((v1 - v0) * r) / rows;
    const b = v0 + ((v1 - v0) * (r + 1)) / rows;
    P(d0, a);
    P(d1, a);
    P(d1, b);
    P(d0, a);
    P(d1, b);
    P(d0, b);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
  g.setAttribute('uv', new BufferAttribute(Float32Array.from(uv), 2));
  g.setAttribute('color', new BufferAttribute(Float32Array.from(col), 3));
  g.computeVertexNormals();
  return g;
}

/** Joins sheets into one geometry (one material, one draw call). Consumes them. */
export function mergeSheets(sheets: BufferGeometry[]): BufferGeometry {
  if (sheets.length === 1) return sheets[0]!;
  const merged = mergeGeometries(sheets, false)!;
  for (const s of sheets) s.dispose();
  return merged;
}

/** A pale wash of colour in the spray: three thin arcs standing in the mist. */
export function rainbow(v: Vapour, p: Place, radius: number): void {
  const bands: ReadonlyArray<readonly [number, number]> = [
    [0xff6a8a, 0],
    [0xffe07a, 1],
    [0x7affc0, 2],
    [0x8a9aff, 3],
  ];
  for (const [hue, k] of bands) {
    const r = radius * (1 - k * 0.045);
    for (let j = 0; j < 6; j++) {
      const a0 = 0.5 + (j / 6) * 2.1;
      const q: Place = {
        pos: {
          x: p.pos.x + p.right.x * Math.cos(a0 + 0.175) * r + p.up.x * Math.sin(a0 + 0.175) * r,
          y: p.pos.y + p.right.y * Math.cos(a0 + 0.175) * r + p.up.y * Math.sin(a0 + 0.175) * r,
          z: p.pos.z + p.right.z * Math.cos(a0 + 0.175) * r + p.up.z * Math.sin(a0 + 0.175) * r,
        },
        // the card's width runs along the radius, its length along the arc
        right: {
          x: p.right.x * Math.cos(a0 + 0.175) + p.up.x * Math.sin(a0 + 0.175),
          y: p.right.y * Math.cos(a0 + 0.175) + p.up.y * Math.sin(a0 + 0.175),
          z: p.right.z * Math.cos(a0 + 0.175) + p.up.z * Math.sin(a0 + 0.175),
        },
        fwd: {
          x: -p.right.x * Math.sin(a0 + 0.175) + p.up.x * Math.cos(a0 + 0.175),
          y: -p.right.y * Math.sin(a0 + 0.175) + p.up.y * Math.cos(a0 + 0.175),
          z: -p.right.z * Math.sin(a0 + 0.175) + p.up.z * Math.cos(a0 + 0.175),
        },
        up: p.fwd,
      };
      v.card(q, radius * 0.09, r * 0.62, hue, 0.11);
    }
  }
  v.count -= bands.length * 6 - 1;
}
