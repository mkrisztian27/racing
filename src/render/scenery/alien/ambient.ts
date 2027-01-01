/**
 * Sky objects and everything that moves in the air: moons and a ringed planet, fireflies, ground
 * mist, steam, and the scrolling water of the fall and the river.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  DoubleSide,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Points,
  PointsMaterial,
  RingGeometry,
  SphereGeometry,
  Vector3,
  type DataTexture,
} from 'three';
import type { Rng } from '@/core/rng';
import type { TrackRuntime } from '@/core/track';
import { scatterAlongRoad } from '../common/placement';
import { Batch, C, GLOW, dataTexture, lin, makeNoise, painted, placeMatrix, type Place } from './kit';

/** Distance of the sky objects from the camera: inside the star dome (900 m) and the far plane. */
const SKY_R = 820;

/** Two moons and a ringed planet, merged into one mesh that stays centred on the camera. */
export function buildSkyObjects(): Mesh {
  const b = new Batch();
  const at = (azimuth: number, elevation: number): Vector3 =>
    new Vector3(
      Math.sin(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      -Math.cos(azimuth) * Math.cos(elevation),
    ).multiplyScalar(SKY_R);
  const body = (dir: Vector3, radius: number, c: number, c2: number, gain: number): void => {
    b.add(
      new SphereGeometry(radius, 18, 12),
      { c, c2, gain, facet: 0.8 },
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
      new SphereGeometry(r, 8, 6),
      { c: 0x6fa8a8, c2: 0x8fc8c4, gain: 0.95 },
      new Matrix4().makeTranslation(q.x, q.y, q.z),
    );
  }
  // a small pink moon in the west, over the bridge and the climb
  body(at(-1.75, 0.3), 36, 0xc060a0, 0xffc8ec, 1.0);
  // the ringed planet, low in the south-east over the valley
  const planet = at(2.2, 0.27);
  body(planet, 130, 0x4a2a90, 0x4fe0d0, 0.85);
  const tilt = new Matrix4().makeRotationZ(0.45).multiply(new Matrix4().makeRotationX(1.25));
  b.add(
    new RingGeometry(165, 215, 40, 1),
    { c: 0xd8a8ff, gain: 0.8 },
    new Matrix4().makeTranslation(planet.x, planet.y, planet.z).multiply(tilt),
  );
  b.add(
    new RingGeometry(225, 262, 40, 1),
    { c: 0x7fe8d8, gain: 0.55 },
    new Matrix4().makeTranslation(planet.x, planet.y, planet.z).multiply(tilt),
  );
  const material = new MeshBasicMaterial({
    vertexColors: true,
    fog: false,
    toneMapped: false,
    side: DoubleSide,
  });
  const mesh = b.mesh(material, 'skyObjects')!;
  // drawn right after the star dome and before the world, which then covers it where it should
  mesh.renderOrder = -9;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = true;
  return mesh;
}

export interface Fireflies {
  points: Points;
  update(time: number): void;
}

/** Drifting motes beside the road: each one wanders around its own spot. */
export function buildFireflies(
  track: TrackRuntime,
  rng: Rng,
  count: number,
  ground: (x: number, z: number) => number,
): Fireflies {
  const spots = scatterAlongRoad(track, rng, {
    spacing: Math.max(1.2, (track.length * 2.2) / count),
    minOffset: 2.5,
    maxOffset: 26,
    margin: 2.5,
  });
  const n = Math.min(count, spots.length);
  const base = new Float32Array(n * 3);
  const phase = new Float32Array(n * 3);
  const position = new Float32Array(n * 3);
  const color = new Float32Array(n * 3);
  const hues = [C.green, C.green, C.cyan, C.pink, C.amber];
  const rgb: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const s = spots[i]!;
    const lift = rng.range(0.8, 9);
    const land = ground(s.pos.x, s.pos.z);
    base[i * 3] = s.pos.x + s.up.x * lift;
    base[i * 3 + 1] = Math.max(land + 0.8, s.pos.y + s.up.y * lift - 1.5);
    base[i * 3 + 2] = s.pos.z + s.up.z * lift;
    phase[i * 3] = rng.range(0, 6.28);
    phase[i * 3 + 1] = rng.range(0, 6.28);
    phase[i * 3 + 2] = rng.range(0.25, 0.8);
    lin(rng.pick(hues), GLOW * rng.range(0.6, 1), rgb);
    color.set(rgb, i * 3);
  }
  position.set(base);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('color', new BufferAttribute(color, 3));
  const dot = dataTexture(32, 32, (u, v) => {
    const r = Math.hypot(u - 0.5, v - 0.5) * 2;
    const a = Math.max(0, 1 - r);
    return [1, 1, 1, a * a];
  });
  const material = new PointsMaterial({
    size: 0.7,
    map: dot,
    vertexColors: true,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    sizeAttenuation: true,
  });
  const points = new Points(geometry, material);
  points.name = 'fireflies';
  points.frustumCulled = false;
  const attr = geometry.getAttribute('position') as BufferAttribute;
  return {
    points,
    update(time) {
      for (let i = 0; i < n; i++) {
        const i3 = i * 3;
        const f = phase[i3 + 2]!;
        position[i3] = base[i3]! + Math.sin(time * f + phase[i3]!) * 1.4;
        position[i3 + 1] = base[i3 + 1]! + Math.sin(time * f * 1.7 + phase[i3 + 1]!) * 0.7;
        position[i3 + 2] = base[i3 + 2]! + Math.cos(time * f * 0.8 + phase[i3 + 1]!) * 1.4;
      }
      attr.needsUpdate = true;
    },
  };
}

