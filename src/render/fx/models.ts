/**
 * The solid bodies of the item entities: chunky toy-like models sculpted from rounded primitives,
 * one instanced mesh per kind, all sharing ONE toon material.
 *
 * Each model has a dominant colour, a secondary, a dark neutral for mechanical parts and one
 * glowing accent. A gradient and ambient occlusion are baked into the vertex colours (sculpt.ts);
 * the shader adds a soft three-band ramp, a fresnel rim and a hard highlight on glossy parts, all
 * against a light fixed to the CAMERA (whose up follows the road), so a body looks the same on a
 * floor, a wall or a ceiling and needs no scene lights. Glowing parts are unlit and brighter than
 * 1, so the bloom pass picks them up where there is one.
 *
 * Model space matches the karts: +Y up, -Z forward, +X right.
 */
import {
  type BufferGeometry,
  CapsuleGeometry,
  DynamicDrawUsage,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  OctahedronGeometry,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { at, deform, lathe, Sculpt, slab, spike, type Surface } from './sculpt';

/** Unlit neon is drawn this much brighter than its colour (the track's NEON_GAIN). */
export const GLOW_GAIN = 1.7;

const TAU = Math.PI * 2;
const HALF = Math.PI / 2;

/** 0 = fewer segments (Low quality), 1 = full. */
export type Detail = 0 | 1;

const AXIS_Y = new Vector3(0, 1, 0);
const AXIS_Z = new Vector3(0, 0, 1);

/** A matrix that stands a part's own +Y (or +Z) along `dir`, `dist` from the origin. */
function aim(dir: Vector3, dist: number, axis: Vector3 = AXIS_Y, scale = 1, twist = 0): Matrix4 {
  const d = dir.clone().normalize();
  const q = new Quaternion().setFromUnitVectors(axis, d);
  if (twist !== 0) q.multiply(new Quaternion().setFromAxisAngle(axis, twist));
  return new Matrix4().compose(d.clone().multiplyScalar(dist), q, new Vector3(scale, scale, scale));
}

/** A direction from an azimuth about +Y (0 = +X, 90° = +Z) and an elevation above the equator. */
function polar(azimuth: number, elevation: number): Vector3 {
  const c = Math.cos(elevation);
  return new Vector3(Math.cos(azimuth) * c, Math.sin(elevation), Math.sin(azimuth) * c);
}

/**
 * Grav Mine: a violet orb split by a glowing core band, ringed with pale spikes, with a beacon on
 * top, a projector dish underneath and a pair of slanted, angry eyes.
 */
function mineGeometry(detail: Detail): BufferGeometry {
  const BODY: Surface = { color: 0x7a4ce6, gloss: 0.7 };
  const TRIM: Surface = { color: 0x4f2fb0, gloss: 0.4, inset: true, occludes: false };
  const PALE: Surface = { color: 0xf1ddff, gloss: 1 };
  const DARK: Surface = { color: 0x251b42, gloss: 0.25 };
  const GLOW: Surface = { color: 0xc77dff, glow: 1 };
  const R = 0.6;
  const around = detail ? 16 : 10;
  const rows = detail ? 4 : 3;
  const s = new Sculpt();

  const open = Math.PI * 0.43;
  s.add(new SphereGeometry(R, around, rows, 0, TAU, 0, open), BODY);
  s.add(new SphereGeometry(R, around, rows, 0, TAU, Math.PI - open, open), BODY);
  s.add(new SphereGeometry(R * 0.9, around, detail ? 2 : 1, 0, TAU, Math.PI * 0.39, Math.PI * 0.22), GLOW);
  // A rolled lip on each half of the shell.
  const rimR = R * Math.sin(open);
  const rimY = R * Math.cos(open);
  const lip: [number, number][] = detail
    ? [
        [rimR - 0.01, -0.05],
        [rimR + 0.045, 0],
        [rimR - 0.01, 0.05],
      ]
    : [
        [rimR + 0.03, -0.04],
        [rimR + 0.03, 0.04],
      ];
  s.add(lathe(lip, around), TRIM, at(0, rimY + 0.02, 0));
  s.add(lathe(lip, around), TRIM, at(0, -rimY - 0.02, 0));

  // Eight spikes: four leaning up, four leaning down, staggered; each sits in a collar.
  for (let i = 0; i < 8; i++) {
    const upper = i % 2 === 0;
    const dir = polar((i / 8) * TAU + TAU / 8, upper ? 0.66 : -0.6);
    s.add(spike(0.15, upper ? 0.52 : 0.44, 5, detail ? 4 : 3), PALE, aim(dir, R * 0.93));
    if (detail)
      s.add(
        lathe(
          [
            [0.2, -0.03],
            [0.215, 0.035],
            [0.16, 0.08],
          ],
          5,
        ),
        TRIM,
        aim(dir, R * 0.95),
      );
  }

  // Beacon: a stubby mast and a glowing ball (the painter blinks a light on it).
  s.add(
    lathe(
      detail
        ? [
            [0.21, 0],
            [0.18, 0.08],
            [0.06, 0.14],
            [0.045, 0.3],
            [0, 0.31],
          ]
        : [
            [0.2, 0],
            [0.06, 0.13],
            [0.045, 0.3],
          ],
      detail ? 7 : 5,
    ),
    DARK,
    at(0, R * 0.96, 0),
  );
  s.add(new SphereGeometry(0.095, detail ? 7 : 5, detail ? 4 : 3), GLOW, at(0, R + 0.36, 0));

  // Projector dish underneath: it is what throws the warning ring on the road.
  s.add(
    lathe(
      [
        [0.27, 0],
        [0.25, 0.09],
        [0.15, 0.17],
        [0, 0.18],
      ],
      detail ? 8 : 5,
    ),
    DARK,
    at(0, -R * 0.95, 0, Math.PI),
  );
  s.add(new SphereGeometry(0.13, 6, 3), GLOW, at(0, -R - 0.13, 0, 0, 0, 0, 1, 0.45, 1));

  // Eyes on the front (-Z), between two of the upper spikes: slanted slits under heavy brows.
  for (let side = -1; side <= 1; side += 2) {
    const dir = polar(-HALF + side * 0.4, 0.2);
    const eye = aim(dir, R * 0.985, AXIS_Z, 1, side * -0.5).multiply(
      new Matrix4().makeScale(0.15, 0.085, 0.05),
    );
    s.add(new SphereGeometry(1, detail ? 7 : 5, 3), GLOW, eye);
    if (detail) {
      const brow = aim(polar(-HALF + side * 0.4, 0.4), R * 1.0, AXIS_Z, 1, side * -0.5 + HALF);
      s.add(new CapsuleGeometry(0.045, 0.24, 1, 5), DARK, brow);
    }
  }

  // Rivets round the crown.
  if (detail) {
    for (let i = 0; i < 4; i++)
      s.add(
        new OctahedronGeometry(0.05),
        { ...PALE, occludes: false, inset: true, crease: 80 },
        aim(polar((i / 4) * TAU, 1.08), R),
      );
  }
  return s.build();
}

/**
 * Seeker: a fat little rocket with one big glowing eye under an angry lid, three swept fins, two
 * thruster pods and a main nozzle.
 */
function seekerGeometry(detail: Detail): BufferGeometry {
  const BODY: Surface = { color: 0xff4d6d, gloss: 0.85 };
  const LID: Surface = { color: 0xc92a52, gloss: 0.6 };
  const PALE: Surface = { color: 0xfff1e4, gloss: 1 };
  const DARK: Surface = { color: 0x2b2240, gloss: 0.3 };
  const GLOW: Surface = { color: 0xffd23f, glow: 1 };
  const around = detail ? 12 : 8;
  const s = new Sculpt();
  // Lathes are built along +Y and laid forward (+Y → -Z).
  const FORWARD = at(0, 0, 0, -HALF);

  s.add(
    lathe(
      detail
        ? [
            [0, -0.8],
            [0.16, -0.78],
            [0.28, -0.66],
            [0.41, -0.38],
            [0.49, -0.04],
            [0.5, 0.2],
            [0.45, 0.42],
            [0.36, 0.58],
            [0.29, 0.66],
          ]
        : [
            [0, -0.8],
            [0.26, -0.68],
            [0.45, -0.22],
            [0.5, 0.18],
            [0.4, 0.52],
            [0.29, 0.66],
          ],
      around,
    ),
    BODY,
    FORWARD,
  );
  // Racing stripe round the waist.
  s.add(
    lathe(
      detail
        ? [
            [0.5, -0.03],
            [0.516, 0.05],
            [0.518, 0.15],
            [0.5, 0.23],
          ]
        : [
            [0.505, 0.0],
            [0.52, 0.1],
            [0.505, 0.2],
          ],
      around,
    ),
    { ...PALE, occludes: false, inset: true },
    FORWARD,
  );

  // The eye: visor ring, eyeball, glowing iris, slit pupil, glint, and a lid that scowls.
  s.add(new TorusGeometry(0.31, 0.07, detail ? 5 : 4, around), DARK, at(0, 0, -0.6));
  s.add(
    new SphereGeometry(0.29, around, detail ? 4 : 3, 0, TAU, 0, HALF * 1.1),
    PALE,
    at(0, 0, -0.58, -HALF),
  );
  s.add(new SphereGeometry(0.298, around, 2, 0, TAU, 0, 0.66), GLOW, at(0, 0, -0.58, -HALF));
  s.add(
    new SphereGeometry(0.305, detail ? 8 : 5, 2, 0, TAU, 0, 0.36),
    { ...DARK, occludes: false, inset: true },
    at(0, 0, -0.58, -HALF, 0, 0, 0.55, 1, 1),
  );
  if (detail)
    s.add(
      new OctahedronGeometry(0.05),
      { ...PALE, occludes: false, inset: true, crease: 80 },
      at(0.09, 0.1, -0.855),
    );
  s.add(new SphereGeometry(0.33, around, 3, 0, TAU, 0, 0.8), LID, at(0, 0.0, -0.58, -0.78));

  // Three swept fins at the tail: one dorsal, two below.
  const fin: [number, number][] = [
    [-0.3, -0.05],
    [0.3, -0.05],
    [0.46, 0.34],
    [0.3, 0.42],
    [-0.02, 0.12],
  ];
  for (let i = 0; i < 3; i++) {
    const roll = new Matrix4().makeRotationZ((i / 3) * TAU);
    s.add(
      slab(fin, 0.09, detail ? 0.03 : 0.02, detail ? 2 : 1),
      PALE,
      roll.multiply(at(0, 0.36, 0.36, 0, -HALF, 0)),
    );
  }

  // Thruster pods hugging the flanks, each with a pale nose and a glowing exhaust.
  for (let side = -1; side <= 1; side += 2) {
    s.add(
      new CapsuleGeometry(0.13, 0.46, detail ? 2 : 1, detail ? 7 : 5),
      DARK,
      at(side * 0.58, -0.04, 0.16, HALF),
    );
    s.add(new SphereGeometry(0.105, 6, 3), GLOW, at(side * 0.58, -0.04, 0.5, 0, 0, 0, 1, 1, 0.6));
    if (detail)
      s.add(new SphereGeometry(0.135, 8, 2, 0, TAU, 0, 1.0), PALE, at(side * 0.58, -0.04, -0.075, -HALF));
  }

  // Main nozzle.
  s.add(
    lathe(
      [
        [0.15, -0.04],
        [0.25, 0.14],
        [0.2, 0.16],
        [0, 0.06],
      ],
      detail ? 8 : 6,
    ),
    DARK,
    at(0, 0, 0.7, HALF),
  );
  s.add(new SphereGeometry(0.17, 6, 3), GLOW, at(0, 0, 0.8, 0, 0, 0, 1, 1, 0.5));
  return s.build();
}

/**
 * Zap Bolt: two crossed, bevelled lightning blades with a white-hot core, flying point first
 * through a dark collar ring studded with glowing beads.
 */
function boltGeometry(detail: Detail): BufferGeometry {
  const EDGE: Surface = { color: 0x56f04a, glow: 0.8, gloss: 1, crease: 30 };
  const CORE: Surface = { color: 0xf2ffd6, glow: 1, crease: 30 };
  const DARK: Surface = { color: 0x1b3a34, gloss: 0.5 };
  const BEAD: Surface = { color: 0x7dff6b, glow: 1 };
  const s = new Sculpt();
  const zig: [number, number][] = [
    [0.12, 1.3],
    [-0.38, 0.1],
    [-0.08, 0.1],
    [-0.12, -1.15],
    [0.38, -0.1],
    [0.08, -0.1],
  ];
  const scaled = (k: number): [number, number][] => zig.map(([x, y]) => [x * k, y * k]);
  for (let i = 0; i < 2; i++) {
    // The outline's +Y becomes forward (-Z); the second blade is turned a quarter about forward.
    const m = new Matrix4().makeRotationZ(i * HALF).multiply(at(0, 0, 0, -HALF));
    s.add(slab(scaled(0.88), 0.2, 0.06, detail ? 2 : 1), EDGE, m);
    s.add(slab(scaled(0.5), 0.26, 0.04, 1), CORE, m);
  }
  s.add(new TorusGeometry(0.34, 0.07, detail ? 6 : 4, detail ? 16 : 10), DARK);
  const beads = detail ? 4 : 0;
  for (let i = 0; i < beads; i++) {
    const a = (i / beads) * TAU + TAU / 8;
    s.add(new SphereGeometry(0.075, 6, 4), BEAD, at(Math.cos(a) * 0.4, Math.sin(a) * 0.4, 0));
  }
  return s.build();
}

/** The lumpy surface shared by the comet and the rocks it throws. */
function lumpy(radius: number, subdivisions: number): BufferGeometry {
  return deform(new IcosahedronGeometry(radius, subdivisions), (p) => {
    const q = 1.4 / radius;
    const lump =
      1 +
      0.13 * Math.sin(p.x * q * 2.3 + 1.3) * Math.sin(p.y * q * 2.9 + 0.4) +
      0.09 * Math.sin(p.z * q * 3.7 + p.x * q * 1.9 + 2.1) +
      0.05 * Math.sin(p.y * q * 6.1 + p.z * q * 4.3);
    p.multiplyScalar(lump);
  });
}

const CRYSTAL: [number, number][] = [
  [0.3, -0.3],
  [0.36, 0.1],
  [0.3, 0.85],
  [0, 1.25],
];

/**
 * Comet: a lumpy blue rock with dark craters and pale ice crystals growing out of its back,
 * with a white-hot bow and a halo ring on the side it falls toward (-Z).
 */
function cometGeometry(detail: Detail): BufferGeometry {
  const ROCK: Surface = { color: 0x5a8dff, gloss: 0.35, crease: 34 };
  const ICE: Surface = { color: 0xe8f2ff, gloss: 1, crease: 20 };
  const PIT: Surface = { color: 0x2a3f96, gloss: 0.1, inset: true, occludes: false };
  const HOT: Surface = { color: 0xcfe0ff, glow: 1 };
  const R = 1.4;
  const s = new Sculpt();
  s.add(lumpy(R, detail ? 2 : 1), ROCK);

  // Craters: a dark dimple with a paler lip.
  const craters: [number, number, number][] = [
    [0.5, 0.5, 0.42],
    [2.7, -0.2, 0.34],
    [4.1, 0.75, 0.3],
    [5.4, 0.1, 0.38],
  ];
  for (const [azimuth, elevation, size] of detail ? craters.slice(0, 3) : craters.slice(0, 1)) {
    const dir = polar(azimuth, elevation);
    const flat = new Matrix4().makeScale(size, size, size * 0.3);
    s.add(new SphereGeometry(1, 6, 3), PIT, aim(dir, R * 1.0, AXIS_Z).multiply(flat));
    s.add(
      new TorusGeometry(size, size * 0.2, 3, 8),
      { ...ROCK, color: 0x8fb2ff, inset: true, occludes: false },
      aim(dir, R * 1.03, AXIS_Z),
    );
  }

  // Ice crystals: hexagonal, pointed, leaning back along the tail.
  const crystals: [number, number, number][] = [
    [HALF, 0.15, 1.0],
    [HALF + 0.75, 0.55, 0.75],
    [HALF - 0.8, 0.4, 0.8],
    [HALF + 0.3, -0.6, 0.7],
    [HALF - 0.45, 1.0, 0.65],
    [HALF - 1.5, -0.35, 0.55],
    [HALF + 1.6, -0.1, 0.5],
  ];
  for (const [azimuth, elevation, size] of detail ? crystals : crystals.slice(0, 4))
    s.add(lathe(CRYSTAL, 6), ICE, aim(polar(azimuth, elevation), R * 0.85, AXIS_Y, size));

  // The glowing bow: a cap hugging the rock's leading face, inside a ring of hot gas.
  s.add(new SphereGeometry(R * 1.03, detail ? 14 : 9, 3, 0, TAU, 0, 0.95), HOT, at(0, 0, -0.06, -HALF));
  s.add(new TorusGeometry(R * 1.02, 0.1, 3, detail ? 14 : 8), HOT, at(0, 0, -R * 0.45));
  return s.build();
}

/** A rock thrown out by a comet impact: a small lump with one shard of ice and a glowing scar. */
function rockGeometry(detail: Detail): BufferGeometry {
  const s = new Sculpt();
  s.add(lumpy(1, detail ? 1 : 0), { color: 0x5a8dff, gloss: 0.35, crease: 30 });
  s.add(
    lathe(CRYSTAL, detail ? 6 : 4),
    { color: 0xe8f2ff, gloss: 1, crease: 20 },
    aim(polar(0.6, 0.7), 0.6, AXIS_Y, 0.8),
  );
  s.add(new OctahedronGeometry(0.45), { color: 0xcfe0ff, glow: 1 }, at(-0.45, -0.3, 0.6));
  return s.build();
}

export type BodyKind = 'bolt' | 'seeker' | 'mine' | 'comet' | 'rock';

const BUILDERS: Record<BodyKind, (detail: Detail) => BufferGeometry> = {
  bolt: boltGeometry,
  seeker: seekerGeometry,
  mine: mineGeometry,
  comet: cometGeometry,
  rock: rockGeometry,
};

/** Builds one body's geometry (position, normal, color, aSurf). Exposed for tests and tools. */
export function buildBody(kind: BodyKind, detail: Detail = 1): BufferGeometry {
  return BUILDERS[kind](detail);
}

const VERTEX = /* glsl */ `
attribute vec2 aSurf;
attribute vec4 iFx;
varying vec3 vColor;
varying vec3 vNormal;
varying vec3 vView;
varying vec2 vSurf;
varying vec2 vFx;
void main() {
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vNormal = normalMatrix * (mat3(instanceMatrix) * normal);
  vView = -mv.xyz;
  vColor = color;
  vSurf = aSurf;
  vFx = iFx.xy;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying vec3 vNormal;
varying vec3 vView;
varying vec2 vSurf;
varying vec2 vFx;
// The key light rides on the camera: up and a little to the right, in view space.
const vec3 LIGHT = vec3(0.38, 0.8, 0.46);
const vec3 SHADOW = vec3(0.56, 0.5, 0.8);
const vec3 RIM = vec3(0.72, 0.9, 1.0);
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vView);
  float lit = dot(n, LIGHT);
  // Three soft-edged bands: shadow, mid, light.
  float band = 0.5 * smoothstep(-0.32, -0.2, lit) + 0.5 * smoothstep(0.3, 0.42, lit);
  vec3 col = vColor * mix(SHADOW, vec3(1.08), band);
  // Rim: strongest where the surface turns away from the eye and up toward the light.
  float fres = 1.0 - max(dot(n, v), 0.0);
  float rim = smoothstep(0.55, 0.8, fres) * (0.35 + 0.65 * smoothstep(-0.4, 0.5, n.y));
  col += RIM * rim * 0.5;
  // One small hard highlight on glossy parts.
  float spec = smoothstep(0.976, 0.986, dot(n, normalize(LIGHT + v)));
  col = mix(col, vec3(1.25), spec * vSurf.x * 0.9);
  // Neon: unlit, over-bright, with a hotter centre facing the eye.
  vec3 neon = vColor * ${GLOW_GAIN.toFixed(1)} * vFx.x * (0.82 + 0.3 * (1.0 - fres));
  col = mix(col, neon, vSurf.y);
  // Hit / arming flash toward white.
  col = mix(col, vec3(${GLOW_GAIN.toFixed(1)}), vFx.y);
  gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
}
`;

/** The one material every body shares. */
export function createBodyMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    vertexColors: true,
    toneMapped: false,
    fog: false,
  });
}

