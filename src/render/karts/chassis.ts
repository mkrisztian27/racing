/**
 * The three hover-kart bodies, sculpted like die-cast toys. Light is the Stinger, a slim dart
 * with outrigger booms, a V-tail and one big thruster; medium is the Comet, a rounded cruiser with
 * intake pods, twin thrusters and a rear wing; heavy is the Rhino, a wide hauler with fenders, a
 * bull bar, a roll hoop and exhaust stacks. The class reads from the outline alone.
 *
 * Every kart has the same parts in different proportions: a lofted hull with a nose, a cowl, a
 * cockpit dip and an engine deck; a padded cockpit rim and a seat shell in the seat colour; a
 * steering yoke; hover pods with glowing rims; thruster bells with a ring in the seat colour;
 * head and tail lamps; an engine fan that spins.
 *
 * Model space: origin on the ground under the kart's centre, +Y up, -Z forward, +X right.
 */
import type { Vector3 } from 'three';
import type { WeightClass } from '@/core/types';
import type { GeoBuilder, Section, V3 } from './builder';

/** Bones shared by every kart. */
export const Bone = {
  Root: 0,
  Pilot: 1,
  Head: 2,
  /** Right arm; the left one is ArmL. */
  Arm: 3,
  ArmL: 4,
  /** The pilot's loose part (antenna, stalks, rotor, tail …) and a second, lighter one. */
  Feature: 5,
  Feature2: 6,
  /** Eyelids: scaled up from nothing for the length of a blink. */
  Blink: 7,
  /** The steering yoke: turns with the steering. */
  Yoke: 8,
  /** The engine fan. */
  Spin: 9,
  /** Scaled up from nothing while braking. */
  Brake: 10,
  /** Stretched along Z with speed. */
  Flame: 11,
  Boost: 12,
} as const;
export const BONE_COUNT = 13;

export interface KartColors {
  /** The pilot's body colour. */
  body: string;
  /** The pilot's secondary colour. */
  trim: string;
  /** The lobby seat's colour: seat shell, stripes, lamps and underglow, so players can find themselves. */
  accent: string;
}

export interface ChassisLayout {
  /** Where the pilot sits (the pilot model's origin). */
  seat: V3;
  pilotScale: number;
  /** Pivot of the flame bones: the back face of the thruster nozzles. */
  nozzle: V3;
  /** Where drift sparks come from: the rear corner on the right (mirrored for the left). */
  spark: V3;
  /** Where stall smoke rises from. */
  engine: V3;
  /** Height of the floating item icon. */
  iconY: number;
  /** Half the body width and length, for the shield bubble and the warp shell. */
  halfWidth: number;
  halfLength: number;
  /** Centre of the steering yoke. */
  yoke: V3;
  /** Hub of the engine fan, and the axis it turns about. */
  fan: V3;
  fanAxis: 'y' | 'z';
}

const DARK = '#1b1d30';
const RUBBER = '#10111c';
const METAL = '#8890b0';
const BRAKE_RED = '#ff2a3c';
const LAMP = '#fff4cc';
const HALF_PI = Math.PI / 2;

function seatOf(seat: V3, scale: number): Pick<ChassisLayout, 'seat' | 'pilotScale' | 'yoke'> {
  return { seat, pilotScale: scale, yoke: [seat[0], seat[1] + 0.27 * scale, seat[2] - 0.38 * scale] };
}

export const CHASSIS: Record<WeightClass, ChassisLayout> = {
  light: {
    ...seatOf([0, 0.5, 0.18], 0.88),
    nozzle: [0, 0.52, 1.08],
    spark: [0.5, 0.12, 0.85],
    engine: [0, 0.78, 0.8],
    iconY: 1.95,
    halfWidth: 0.66,
    halfLength: 1.1,
    fan: [0, 0.52, 1.0],
    fanAxis: 'z',
  },
  medium: {
    ...seatOf([0, 0.56, 0.12], 1),
    nozzle: [0, 0.52, 1.2],
    spark: [0.66, 0.12, 0.9],
    engine: [0, 0.82, 0.8],
    iconY: 2.15,
    halfWidth: 0.8,
    halfLength: 1.2,
    fan: [0, 0.81, 0.74],
    fanAxis: 'y',
  },
  heavy: {
    ...seatOf([0, 0.68, 0.1], 1.12),
    nozzle: [0, 0.62, 1.3],
    spark: [0.78, 0.12, 0.95],
    engine: [0, 0.98, 0.9],
    iconY: 2.4,
    halfWidth: 0.9,
    halfLength: 1.28,
    fan: [0, 0.98, 0.86],
    fanAxis: 'y',
  },
};

