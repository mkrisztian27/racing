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
 * Grav Mine: a violet orb of six raised panels per half, bolted to a dark core that shows as clean
 * grooves, split by a glowing waist; six fat chrome spikes in dark collars, a beacon on top, a
 * projector dish underneath and a pair of slanted, angry eyes.
 */
function mineGeometry(detail: Detail): BufferGeometry {
  const BODY: Surface = { color: 0x7a4ce6, gloss: 0.7, crease: 60 };
  const GROOVE: Surface = { color: 0x35217e, gloss: 0.2, occludes: false };
  const CHROME: Surface = { color: 0xece6f8, gloss: 1, crease: 60 };
  const DARK: Surface = { color: 0x251b42, gloss: 0.25 };
  const GLOW: Surface = { color: 0xc77dff, glow: 1 };
  const HOT: Surface = { color: 0xf0d8ff, glow: 1 };
  const R = 0.6;
  const PANELS = 6;
  const around = detail ? 12 : 8;
  const s = new Sculpt();

  // The core everything is bolted to: it shows through as the grooves between the panels.
  s.add(new SphereGeometry(R * 0.935, around, detail ? 6 : 4), GROOVE);
  const open = Math.PI * 0.41;
  const hole = 0.2;
  const gap = 0.06;
  for (let half = 0; half < 2; half++) {
    for (let i = 0; i < PANELS; i++) {
      s.add(
        new SphereGeometry(
          R,
          detail ? 3 : 1,
          detail ? 3 : 2,
          (i / PANELS) * TAU + gap / 2,
          TAU / PANELS - gap,
          half === 0 ? hole : Math.PI - open,
          open - hole,
        ),
        BODY,
      );
    }
  }
  // The glowing waist between the two halves, with a hotter line along its middle.
  s.add(new SphereGeometry(R * 0.965, around, detail ? 2 : 1, 0, TAU, open, Math.PI - open * 2), GLOW);
  s.add(
    lathe(
      [
        [R * 0.975, -0.03],
        [R * 0.975, 0.03],
      ],
      around,
    ),
    { ...HOT, inset: true, occludes: false },
  );
  // A rolled lip closing each half of the shell.
  if (detail) {
    const rimR = R * Math.sin(open);
    const rimY = R * Math.cos(open);
    const lip: [number, number][] = [
      [rimR - 0.02, -0.045],
      [rimR + 0.04, 0],
      [rimR - 0.02, 0.045],
    ];
    const LIP: Surface = { color: 0x4f2fb0, gloss: 0.5, inset: true, occludes: false };
    s.add(lathe(lip, around), LIP, at(0, rimY + 0.01, 0));
    s.add(lathe(lip, around), LIP, at(0, -rimY - 0.01, 0));
  }

  // Six fat spikes, one to a panel: three leaning up, three leaning down, each in a dark collar.
  for (let i = 0; i < PANELS; i++) {
    const upper = i % 2 === 0;
    const dir = polar(((i + 0.5) / PANELS) * TAU, upper ? 0.62 : -0.6);
    const height = upper ? 0.56 : 0.5;
    s.add(spike(0.2, height, detail ? 6 : 5, detail ? 4 : 3), CHROME, aim(dir, R * 0.9));
    if (detail) {
      // A slim collar where the spike meets the shell (the baked occlusion does the rest).
      s.add(
        lathe(
          [
            [0.235, -0.01],
            [0.2, 0.06],
          ],
          6,
        ),
        { ...DARK, occludes: false },
        aim(dir, R * 0.945),
      );
      s.add(
        new OctahedronGeometry(0.04),
        { color: 0xffffff, gloss: 1, inset: true, occludes: false, crease: 80 },
        aim(dir, R * 0.9 + height - 0.03),
      );
    }
  }

  // Beacon: a stubby mast and a fat glowing bulb (the painter blinks a light on it).
  s.add(
    lathe(
      detail
        ? [
            [0.22, 0],
            [0.19, 0.08],
            [0.07, 0.14],
            [0.055, 0.3],
            [0, 0.31],
          ]
        : [
            [0.21, 0],
            [0.07, 0.13],
            [0.055, 0.3],
          ],
      detail ? 7 : 5,
    ),
    DARK,
    at(0, R * 0.94, 0),
  );
  s.add(new SphereGeometry(0.15, detail ? 8 : 5, detail ? 5 : 3), GLOW, at(0, R + 0.4, 0));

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
    at(0, -R * 0.93, 0, Math.PI),
  );
  s.add(new SphereGeometry(0.13, 6, 3), GLOW, at(0, -R - 0.12, 0, 0, 0, 0, 1, 0.45, 1));

  // Eyes on the front (-Z): slanted slits under heavy brows.
  for (let side = -1; side <= 1; side += 2) {
    const dir = polar(-HALF + side * 0.42, 0.18);
    const eye = aim(dir, R * 0.985, AXIS_Z, 1, side * -0.5).multiply(
      new Matrix4().makeScale(0.16, 0.09, 0.05),
    );
    s.add(new SphereGeometry(1, detail ? 7 : 5, 3), { ...HOT, inset: true }, eye);
    if (detail) {
      const brow = aim(polar(-HALF + side * 0.42, 0.4), R * 1.0, AXIS_Z, 1, side * -0.5 + HALF);
      s.add(new CapsuleGeometry(0.045, 0.26, 1, 5), DARK, brow);
    }
  }
  return s.build();
}

