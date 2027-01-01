/**
 * Shapes for the moving hazards, chosen by the feature's `look` string. Pure data (no Three.js):
 * each model is one small merged mesh with its shading baked into the vertex colours, drawn unlit
 * and instanced, so a whole intersection of hover-buses costs one draw call.
 *
 * Model space: +X right (the way a sweeper travels across the road), +Y up, -Z along the track.
 * Models are built for a collision radius of 1 and scaled by the feature's radius, so what is
 * drawn at road level stays inside the circle the simulation collides with.
 */
import { linear, type ThemePalette } from '../core/palette';
import { MeshBuilder, type MeshData, type V3 } from './meshBuilder';
import { NEON_GAIN, facing } from './ribbonGeometry';

export type SweeperLook = 'bus' | 'drone' | 'tail' | 'orb';

/** Maps the free-form `look` of a track feature to a shape we can draw; unknown looks get the orb. */
export function sweeperLook(look: string): SweeperLook {
  const name = look.toLowerCase();
  if (/drone|cargo|bot/.test(name)) return 'drone';
  if (/bus|traffic|truck|tram|\bcar\b/.test(name)) return 'bus';
  if (/tail|creature|tentacle|colossus/.test(name)) return 'tail';
  return 'orb';
}

export type PillarLook = 'stem' | 'post';

export function pillarLook(look: string): PillarLook {
  return /stem|mushroom|fung/i.test(look) ? 'stem' : 'post';
}

const LIGHT: V3 = [0.3, 0.82, 0.48];

function lit(color: V3, n: V3): [number, number, number] {
  const k = 0.42 + 0.68 * Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]);
  return [color[0] * k, color[1] * k, color[2] * k];
}

/** Accumulates one model; `glow` parts keep their colour, the rest is shaded by the face normal. */
class Model {
  private readonly b = new MeshBuilder();

  private quad(p0: V3, p1: V3, p2: V3, p3: V3, n: V3, color: V3, glow: boolean): void {
    facing(this.b, p0, p1, p2, p3, n, glow ? color : lit(color, n));
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: V3, glow = false): void {
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], color, glow);
    this.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0], color, glow);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], color, glow);
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0], color, glow);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1], color, glow);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], color, glow);
  }

  /** A faceted ball (or egg) around a centre. */
  blob(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, color: V3, glow = false, sides = 8, rings = 4): void {
    const at = (i: number, j: number): [number, number, number] => {
      const phi = (j / rings) * Math.PI;
      const th = (i / sides) * Math.PI * 2;
      return [cx + Math.sin(phi) * Math.cos(th) * rx, cy + Math.cos(phi) * ry, cz + Math.sin(phi) * Math.sin(th) * rz];
    };
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < sides; i++) {
        const phi = ((j + 0.5) / rings) * Math.PI;
        const th = ((i + 0.5) / sides) * Math.PI * 2;
        const n: V3 = [Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th)];
        this.quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), n, color, glow);
      }
    }
  }

  /** A flat disc facing up. */
  disc(cx: number, cy: number, cz: number, radius: number, color: V3, glow = true, sides = 8): void {
    for (let i = 0; i < sides; i += 2) {
      const p = (k: number): [number, number, number] => [cx + Math.cos(((i + k) / sides) * Math.PI * 2) * radius, cy, cz + Math.sin(((i + k) / sides) * Math.PI * 2) * radius];
      this.quad([cx, cy, cz], p(0), p(1), p(2), [0, 1, 0], color, glow);
    }
  }

  build(): MeshData {
    return this.b.build();
  }
}

/** A hover-bus seen side-on by the drivers it crosses in front of; its nose points to +X. */
function bus(pal: ThemePalette): MeshData {
  const m = new Model();
  const hull = linear(pal.hazard, 0.9);
  const roof = linear(pal.line, 0.75);
  const dark = linear(pal.body, 0.5);
  const glass = linear(pal.glowR, NEON_GAIN);
  const under = linear(pal.glowL, NEON_GAIN);
  m.box(-0.92, 0.92, 0.3, 0.98, -0.5, 0.5, hull);
  m.box(-0.86, 0.86, 0.98, 1.1, -0.44, 0.44, roof);
  m.box(-0.88, 0.88, 0.24, 0.3, -0.45, 0.45, dark);
  // a row of lit windows down each side and a windscreen at the nose
  for (const z of [-0.515, 0.495]) {
    for (let w = 0; w < 4; w++) m.box(-0.8 + w * 0.42, -0.8 + w * 0.42 + 0.32, 0.62, 0.88, z, z + 0.02, glass, true);
    m.box(-0.88, 0.88, 0.4, 0.47, z, z + 0.02, under, true);
  }
  m.box(0.92, 0.94, 0.58, 0.9, -0.42, 0.42, glass, true);
  for (const z of [-0.4, 0.26]) {
    m.box(0.92, 0.95, 0.36, 0.5, z, z + 0.14, [2.2, 2.1, 1.7], true);
    m.box(-0.95, -0.92, 0.36, 0.5, z, z + 0.14, [2.2, 0.15, 0.2], true);
  }
  // the hover glow on the road under it
  m.box(-0.8, 0.8, 0.08, 0.1, -0.4, 0.4, under, true);
  return m.build();
}