/** Additive, unlit, vertex-coloured: black is invisible, so shapes fade out through their colours. */
export function vapourMaterial(): MeshBasicMaterial {
  return new MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    side: DoubleSide,
    fog: false,
  });
}

/** Low mist: soft discs lying just above the ground, bright in the middle and gone at the rim. */
export function buildMist(
  places: ReadonlyArray<{ place: Place; radius: number; hue: number }>,
  material: MeshBasicMaterial,
): InstancedMesh | null {
  if (places.length === 0) return null;
  const g = new CircleGeometry(1, 14);
  g.rotateX(-Math.PI / 2);
  g.deleteAttribute('uv');
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getZ(i));
    const v = r < 0.5 ? 0.16 : 0;
    colors.set([v, v, v], i * 3);
  }
  g.setAttribute('color', new BufferAttribute(colors, 3));
  const mesh = new InstancedMesh(g, material, places.length);
  mesh.name = 'mist';
  mesh.frustumCulled = false;
  const m = new Matrix4();
  const s = new Matrix4();
  places.forEach((p, i) => {
    placeMatrix(p.place, m).multiply(s.makeScale(p.radius, 1, p.radius));
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, new Color(p.hue));
  });
  return mesh;
}

export interface Steam {
  mesh: InstancedMesh;
  update(time: number): void;
}