/**
 * Seeker: a fat little rocket with a glass dome for a nose and one round glowing pupil behind
 * it, three swept fins with painted tips, two thruster pods and a main nozzle.
 */
function seekerGeometry(detail: Detail): BufferGeometry {
  const BODY: Surface = { color: 0xff4d6d, gloss: 0.85, crease: 75 };
  const PALE: Surface = { color: 0xfff1e4, gloss: 1 };
  const GLASS: Surface = { color: 0xfffaf0, gloss: 1, crease: 80 };
  const DARK: Surface = { color: 0x2b2240, gloss: 0.3 };
  const GLOW: Surface = { color: 0xffd23f, glow: 1 };
  const around = detail ? 16 : 12;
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
      [
        [0.5, -0.03],
        [0.52, 0.1],
        [0.5, 0.23],
      ],
      around,
    ),
    { ...PALE, occludes: false, inset: true, crease: 75 },
    FORWARD,
  );

  // The searching eye: a dark visor ring, a clear glossy dome, one round glowing pupil and a
  // hard white glint.
  s.add(new TorusGeometry(0.31, 0.07, 4, around), DARK, at(0, 0, -0.6));
  s.add(new SphereGeometry(0.29, around, 3, 0, TAU, 0, HALF * 1.1), GLASS, at(0, 0, -0.58, -HALF));
  s.add(
    new SphereGeometry(0.297, detail ? 12 : 8, 2, 0, TAU, 0, 0.56),
    { ...GLOW, inset: true },
    at(0, 0, -0.58, -HALF),
  );
  s.add(
    new OctahedronGeometry(0.04),
    { color: 0xffffff, gloss: 1, occludes: false, inset: true, crease: 80 },
    at(0.11, 0.13, -0.845),
  );

  // Three swept fins at the tail, thick and bevelled, each with a painted tip.
  const fin: [number, number][] = [
    [-0.32, -0.06],
    [0.3, -0.06],
    [0.52, 0.42],
    [0.34, 0.52],
    [-0.02, 0.14],
  ];
  const tip: [number, number][] = [
    [0.425, 0.21],
    [0.535, 0.43],
    [0.34, 0.54],
    [0.2, 0.37],
  ];
  for (let i = 0; i < 3; i++) {
    const place = new Matrix4().makeRotationZ((i / 3) * TAU).multiply(at(0, 0.36, 0.36, 0, -HALF, 0));
    s.add(slab(fin, 0.12, detail ? 0.035 : 0, 1), PALE, place);
    s.add(slab(tip, 0.135, 0, 1), { ...BODY, occludes: false, inset: true }, place);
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
 * Zap Bolt: a fat green capsule carrying a ball of plasma in a dark cup at its nose; three swept
 * fins at the tail hold a hoop that spins with the body.
 */
function boltGeometry(detail: Detail): BufferGeometry {
  const BODY: Surface = { color: 0x35c95a, gloss: 0.9, crease: 75 };
  const PALE: Surface = { color: 0xeaffd9, gloss: 1 };
  const DARK: Surface = { color: 0x17332f, gloss: 0.45, crease: 75 };
  const GLOW: Surface = { color: 0xa4ff7a, glow: 1 };
  const around = detail ? 12 : 8;
  const s = new Sculpt();
  const FORWARD = at(0, 0, 0, -HALF);

  // The casing, tail (closed) to nose.
  s.add(
    lathe(
      detail
        ? [
            [0, -0.82],
            [0.16, -0.79],
            [0.27, -0.64],
            [0.34, -0.34],
            [0.37, 0.02],
            [0.35, 0.28],
            [0.29, 0.44],
          ]
        : [
            [0, -0.82],
            [0.25, -0.66],
            [0.36, -0.1],
            [0.35, 0.28],
            [0.29, 0.44],
          ],
      around,
    ),
    BODY,
    FORWARD,
  );
  // The cup that holds the plasma: one bevelled dark collar at the nose.
  s.add(
    lathe(
      [
        [0.3, -0.07],
        [0.39, 0],
        [0.33, 0.1],
      ],
      around,
    ),
    DARK,
    at(0, 0, -0.42, -HALF),
  );
  // One glowing stripe round the waist.
  s.add(
    lathe(
      [
        [0.378, -0.1],
        [0.378, -0.02],
      ],
      around,
    ),
    { ...GLOW, inset: true, occludes: false },
    FORWARD,
  );
  // The plasma ball.
  s.add(new SphereGeometry(0.33, detail ? 10 : 8, detail ? 5 : 4), GLOW, at(0, 0, -0.62, -HALF));

  // Three swept fins at the tail, and the hoop they carry.
  const fin: [number, number][] = [
    [-0.26, -0.05],
    [0.22, -0.05],
    [0.36, 0.34],
    [0.2, 0.4],
    [-0.02, 0.12],
  ];
  for (let i = 0; i < 3; i++) {
    const place = new Matrix4()
      .makeRotationZ((i / 3) * TAU + TAU / 6)
      .multiply(at(0, 0.27, 0.42, 0, -HALF, 0));
    s.add(slab(fin, 0.1, detail ? 0.03 : 0, 1), PALE, place);
  }
  s.add(new TorusGeometry(0.66, 0.065, detail ? 5 : 4, detail ? 14 : 8), DARK, at(0, 0, 0.66));
  return s.build();
}

/** Flattens a rounded solid against a few planes: big crisp facets, like a cut stone. */
function facet(geo: BufferGeometry, cuts: readonly (readonly [number, number, number, number])[]): BufferGeometry {
  const n = new Vector3();
  return deform(geo, (p) => {
    for (const [x, y, z, depth] of cuts) {
      n.set(x, y, z).normalize();
      const over = p.dot(n) - depth;
      if (over > 0) p.addScaledVector(n, -over);
    }
  });
}

const CRYSTAL: [number, number][] = [
  [0.34, -0.3],
  [0.42, 0.1],
  [0.34, 0.8],
  [0, 1.2],
];

/**
 * Comet: a squashed ball of deep-blue ice cut into big flat facets, white-hot on the face it
 * falls toward (-Z), with chunky crystals glowing at their roots and a two-stage tail of light.
 */
function cometGeometry(detail: Detail): BufferGeometry {
  const ROCK: Surface = { color: 0x3f68e8, gloss: 0.6, crease: 24 };
  const ICE: Surface = { color: 0xe8f4ff, gloss: 1, crease: 20 };
  const HOT: Surface = { color: 0xbfe6ff, glow: 1 };
  const WHITE_HOT: Surface = { color: 0xf2fbff, glow: 1 };
  const R = 1.4;
  const s = new Sculpt();
  const body = facet(new IcosahedronGeometry(R, detail ? 2 : 1), [
    [1, 0.25, 0.15, R * 0.74],
    [-1, 0.1, 0.25, R * 0.76],
    [0.25, 1, 0.1, R * 0.7],
    [-0.2, -1, 0.2, R * 0.72],
    [0.7, -0.7, 0.3, R * 0.8],
    [-0.65, 0.7, 0.35, R * 0.8],
  ]);
  s.add(body, ROCK);

  // The white-hot face: a cap of the same ball, so it is part of the body and not a loose plate.
  s.add(new SphereGeometry(R * 1.05, detail ? 14 : 9, 3, 0, TAU, 0, 0.88), WHITE_HOT, at(0, 0, 0, -HALF));
  s.add(
    new SphereGeometry(R * 1.045, detail ? 14 : 9, 1, 0, TAU, 0.88, 0.2),
    { ...HOT, inset: true },
    at(0, 0, 0, -HALF),
  );

  // Five chunky crystals growing out of the back, each in a glowing socket.
  const crystals: [number, number, number][] = [
    [HALF + 0.55, 0.62, 0.95],
    [HALF - 0.7, 0.5, 0.85],
    [HALF + 1.05, -0.35, 0.8],
    [HALF - 0.95, -0.5, 0.75],
    [HALF + 0.05, -0.85, 0.7],
  ];
  for (const [azimuth, elevation, size] of detail ? crystals : crystals.slice(0, 3)) {
    const dir = polar(azimuth, elevation);
    s.add(lathe(CRYSTAL, 6), ICE, aim(dir, R * 0.8, AXIS_Y, size));
    s.add(
      lathe(
        [
          [0.56, -0.02],
          [0.4, 0.16],
        ],
        6,
      ),
      { ...HOT, inset: true, occludes: false },
      aim(dir, R * 0.86, AXIS_Y, size),
    );
  }

  // The tail: a short fat cone of blue fire round a long thin white one.
  s.add(
    lathe(
      [
        [0.95, 0],
        [0.6, 2.4],
        [0, 5.2],
      ],
      detail ? 8 : 6,
    ),
    { color: 0x6fa8ff, glow: 1, occludes: false },
    at(0, 0, R * 0.55, HALF),
  );
  s.add(
    lathe(
      [
        [0.42, 0],
        [0.26, 5],
        [0, 9.5],
      ],
      6,
    ),
    { ...WHITE_HOT, occludes: false },
    at(0, 0, R * 0.6, HALF),
  );
  return s.build();
}

/**
 * A chunk: a cut-gem shard, white so each instance can be tinted. Thrown out of whatever has
 * just broken: comet ice, a mine's shell, the pieces of an item box, the skin of a bubble.
 */
function rockGeometry(): BufferGeometry {
  const s = new Sculpt();
  const gem = deform(new IcosahedronGeometry(1, 0), (p) => {
    p.x = p.x * 0.78 + p.y * 0.16;
    p.y *= 1.12;
    p.z *= 0.66;
  });
  s.add(gem, { color: 0xffffff, gloss: 0.9, crease: 4 });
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
attribute vec3 iTint;
varying vec3 vColor;
varying vec3 vNormal;
varying vec3 vView;
varying vec2 vSurf;
varying vec2 vFx;
void main() {
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vNormal = normalMatrix * (mat3(instanceMatrix) * normal);
  vView = -mv.xyz;
  vColor = color * iTint;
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
  float facing = 1.0 - fres;
  vec3 neon = vColor * ${GLOW_GAIN.toFixed(1)} * vFx.x * (0.74 + 0.38 * facing);
  neon += vec3(0.55) * facing * facing * facing * vFx.x;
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
  private readonly tint: InstancedBufferAttribute;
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
    this.tint = new InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
    this.tint.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('iTint', this.tint);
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
   *   tr,tg,tb multiply the model's own colours (linear RGB); white leaves them alone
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
    tr = 1,
    tg = 1,
    tb = 1,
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
    this.tint.setXYZ(i, tr, tg, tb);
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
      this.tint.clearUpdateRanges();
      this.tint.addUpdateRange(0, this.used * 3);
      this.tint.needsUpdate = true;
    }
  }

  /** The material is shared: whoever created it disposes it. */
  dispose(): void {
    this.geometry.dispose();
    this.mesh.dispose();
  }
}