/** A cargo drone: a crate slung under four rotors, with a warning band round the crate. */
function drone(pal: ThemePalette): MeshData {
  const m = new Model();
  const crate = linear(pal.wall, 0.8);
  const frame = linear(pal.body, 0.8);
  const warn = linear(pal.hazard, NEON_GAIN);
  const rotor = linear(pal.glowL, NEON_GAIN);
  m.box(-0.55, 0.55, 0.22, 1.0, -0.55, 0.55, crate);
  for (const [x0, x1, z0, z1] of [[-0.57, 0.57, -0.57, -0.55], [-0.57, 0.57, 0.55, 0.57], [-0.57, -0.55, -0.57, 0.57], [0.55, 0.57, -0.57, 0.57]] as const) m.box(x0, x1, 0.5, 0.72, z0, z1, warn, true);
  m.box(-0.92, 0.92, 1.0, 1.1, -0.09, 0.09, frame);
  m.box(-0.09, 0.09, 1.0, 1.1, -0.92, 0.92, frame);
  for (const [x, z] of [[0.82, 0], [-0.82, 0], [0, 0.82], [0, -0.82]] as const) m.disc(x, 1.16, z, 0.3, rotor);
  m.box(-0.1, 0.1, 1.1, 1.3, -0.1, 0.1, warn, true);
  m.disc(0, 0.06, 0, 0.8, warn);
  return m.build();
}

/**
 * The end of a colossal creature's tail: a spiked club dragging across the road, with the tail
 * itself arching up and away to +X, high enough that only the club is in anyone's way.
 */
function tail(pal: ThemePalette): MeshData {
  const m = new Model();
  const hide = linear(pal.wall, 0.95);
  const belly = linear(pal.glowR, 0.7);
  const spot = linear(pal.hazard, NEON_GAIN);
  m.blob(0, 0.86, 0, 0.96, 0.84, 0.96, hide, false, 10, 5);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    m.blob(Math.cos(a) * 0.82, 0.9 + 0.35 * Math.sin(i * 2.1), Math.sin(a) * 0.82, 0.2, 0.2, 0.2, spot, true, 6, 3);
  }
  m.blob(0, 1.62, 0, 0.22, 0.22, 0.22, spot, true, 6, 3);
  const spine: readonly (readonly [number, number, number])[] = [
    [0.75, 1.75, 0.5],
    [1.45, 2.45, 0.58],
    [2.3, 2.95, 0.66],
    [3.3, 3.2, 0.76],
    [4.4, 3.15, 0.86],
    [5.5, 2.8, 0.98],
    [6.6, 2.2, 1.1],
  ];
  spine.forEach(([x, y, r], i) => m.blob(x, y, 0, r * 1.15, r, r, i % 2 === 0 ? hide : belly, false, 8, 4));
  return m.build();
}

function orb(pal: ThemePalette): MeshData {
  const m = new Model();
  m.blob(0, 0.95, 0, 0.95, 0.8, 0.95, linear(pal.hazard, 0.9));
  m.box(-1.0, 1.0, 0.88, 1.0, -0.06, 0.06, linear(pal.line, NEON_GAIN), true);
  m.box(-0.06, 0.06, 0.88, 1.0, -1.0, 1.0, linear(pal.line, NEON_GAIN), true);
  return m.build();
}

export function buildSweeperModel(look: SweeperLook, pal: ThemePalette): MeshData {
  switch (look) {
    case 'bus':
      return bus(pal);
    case 'drone':
      return drone(pal);
    case 'tail':
      return tail(pal);
    case 'orb':
      return orb(pal);
  }
}

/**
 * RGBA pixels of a square warning-stripe tile (diagonal bands of `a` and `b`), for the doors of
 * gates. Generated so no image file is needed.
 */
export function stripeTile(size: number, a: V3, b: V3): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = Math.floor(((x + y) / size) * 2) % 2 === 0 ? a : b;
      const i = (y * size + x) * 4;
      data[i] = Math.round(Math.min(1, c[0]) * 255);
      data[i + 1] = Math.round(Math.min(1, c[1]) * 255);
      data[i + 2] = Math.round(Math.min(1, c[2]) * 255);
      data[i + 3] = 255;
    }
  }
  return data;
}