/** A hover pod: a dark dish with a painted cap, a glowing rim in the seat colour and a wash of light below. */
function hoverPod(s: GeoBuilder, g: GeoBuilder, c: KartColors, x: number, z: number, r: number): void {
  const mirror = x !== 0;
  const sides = [5, 7, 8][s.lod] as number;
  s.lathe(
    s.lod === 0
      ? [
          [0, 0],
          [r * 0.7, 0],
          [r, 0.08],
          [r * 0.7, 0.17],
          [0, 0.2],
        ]
      : [
          [0, 0],
          [r * 0.62, 0],
          [r, 0.05],
          [r, 0.1],
          [r * 0.7, 0.17],
          [0, 0.2],
        ],
    { color: DARK, gloss: 0.5, at: [x, 0.1, z], mirror },
    sides,
  );
  s.band(r * 1.03, r * 1.03, 0.045, { color: c.accent, glow: 1, at: [x, 0.175, z], mirror }, sides);
  if (s.lod === 2) {
    s.dome(r * 0.62, { color: c.trim, gloss: 0.9, at: [x, 0.25, z], scale: [1, 0.5, 1], mirror }, 0.25, 8);
    g.band(
      r * 1.2,
      r * 0.72,
      0.12,
      { color: c.accent, glow: 0.5, fade: 0, at: [x, 0.05, z], rot: [Math.PI, 0, 0], mirror },
      8,
    );
  }
  // On Low the one wide halo under the kart stands in for a halo per pod.
  if (g.lod === 1)
    g.halo(r * 1.5, { color: c.accent, glow: 0.22, at: [x, 0.12, z], scale: [1, 0.5, 1], mirror });
}

/** A thruster: a flared metal bell pointing back, ending at `nozzleZ`, with a fat glowing ring in the seat colour. */
function thruster(
  s: GeoBuilder,
  g: GeoBuilder,
  c: KartColors,
  x: number,
  y: number,
  nozzleZ: number,
  r: number,
  len: number,
): void {
  const mirror = x !== 0;
  const at: V3 = [x, y, nozzleZ - len];
  const rot: V3 = [HALF_PI, 0, 0];
  const sides = [6, 8, 12][s.lod] as number;
  s.lathe(
    s.lod === 2
      ? [
          [0, 0],
          [r * 0.66, 0],
          [r * 0.84, len * 0.22],
          [r * 0.76, len * 0.5],
          [r * 0.8, len * 0.62],
          [r * 1.04, len * 0.94],
          [r * 1.04, len],
          [r * 0.88, len],
        ]
      : [
          [0, 0],
          [r * 0.7, 0],
          [r * 0.8, len * 0.55],
          [r * 1.04, len * 0.94],
          [r * 0.88, len],
        ],
    { color: METAL, gloss: 0.8, at, rot, mirror },
    sides,
  );
  // Inside the bell: walls that go from dark at the lip to a hot core.
  s.lathe(
    [
      [0, len * 0.45],
      [r * 0.5, len * 0.5],
      [r * 0.88, len],
    ],
    { color: '#7fd4ff', glow: 0.9, fade: 0.12, at, rot, mirror, cast: false, crease: 80 },
    sides,
  );
  s.torus(
    r * 1.06,
    r * 0.15,
    { color: c.accent, glow: 1, at: [x, y, nozzleZ - len * 0.1], mirror },
    Math.PI * 2,
    sides,
  );
  g.halo(r * 1.7, { color: c.accent, glow: 0.2, at: [x, y, nozzleZ - 0.02], mirror });
}