/** Wisps of steam: each rises from its vent, widens and fades, over and over. */
export function buildSteam(
  vents: ReadonlyArray<{ place: Place; size: number; period: number; phase: number }>,
  material: MeshBasicMaterial,
): Steam | null {
  if (vents.length === 0) return null;
  const PER = 3;
  // a cone standing on its point, bright at the bottom and fading to nothing at the top
  const g = painted(
    new ConeGeometry(1, 1, 7, 2, true),
    { c: 0xffffff, c2: 0x000000, gain: 0.5 },
    new Matrix4().makeRotationX(Math.PI).setPosition(0, 0.5, 0),
  );
  const pos = g.getAttribute('position');
  const col = g.getAttribute('color') as BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const v = 0.13 * (1 - pos.getY(i)) * Math.min(1, pos.getY(i) * 4);
    col.setXYZ(i, v, v, v);
  }
  const mesh = new InstancedMesh(g, material, vents.length * PER);
  mesh.name = 'steam';
  mesh.frustumCulled = false;
  const base = vents.map((v) => placeMatrix(v.place, new Matrix4()));
  const m = new Matrix4();
  const local = new Matrix4();
  const tint = new Color();
  const hue = new Color(C.water);
  const update = (time: number): void => {
    for (let v = 0; v < vents.length; v++) {
      const vent = vents[v]!;
      for (let j = 0; j < PER; j++) {
        const t = (((time / vent.period + vent.phase + j / PER) % 1) + 1) % 1;
        const w = vent.size * (0.35 + 0.9 * t);
        local.makeScale(w, vent.size * (2 + 6 * t), w);
        local.elements[13] = vent.size * 5 * t;
        local.elements[12] = Math.sin(time * 0.6 + v + j * 2.1) * 0.5 * t * vent.size;
        m.multiplyMatrices(base[v]!, local);
        mesh.setMatrixAt(v * PER + j, m);
        const fade = Math.sin(Math.PI * t);
        mesh.setColorAt(v * PER + j, tint.copy(hue).multiplyScalar(fade * 0.9));
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };
  update(0);
  return { mesh, update };
}

/** Streaks for falling and flowing water, tiling in both directions. */
export function waterTexture(seed: number, deep = false): DataTexture {
  const noise = makeNoise(seed);
  return dataTexture(
    64,
    128,
    (u, v) => {
      // tall streaks: noise stretched along v, wrapped so the tile repeats without a seam
      const a = noise(u * 12, v * 1.5) * (1 - v) + noise(u * 12, (v - 1) * 1.5) * v;
      const b = noise(u * 27 + 9, v * 5) * (1 - v) + noise(u * 27 + 9, (v - 1) * 5) * v;
      const k = Math.min(1, Math.max(0, a * 0.8 + b * 0.6 - 0.45) * 2.2);
      // teal water with white threads; never fully clear, so the sheet holds together
      // a river seen from the bridge is mostly dark water with glowing currents
      if (deep) return [0.02 + 0.5 * k * k, 0.22 + 0.78 * k, 0.26 + 0.7 * k, 1];
      return [0.25 + 0.75 * k, 0.75 + 0.25 * k, 0.8 + 0.2 * k, 0.5 + 0.5 * k];
    },
    true,
  );
}

/** A flat sheet with uvs in metres / `tile`, in a place's frame: falls (d × h) or rivers (d × a). */
export function sheet(
  place: Place,
  d0: number,
  d1: number,
  v0: number,
  v1: number,
  upright: boolean,
  tile: number,
): BufferGeometry {
  const g = new BufferGeometry();
  const P = (d: number, v: number): number[] => {
    const h = upright ? v : 0;
    const a = upright ? 0 : v;
    return [
      place.pos.x + place.right.x * d + place.up.x * h + place.fwd.x * a,
      place.pos.y + place.right.y * d + place.up.y * h + place.fwd.y * a,
      place.pos.z + place.right.z * d + place.up.z * h + place.fwd.z * a,
    ];
  };
  g.setAttribute(
    'position',
    new BufferAttribute(
      Float32Array.from([...P(d0, v0), ...P(d1, v0), ...P(d1, v1), ...P(d0, v0), ...P(d1, v1), ...P(d0, v1)]),
      3,
    ),
  );
  const uv = (d: number, v: number): number[] => [d / tile, v / (tile * 2)];
  g.setAttribute(
    'uv',
    new BufferAttribute(
      Float32Array.from([
        ...uv(d0, v0),
        ...uv(d1, v0),
        ...uv(d1, v1),
        ...uv(d0, v0),
        ...uv(d1, v1),
        ...uv(d0, v1),
      ]),
      2,
    ),
  );
  return g;
}