const bx = new Vector3();
const by = new Vector3();
const bz = new Vector3();
const roll = new Vector3();
const basis = new Matrix4();

/** A fixed pool of instances of one body; count is rebuilt from scratch every frame. */
export class BodyPool {
  readonly mesh: InstancedMesh;
  /** Triangles in one instance. */
  readonly triangles: number;
  private readonly geometry: BufferGeometry;
  private readonly fx: InstancedBufferAttribute;
  private used = 0;

  constructor(
    readonly kind: BodyKind,
    readonly capacity: number,
    material: ShaderMaterial,
    detail: Detail = 1,
  ) {
    this.geometry = BUILDERS[kind](detail);
    this.triangles = this.geometry.getAttribute('position').count / 3;
    this.fx = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.fx.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('iFx', this.fx);
    this.mesh = new InstancedMesh(this.geometry, material, capacity);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.name = `fx-${kind}`;
  }

  get count(): number {
    return this.used;
  }

  begin(): void {
    this.used = 0;
  }

  /**
   * Adds an instance at a position with the given forward and up directions (unit, roughly
   * perpendicular) and a scale. Returns false when the pool is full.
   *   glow     brightness of the neon parts (1 = normal)
   *   flash    0..1 mix of the whole body toward white
   *   stretch  >1 pulls the body long and thin along forward, <1 squashes it flat (volume kept)
   *   spin     radians of roll about forward
   */
  add(
    px: number,
    py: number,
    pz: number,
    fx: number,
    fy: number,
    fz: number,
    ux: number,
    uy: number,
    uz: number,
    scale: number,
    glow = 1,
    flash = 0,
    stretch = 1,
    spin = 0,
  ): boolean {
    if (this.used >= this.capacity) return false;
    bz.set(-fx, -fy, -fz);
    by.set(ux, uy, uz);
    bx.crossVectors(by, bz);
    if (bx.lengthSq() < 1e-8) return false;
    bx.normalize();
    by.crossVectors(bz, bx);
    if (spin !== 0) {
      const c = Math.cos(spin);
      const s = Math.sin(spin);
      roll.copy(bx);
      bx.multiplyScalar(c).addScaledVector(by, s);
      by.multiplyScalar(c).addScaledVector(roll, -s);
    }
    const across = scale / Math.sqrt(Math.max(stretch, 0.05));
    basis.makeBasis(bx.multiplyScalar(across), by.multiplyScalar(across), bz.multiplyScalar(scale * stretch));
    basis.setPosition(px, py, pz);
    const i = this.used++;
    this.mesh.setMatrixAt(i, basis);
    this.fx.setXYZW(i, glow, flash, 0, 0);
    return true;
  }

  end(): void {
    this.mesh.count = this.used;
    this.mesh.visible = this.used > 0;
    if (this.used > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.fx.clearUpdateRanges();
      this.fx.addUpdateRange(0, this.used * 4);
      this.fx.needsUpdate = true;
    }
  }

  /** The material is shared: whoever created it disposes it. */
  dispose(): void {
    this.geometry.dispose();
    this.mesh.dispose();
  }
}