/** Ion flame and boost flame behind one thruster; both taper out towards +Z and scale about the nozzle. */
function flames(g: GeoBuilder, x: number, y: number, nozzleZ: number, r: number): void {
  const mirror = x !== 0;
  const rich = g.lod === 2;
  const flame = (
    radius: number,
    len: number,
    color: string,
    glow: number,
    bone: number,
    sides: number,
  ): void => {
    g.lathe(
      rich
        ? [
            [radius * 0.82, 0],
            [radius, len * 0.16],
            [radius * 0.72, len * 0.5],
            [radius * 0.3, len * 0.84],
            [0, len],
          ]
        : [
            [radius * 0.85, 0],
            [radius * 0.9, len * 0.28],
            [0, len],
          ],
      { color, glow, fade: 0, at: [x, y, nozzleZ], rot: [HALF_PI, 0, 0], bone, mirror, crease: 80 },
      rich ? sides : sides - 1,
    );
  };
  // The chase camera looks almost straight up the flames, so every shell adds to every pixel,
  // twice (front and back faces). These are low on purpose: the cores still end up past white
  // (and into the bloom) while the mantles keep their colour.
  flame(r * 0.8, 0.8, '#2f6dff', 0.42, Bone.Flame, 7);
  flame(r * 0.42, 0.55, '#bfeaff', 0.42, Bone.Flame, 5);
  flame(r * 1.3, 1.5, '#ff5a14', 0.46, Bone.Boost, 7);
  if (g.lod > 0) flame(r * 0.55, 1.05, '#ffd76a', 0.32, Bone.Boost, 5);
  g.halo(r * 2.4, { color: '#ff7a2a', glow: 0.3, at: [x, y, nozzleZ + 0.15], bone: Bone.Boost, mirror });
}

/** Tail lamps: a dim lens that is always lit and a bright one (plus halo) on the Brake bone. */
function tailLamp(s: GeoBuilder, g: GeoBuilder, x: number, y: number, z: number, w: number, h: number): void {
  const mirror = x !== 0;
  s.rbox(w, h, 0.08, Math.min(w, h) * 0.45, { color: '#b01828', glow: 0.55, at: [x, y, z], mirror });
  if (s.lod > 0) {
    s.box(w * 1.12, h * 1.15, 0.08, {
      color: BRAKE_RED,
      glow: 1,
      at: [x, y, z + 0.02],
      bone: Bone.Brake,
      mirror,
    });
  }
  g.halo(w * 1.5, { color: BRAKE_RED, glow: 0.45, at: [x, y, z + 0.05], bone: Bone.Brake, mirror });
}

/** A head lamp looking forward: dark bezel, warm lens, soft halo. */
function headLamp(s: GeoBuilder, g: GeoBuilder, x: number, y: number, z: number, r: number): void {
  const mirror = x !== 0;
  if (s.lod === 2) {
    s.cyl(r * 1.25, r * 1.1, 0.07, { color: DARK, at: [x, y, z + 0.02], rot: [HALF_PI, 0, 0], mirror }, 8);
  }
  if (s.lod === 0)
    s.gem(r * 1.15, { color: LAMP, glow: 1, at: [x, y, z - 0.01], scale: [1, 1, 0.5], mirror });
  else s.pip(r, { color: LAMP, glow: 1, at: [x, y, z - 0.015], scale: [1, 1, 0.5], mirror });
  if (g.lod === 1) g.halo(r * 2.4, { color: LAMP, glow: 0.22, at: [x, y, z - 0.05], mirror });
}

/** A fin standing in the kart's length: outline in (forward, up), thickness across, leaning out by `cant`. */
function fin(
  s: GeoBuilder,
  outline: readonly (readonly [number, number])[],
  thick: number,
  at: V3,
  cant: number,
  color: string,
  glow = 0,
): void {
  const sin = Math.sin(cant);
  const cos = Math.cos(cant);
  s.plate(outline, thick, {
    color,
    glow,
    gloss: 0.85,
    at,
    mirror: at[0] !== 0,
    deform: (p: Vector3) => p.set(p.z * cos + p.y * sin, p.y * cos - p.z * sin, -p.x),
  });
}

/** The padded cockpit rim, the seat shell in the seat colour, the dark tub and the steering yoke. */
function cockpit(s: GeoBuilder, c: KartColors, L: ChassisLayout): void {
  const [x, y, z] = L.seat;
  const k = L.pilotScale;
  if (s.lod > 0) {
    s.cyl(
      0.3,
      0.3,
      0.05,
      { color: RUBBER, gloss: 0.05, at: [x, y + 0.055, z - 0.08 * k], scale: [k, 1, 1.4 * k] },
      8,
    );
  }
  s.torus(1, 0.15, {
    color: DARK,
    gloss: 0.15,
    at: [x, y + 0.075, z - 0.08 * k],
    rot: [HALF_PI + 0.06, 0, 0],
    scale: [0.34 * k, 0.47 * k, 0.36 * k],
  });
  // The seat shell: what the chase camera sees of the seat colour, whoever the pilot is.
  s.rbox(0.56 * k, 0.4 * k, 0.15, 0.065, {
    color: c.accent,
    gloss: 0.9,
    at: [x, y + 0.2 * k, z + 0.35 * k],
    rot: [0.2, 0, 0],
  });
  if (s.lod > 0) {
    s.box(0.42 * k, 0.3 * k, 0.06, {
      color: RUBBER,
      gloss: 0.1,
      at: [x, y + 0.22 * k, z + 0.275 * k],
      rot: [0.2, 0, 0],
    });
  }
  // Column from the floor, and the yoke itself on its own bone.
  const [yx, yy, yz] = L.yoke;
  s.tube(
    [
      [yx, y + 0.02, yz - 0.16 * k],
      [yx, yy, yz],
    ],
    0.03,
    { color: METAL, gloss: 0.7 },
    4,
  );
  s.torus(
    0.14 * k,
    0.026 * k,
    { color: RUBBER, gloss: 0.4, at: [yx, yy, yz], rot: [-0.45, 0, Math.PI * 0.85], bone: Bone.Yoke },
    Math.PI * 1.3,
    7,
  );
  if (s.lod > 0) s.gem(0.05 * k, { color: c.accent, glow: 1, at: [yx, yy, yz + 0.01], bone: Bone.Yoke });
}

/** The engine fan: blades on the Spin bone inside a metal ring. */
function fan(s: GeoBuilder, c: KartColors, L: ChassisLayout, r: number): void {
  const [x, y, z] = L.fan;
  const flat = L.fanAxis === 'y';
  const blades = s.lod === 0 ? 3 : 4;
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2;
    s.box(r * 0.95, 0.03, r * 0.42, {
      color: METAL,
      gloss: 0.7,
      at: flat
        ? [x + Math.cos(a) * r * 0.5, y, z - Math.sin(a) * r * 0.5]
        : [x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5, z],
      rot: flat ? [0.35, a, 0] : [HALF_PI + 0.35, 0, a],
      bone: Bone.Spin,
      cast: false,
      shade: false,
    });
  }
  s.gem(r * 0.32, { color: c.accent, glow: 1, at: [x, y, z], bone: Bone.Spin });
  if (flat && s.lod > 0) {
    if (s.lod === 2) {
      s.torus(
        r * 1.08,
        r * 0.16,
        { color: METAL, gloss: 0.8, at: [x, y, z], rot: [HALF_PI, 0, 0] },
        Math.PI * 2,
        10,
      );
    } else {
      s.band(r * 1.1, r * 1.16, 0.07, { color: METAL, gloss: 0.8, at: [x, y - 0.005, z] }, 8);
    }
    s.cyl(r, r, 0.02, { color: RUBBER, at: [x, y - 0.035, z], shade: false }, 8);
  }
}

/** A round emblem in the seat colour with a pale ring: the kart's racing badge. */
function badge(s: GeoBuilder, c: KartColors, at: V3, rot: V3, r: number, mirror = false): void {
  if (s.lod === 0) return;
  s.cyl(r, r, 0.016, { color: '#f4f6ff', gloss: 0.9, at, rot, mirror, shade: false, cast: false }, 8);
  s.cyl(r * 0.68, r * 0.68, 0.024, { color: c.accent, glow: 0.7, at, rot, mirror, cast: false }, 6);
}

/** A dark vent in the tail with metal slats: something to look at between the thrusters. */
function rearVent(s: GeoBuilder, at: V3, w: number, h: number): void {
  if (s.lod === 0) return;
  s.rbox(w, h, 0.05, 0.024, { color: RUBBER, gloss: 0.1, at, shade: false });
  if (s.lod < 2) return;
  for (const dy of [-0.22, 0.22]) {
    s.box(w * 0.8, h * 0.16, 0.03, {
      color: METAL,
      gloss: 0.8,
      at: [at[0], at[1] + dy * h, at[2] + 0.025],
      shade: false,
      cast: false,
    });
  }
}

/** A low wind deflector ahead of the cockpit: tinted glass that catches the light. */
function windscreen(s: GeoBuilder, at: V3, scale: V3): void {
  if (s.lod === 0) return;
  s.dome(1, { color: '#6fd0ff', gloss: 1, glow: 0.12, at, scale, shade: false }, 0.25, 8);
}

function sec(z: number, w: number, y0: number, y1: number, n = 2.6): Section {
  return { z, w, y0, y1, n };
}

function buildLight(s: GeoBuilder, g: GeoBuilder, c: KartColors, L: ChassisLayout): void {
  // The Stinger: a teardrop hull, a wind deflector, outrigger booms on stub wings, a V-tail.
  const hull: Section[] = [
    sec(-1.12, 0.02, 0.37, 0.4, 2.2),
    sec(-1.0, 0.12, 0.31, 0.46, 2.2),
    sec(-0.7, 0.22, 0.27, 0.53, 2.4),
    sec(-0.38, 0.31, 0.25, 0.62, 2.8),
    sec(-0.05, 0.36, 0.24, 0.57, 3),
    sec(0.32, 0.37, 0.25, 0.58, 3),
    sec(0.56, 0.35, 0.27, 0.76, 2.8),
    sec(0.8, 0.31, 0.3, 0.8, 2.6),
    sec(0.98, 0.27, 0.32, 0.76, 2.4),
  ];
  s.loft(hull, { color: c.body, gloss: 0.95, around: [8, 10, 18][s.lod] });
  s.loft(hull.slice(0, 4), { color: c.accent, glow: 0.9, arc: [-0.07, 0.07], lift: 0.012 });
  windscreen(s, [0, 0.585, -0.33], [0.23, 0.15, 0.2]);
  // Outrigger booms and the stub wings that carry them.
  const boom: Section[] = [
    sec(-0.42, 0.02, 0.32, 0.36, 2.2),
    sec(-0.3, 0.1, 0.26, 0.42, 2.4),
    sec(0.3, 0.13, 0.24, 0.45, 2.6),
    sec(0.82, 0.12, 0.25, 0.44, 2.6),
    sec(0.93, 0.08, 0.28, 0.42, 2.4),
  ];
  s.loft(boom, { color: c.trim, gloss: 0.85, at: [0.5, 0, 0], mirror: true, around: [6, 6, 8][s.lod] });
  s.rbox(0.34, 0.07, 0.34, 0.03, { color: c.body, gloss: 0.9, at: [0.36, 0.37, 0.3], mirror: true });
  s.rbox(0.03, 0.05, 0.9, 0.014, { color: c.accent, glow: 1, at: [0.635, 0.36, 0.28], mirror: true });
  // V-tail with glowing tips.
  const tail: [number, number][] = [
    [-0.16, 0],
    [0.3, 0],
    [-0.1, 0.46],
    [-0.28, 0.46],
  ];
  fin(s, tail, 0.1, [0.22, 0.7, 0.72], 0.66, c.body);
  fin(
    s,
    [
      [-0.27, 0.38],
      [-0.03, 0.38],
      [-0.1, 0.47],
      [-0.285, 0.47],
    ],
    0.12,
    [0.22, 0.7, 0.72],
    0.66,
    c.accent,
    1,
  );
  if (s.lod > 0) s.rbox(0.44, 0.03, 1.1, 0.012, { color: c.accent, glow: 1, at: [0, 0.245, 0.2] });
  g.halo(0.8, { color: c.accent, glow: 0.16, at: [0, 0.16, 0.2], scale: [0.8, 0.22, 1.5] });
  badge(s, c, [0.375, 0.44, 0.12], [0, 0, HALF_PI], 0.1, true);
  if (s.lod === 2) {
    // A pitot probe on the nose, bolts on the booms, and a brace between the tail fins.
    s.tube(
      [
        [0, 0.39, -1.1],
        [0, 0.4, -1.2],
      ],
      [0.016, 0.008],
      { color: METAL, gloss: 0.9 },
      4,
    );
    for (const z of [-0.1, 0.25, 0.6]) {
      s.gem(0.02, { color: METAL, gloss: 1, at: [0.5, 0.452, z], mirror: true, shade: false });
    }
    s.tube(
      [
        [-0.34, 0.86, 0.8],
        [0, 0.8, 0.84],
        [0.34, 0.86, 0.8],
      ],
      0.025,
      { color: METAL, gloss: 0.8 },
      5,
    );
  }
  hoverPod(s, g, c, 0, -0.74, 0.19);
  hoverPod(s, g, c, 0.5, 0.58, 0.21);
  thruster(s, g, c, 0, L.nozzle[1], L.nozzle[2], 0.27, 0.46);
  flames(g, 0, L.nozzle[1], L.nozzle[2], 0.27);
  fan(s, c, L, 0.2);
  tailLamp(s, g, 0.5, 0.35, 0.93, 0.13, 0.09);
  headLamp(s, g, 0.5, 0.35, -0.34, 0.055);
}

function buildMedium(s: GeoBuilder, g: GeoBuilder, c: KartColors, L: ChassisLayout): void {
  // The Comet: a rounded hull with a nose wing, intake pods, twin thrusters and a rear wing.
  const hull: Section[] = [
    sec(-1.19, 0.05, 0.37, 0.42, 2.2),
    sec(-1.06, 0.25, 0.3, 0.52, 2.4),
    sec(-0.76, 0.41, 0.26, 0.63, 2.6),
    sec(-0.4, 0.5, 0.24, 0.72, 2.8),
    sec(-0.02, 0.54, 0.24, 0.63, 3),
    sec(0.4, 0.55, 0.25, 0.65, 3),
    sec(0.68, 0.51, 0.27, 0.82, 2.8),
    sec(0.98, 0.45, 0.3, 0.78, 2.6),
    sec(1.1, 0.36, 0.34, 0.72, 2.4),
  ];
  s.loft(hull, { color: c.body, gloss: 0.95, around: [8, 10, 18][s.lod] });
  s.loft(hull.slice(0, 4), { color: c.accent, glow: 0.9, arc: [-0.06, 0.06], lift: 0.012 });
  windscreen(s, [0, 0.685, -0.37], [0.34, 0.17, 0.24]);
  // Intake pods along the flanks, open at the front.
  const pod: Section[] = [
    sec(-0.62, 0.13, 0.27, 0.53, 3),
    sec(-0.5, 0.16, 0.24, 0.57, 3),
    sec(0.3, 0.18, 0.24, 0.58, 3),
    sec(0.85, 0.15, 0.26, 0.54, 2.8),
    sec(0.98, 0.08, 0.31, 0.48, 2.4),
  ];
  s.loft(pod, { color: c.trim, gloss: 0.85, at: [0.64, 0, 0], mirror: true, around: [6, 6, 8][s.lod] });
  if (s.lod > 0) {
    s.pip(1, {
      color: RUBBER,
      gloss: 0,
      at: [0.64, 0.4, -0.6],
      scale: [0.11, 0.11, 0.05],
      mirror: true,
      shade: false,
    });
  }
  s.rbox(0.035, 0.06, 1.1, 0.016, { color: c.accent, glow: 1, at: [0.825, 0.42, 0.14], mirror: true });
  // Nose wing.
  s.rbox(1.16, 0.055, 0.24, 0.025, { color: c.trim, gloss: 0.85, at: [0, 0.3, -0.98] });
  if (s.lod === 2)
    s.rbox(0.05, 0.14, 0.28, 0.02, { color: c.body, gloss: 0.9, at: [0.58, 0.33, -0.98], mirror: true });
  // Rear wing on two struts, end plates, and the band of seat colour across its trailing edge.
  s.tube(
    s.lod === 2
      ? [
          [0.3, 0.74, 0.86],
          [0.32, 0.9, 0.98],
          [0.32, 1.02, 1.03],
        ]
      : [
          [0.3, 0.74, 0.88],
          [0.32, 1.02, 1.03],
        ],
    0.038,
    { color: METAL, gloss: 0.7, mirror: true },
    5,
  );
  s.rbox(1.44, 0.075, 0.36, 0.035, { color: c.body, gloss: 0.95, at: [0, 1.04, 1.02], rot: [0.1, 0, 0] });
  s.rbox(1.36, 0.06, 0.07, 0.025, { color: c.accent, glow: 1, at: [0, 1.03, 1.2] });
  fin(
    s,
    [
      [-0.26, -0.1],
      [0.2, -0.06],
      [0.14, 0.14],
      [-0.26, 0.2],
    ],
    0.06,
    [0.73, 1.02, 1.0],
    0,
    c.trim,
  );
  if (s.lod > 0) s.rbox(0.74, 0.03, 1.5, 0.012, { color: c.accent, glow: 1, at: [0, 0.235, 0.05] });
  g.halo(1, { color: c.accent, glow: 0.16, at: [0, 0.16, 0.05], scale: [0.95, 0.2, 1.5] });
  badge(s, c, [0, 0.665, -0.75], [0.3, 0, 0], 0.12);
  rearVent(s, [0, 0.665, 1.1], 0.34, 0.1);
  if (s.lod === 2) {
    // Fuel hoses from the engine deck to the thrusters, and bolts along the wing.
    s.tube(
      [
        [0.2, 0.8, 0.86],
        [0.26, 0.84, 1.0],
        [0.32, 0.74, 1.06],
      ],
      0.032,
      { color: RUBBER, gloss: 0.3, mirror: true },
      5,
    );
    for (const x of [0.2, 0.45, 0.62]) {
      s.gem(0.022, { color: METAL, gloss: 1, at: [x, 1.085, 0.94], mirror: true, shade: false });
    }
  }
  hoverPod(s, g, c, 0.44, -0.74, 0.2);
  hoverPod(s, g, c, 0.62, 0.68, 0.22);
  thruster(s, g, c, 0.32, L.nozzle[1], L.nozzle[2], 0.23, 0.46);
  flames(g, 0.32, L.nozzle[1], L.nozzle[2], 0.23);
  fan(s, c, L, 0.17);
  tailLamp(s, g, 0.64, 0.42, 1.0, 0.16, 0.1);
  headLamp(s, g, 0.25, 0.43, -1.07, 0.06);
}

function buildHeavy(s: GeoBuilder, g: GeoBuilder, c: KartColors, L: ChassisLayout): void {
  // The Rhino: a blunt, tall hull, fenders over fat hover pods, a bull bar, a roll hoop, stacks.
  const hull: Section[] = [
    sec(-1.26, 0.44, 0.36, 0.52, 4),
    sec(-1.14, 0.58, 0.29, 0.68, 4),
    sec(-0.74, 0.63, 0.26, 0.83, 3.6),
    sec(-0.36, 0.65, 0.26, 0.88, 3.4),
    sec(0.0, 0.66, 0.27, 0.77, 3.4),
    sec(0.44, 0.66, 0.28, 0.79, 3.4),
    sec(0.76, 0.64, 0.3, 0.99, 3.4),
    sec(1.08, 0.6, 0.32, 0.96, 3.2),
    sec(1.2, 0.5, 0.37, 0.88, 3),
  ];
  s.loft(hull, { color: c.body, gloss: 0.95, around: [8, 10, 18][s.lod] });
  s.loft(hull.slice(1, 4), { color: c.accent, glow: 0.9, arc: [-0.03, 0.03], lift: 0.012 });
  windscreen(s, [0, 0.845, -0.36], [0.42, 0.17, 0.24]);
  // Fenders.
  s.ball(
    1,
    { color: c.trim, gloss: 0.85, at: [0.72, 0.42, -0.66], scale: [0.25, 0.24, 0.42], mirror: true },
    2,
  );
  s.ball(
    1,
    { color: c.trim, gloss: 0.85, at: [0.72, 0.45, 0.7], scale: [0.27, 0.27, 0.46], mirror: true },
    2,
  );
  s.rbox(0.04, 0.06, 0.6, 0.018, { color: c.accent, glow: 1, at: [0.975, 0.47, 0.7], mirror: true });
  // Bull bar and grille.
  s.tube(
    [
      [-0.84, 0.36, -0.96],
      [-0.66, 0.36, -1.24],
      [0, 0.36, -1.3],
      [0.66, 0.36, -1.24],
      [0.84, 0.36, -0.96],
    ],
    0.065,
    { color: METAL, gloss: 0.85 },
  );
  s.rbox(0.62, 0.2, 0.06, 0.025, { color: RUBBER, at: [0, 0.5, -1.245], rot: [-0.25, 0, 0], shade: false });
  const slats = s.lod === 0 ? 2 : 3;
  // (Two slats on Low.)
  for (let i = 0; i < slats; i++) {
    s.rbox(0.5, 0.028, 0.04, 0.012, {
      color: c.accent,
      glow: 1,
      at: [0, 0.45 + (i * 0.11) / (slats - 1), -1.27 + i * 0.012],
    });
  }
  // Roll hoop behind the seat, exhaust stacks, duck tail with the band of seat colour.
  s.tube(
    [
      [-0.5, 0.78, 0.5],
      [-0.44, 1.22, 0.56],
      [0, 1.36, 0.6],
      [0.44, 1.22, 0.56],
      [0.5, 0.78, 0.5],
    ],
    0.055,
    { color: METAL, gloss: 0.85 },
  );
  s.tube(
    s.lod === 0
      ? [
          [0.5, 0.86, 0.78],
          [0.56, 1.24, 1.0],
        ]
      : [
          [0.5, 0.86, 0.78],
          [0.54, 1.08, 0.86],
          [0.56, 1.24, 1.02],
        ],
    [0.06, 0.065, 0.08],
    { color: METAL, gloss: 0.8, mirror: true },
  );
  if (s.lod > 0) s.gem(0.07, { color: RUBBER, at: [0.565, 1.27, 1.05], mirror: true, shade: false });
  s.rbox(1.36, 0.09, 0.32, 0.04, { color: c.body, gloss: 0.95, at: [0, 1.0, 1.14], rot: [0.22, 0, 0] });
  s.rbox(1.26, 0.065, 0.07, 0.028, { color: c.accent, glow: 1, at: [0, 0.975, 1.3] });
  if (s.lod > 0) s.rbox(0.9, 0.03, 1.8, 0.012, { color: c.accent, glow: 1, at: [0, 0.255, 0.05] });
  g.halo(1.1, { color: c.accent, glow: 0.16, at: [0, 0.16, 0.05], scale: [1, 0.2, 1.5] });
  badge(s, c, [0, 0.842, -0.8], [0.13, 0, 0], 0.13);
  rearVent(s, [0, 0.82, 1.205], 0.44, 0.11);
  if (s.lod === 2) {
    // Lamps on the roll hoop, bolts on the fenders and the duck tail.
    s.gem(0.05, { color: LAMP, glow: 1, at: [0.22, 1.37, 0.585], mirror: true });
    for (const z of [0.45, 0.7, 0.95]) {
      s.gem(0.024, { color: METAL, gloss: 1, at: [0.72, 0.725, z], mirror: true, shade: false });
    }
    for (const x of [0.25, 0.52]) {
      s.gem(0.024, { color: METAL, gloss: 1, at: [x, 1.075, 1.05], mirror: true, shade: false });
    }
  }
  hoverPod(s, g, c, 0.72, -0.66, 0.24);
  hoverPod(s, g, c, 0.72, 0.7, 0.26);
  thruster(s, g, c, 0.36, L.nozzle[1], L.nozzle[2], 0.3, 0.52);
  flames(g, 0.36, L.nozzle[1], L.nozzle[2], 0.3);
  fan(s, c, L, 0.2);
  tailLamp(s, g, 0.74, 0.5, 1.15, 0.18, 0.11);
  headLamp(s, g, 0.4, 0.54, -1.25, 0.085);
}

/** Adds the kart body for a weight class to the solid and glow builders. */
export function buildChassis(
  weight: WeightClass,
  solid: GeoBuilder,
  glow: GeoBuilder,
  colors: KartColors,
): ChassisLayout {
  const L = CHASSIS[weight];
  if (weight === 'light') buildLight(solid, glow, colors, L);
  else if (weight === 'medium') buildMedium(solid, glow, colors, L);
  else buildHeavy(solid, glow, colors, L);
  cockpit(solid, colors, L);
  return L;
}
