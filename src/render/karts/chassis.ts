/**
 * The three hover-kart bodies. Light is a narrow dart with one thruster, medium a rounded cruiser
 * with side pods and a wing, heavy a wide hauler with fenders, a bumper and a roll bar: the class
 * reads from the outline alone.
 *
 * Model space: origin on the ground under the kart's centre, +Y up, -Z forward, +X right.
 */
import { Color } from 'three';
import type { WeightClass } from '@/core/types';
import type { GeoBuilder, V3 } from './builder';

/** Bones shared by every kart. The pilot's own joints are PILOT, HEAD, ARM and FEATURE. */
export const Bone = {
  Root: 0,
  Pilot: 1,
  Head: 2,
  Arm: 3,
  Feature: 4,
  /** Scaled up from nothing while braking. */
  Brake: 5,
  /** Stretched along Z with speed. */
  Flame: 6,
  Boost: 7,
  Beam: 8,
  Warp: 9,
} as const;
export const BONE_COUNT = 10;

export interface KartColors {
  /** The pilot's body colour. */
  body: string;
  /** The pilot's secondary colour. */
  trim: string;
  /** The lobby seat's colour: stripes, lamps and underglow, so players can find themselves. */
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
}

const DARK = '#1a1c2c';
const METAL = '#727a99';
const BRAKE_RED = '#ff2a3c';
const HALF_PI = Math.PI / 2;

export const CHASSIS: Record<WeightClass, ChassisLayout> = {
  light: {
    seat: [0, 0.5, 0.18],
    pilotScale: 0.88,
    nozzle: [0, 0.52, 1.08],
    spark: [0.5, 0.12, 0.85],
    engine: [0, 0.75, 0.8],
    iconY: 1.95,
    halfWidth: 0.66,
    halfLength: 1.1,
  },
  medium: {
    seat: [0, 0.56, 0.12],
    pilotScale: 1,
    nozzle: [0, 0.52, 1.2],
    spark: [0.66, 0.12, 0.9],
    engine: [0, 0.8, 0.85],
    iconY: 2.15,
    halfWidth: 0.8,
    halfLength: 1.2,
  },
  heavy: {
    seat: [0, 0.68, 0.1],
    pilotScale: 1.12,
    nozzle: [0, 0.62, 1.3],
    spark: [0.78, 0.12, 0.95],
    engine: [0, 0.95, 0.9],
    iconY: 2.4,
    halfWidth: 0.9,
    halfLength: 1.28,
  },
};

/** A hover pad: dark housing with a glowing ring underneath in the seat colour. */
function hoverPad(s: GeoBuilder, c: KartColors, x: number, z: number, r: number): void {
  const mirror = x !== 0;
  s.cyl(r, r * 0.8, 0.1, { color: DARK, at: [x, 0.2, z], mirror });
  s.cyl(r * 0.72, r * 0.5, 0.05, { color: c.accent, glow: 1, at: [x, 0.13, z], mirror });
}

/** A thruster: metal barrel pointing back, ending at `nozzleZ`, with a glowing ring in the seat colour. */
function thruster(
  s: GeoBuilder,
  c: KartColors,
  x: number,
  y: number,
  nozzleZ: number,
  r: number,
  len: number,
): void {
  const mirror = x !== 0;
  s.cyl(r, r * 0.72, len, { color: METAL, at: [x, y, nozzleZ - len / 2], rot: [HALF_PI, 0, 0], mirror });
  s.torus(r * 0.98, r * 0.16, { color: c.accent, glow: 1, at: [x, y, nozzleZ - 0.04], mirror });
  s.cyl(r * 0.7, r * 0.7, 0.03, {
    color: '#0a0b14',
    at: [x, y, nozzleZ + 0.005],
    rot: [HALF_PI, 0, 0],
    mirror,
  });
}

/** Ion flame and boost flame behind one thruster; both taper out towards +Z and scale about the nozzle. */
function flames(g: GeoBuilder, x: number, y: number, nozzleZ: number, r: number): void {
  const mirror = x !== 0;
  const flame = (radius: number, len: number, color: string, glow: number, bone: number): void => {
    g.cone(
      radius,
      len,
      { color, glow, fade: 0, at: [x, y, nozzleZ + len / 2], rot: [HALF_PI, 0, 0], bone, mirror },
      6,
      false,
    );
  };
  flame(r * 0.78, 0.8, '#2f7dff', 0.9, Bone.Flame);
  flame(r * 0.42, 0.55, '#bfeaff', 1, Bone.Flame);
  flame(r * 1.25, 1.5, '#ff6a1a', 1, Bone.Boost);
  flame(r * 0.7, 1.05, '#fff1a8', 1.2, Bone.Boost);
}

/** Brake lamps: a dim lens that is always there and a bright one (plus halo) on the Brake bone. */
function brakeLamp(s: GeoBuilder, g: GeoBuilder, x: number, y: number, z: number, w: number): void {
  const mirror = x !== 0;
  s.box(w, 0.1, 0.05, { color: '#5a1019', glow: 0.2, at: [x, y, z], mirror });
  s.box(w * 1.1, 0.13, 0.05, { color: BRAKE_RED, glow: 1, at: [x, y, z + 0.02], bone: Bone.Brake, mirror });
  g.bead(w, {
    color: BRAKE_RED,
    glow: 0.75,
    at: [x, y, z + 0.06],
    scale: [1.1, 0.8, 0.4],
    bone: Bone.Brake,
    mirror,
  });
}

/** Seat back, dark cockpit floor and a little steering yoke. */
function cockpit(s: GeoBuilder, c: KartColors, seat: V3, scale: number): void {
  const [x, y, z] = seat;
  s.box(0.56 * scale, 0.08, 0.7 * scale, { color: DARK, at: [x, y - 0.02, z - 0.1 * scale] });
  s.box(0.5 * scale, 0.5 * scale, 0.1, {
    color: c.trim,
    at: [x, y + 0.2 * scale, z + 0.3 * scale],
    rot: [0.18, 0, 0],
  });
  s.cyl(
    0.025,
    0.025,
    0.3 * scale,
    { color: METAL, at: [x, y + 0.14 * scale, z - 0.46 * scale], rot: [-0.7, 0, 0] },
    4,
  );
  s.box(0.3 * scale, 0.05, 0.05, { color: DARK, at: [x, y + 0.26 * scale, z - 0.36 * scale] });
}

/** The carrier beam and the warp shell: only their bones' scale decides whether they show. */
function stateGlows(g: GeoBuilder, L: ChassisLayout): void {
  g.cyl(
    0.22,
    L.halfWidth * 1.5,
    7,
    { color: '#8fe9ff', glow: 0.13, fade: 0.15, at: [0, 3.6, 0], bone: Bone.Beam },
    10,
    false,
  );
  g.torus(L.halfWidth * 1.35, 0.05, {
    color: '#c9f6ff',
    glow: 0.9,
    at: [0, 0.16, 0],
    rot: [HALF_PI, 0, 0],
    bone: Bone.Beam,
  });
  g.ball(1, {
    color: '#ff4fd8',
    glow: 0.5,
    fresnel: true,
    at: [0, 0.75, 0.1],
    scale: [L.halfWidth * 1.35, 0.95, L.halfLength * 1.5],
    bone: Bone.Warp,
  });
  g.cone(
    L.halfWidth * 0.9,
    2.6,
    {
      color: '#a54dff',
      glow: 0.3,
      fade: 0,
      at: [0, 0.7, L.halfLength + 1.3],
      rot: [HALF_PI, 0, 0],
      bone: Bone.Warp,
    },
    8,
    false,
  );
}

function buildLight(s: GeoBuilder, g: GeoBuilder, c: KartColors, L: ChassisLayout): void {
  // A dart: slim hull, long pointed nose, outrigger skids, one central thruster, twin canted fins.
  s.box(0.78, 0.26, 1.45, { color: c.body, at: [0, 0.42, 0.15] });
  s.cone(0.4, 0.95, { color: c.body, at: [0, 0.42, -1.02], rot: [-HALF_PI, 0, 0], scale: [1, 1, 0.34] }, 6);
  s.box(0.16, 0.03, 1.5, { color: c.accent, glow: 0.8, at: [0, 0.56, -0.55], rot: [0.09, 0, 0] });
  s.box(0.14, 0.14, 1.05, { color: c.trim, at: [0.5, 0.33, 0.3], mirror: true });
  s.box(0.03, 0.05, 0.9, { color: c.accent, glow: 1, at: [0.58, 0.36, 0.3], mirror: true });
  s.box(0.3, 0.05, 0.12, { color: c.trim, at: [0.32, 0.36, 0.1], mirror: true });
  s.box(0.05, 0.34, 0.42, { color: c.body, at: [0.37, 0.7, 0.86], rot: [0.35, 0, -0.28], mirror: true });
  s.box(0.06, 0.1, 0.34, {
    color: c.accent,
    glow: 0.9,
    at: [0.42, 0.88, 0.92],
    rot: [0.35, 0, -0.28],
    mirror: true,
  });
  s.box(0.66, 0.06, 0.06, { color: c.accent, glow: 0.9, at: [0, 0.57, 0.86] });
  s.box(0.5, 0.03, 1.2, { color: c.accent, glow: 1, at: [0, 0.285, 0.2] });
  hoverPad(s, c, 0, -0.75, 0.2);
  hoverPad(s, c, 0.5, 0.62, 0.2);
  thruster(s, c, 0, L.nozzle[1], L.nozzle[2], 0.25, 0.5);
  flames(g, 0, L.nozzle[1], L.nozzle[2], 0.25);
  brakeLamp(s, g, 0.28, 0.38, 0.9, 0.2);
}

function buildMedium(s: GeoBuilder, g: GeoBuilder, c: KartColors, L: ChassisLayout): void {
  // A cruiser: rounded pod hull, tubular side pods, twin thrusters and a rear wing on struts.
  s.ball(1, { color: c.body, at: [0, 0.46, -0.05], scale: [0.62, 0.27, 1.18] });
  s.box(0.95, 0.12, 1.7, { color: DARK, at: [0, 0.3, 0.05] });
  s.box(0.2, 0.03, 0.95, { color: c.accent, glow: 0.8, at: [0, 0.665, -0.62], rot: [0.19, 0, 0] });
  s.cyl(0.17, 0.17, 1.35, { color: c.trim, at: [0.64, 0.4, 0.12], rot: [HALF_PI, 0, 0], mirror: true });
  s.cone(0.17, 0.32, { color: c.trim, at: [0.64, 0.4, -0.71], rot: [-HALF_PI, 0, 0], mirror: true });
  s.box(0.035, 0.06, 1.1, { color: c.accent, glow: 1, at: [0.81, 0.42, 0.12], mirror: true });
  s.box(0.2, 0.08, 0.3, { color: c.body, at: [0.5, 0.42, 0.3], mirror: true });
  s.box(0.06, 0.42, 0.16, { color: METAL, at: [0.42, 0.78, 0.98], rot: [0.25, 0, 0], mirror: true });
  s.box(1.4, 0.06, 0.34, { color: c.body, at: [0, 1.0, 1.05] });
  s.box(0.06, 0.2, 0.4, { color: c.accent, glow: 0.9, at: [0.7, 1.04, 1.05], mirror: true });
  s.box(0.8, 0.03, 1.5, { color: c.accent, glow: 1, at: [0, 0.23, 0.05] });
  hoverPad(s, c, 0.5, -0.7, 0.2);
  hoverPad(s, c, 0.5, 0.75, 0.22);
  thruster(s, c, 0.34, L.nozzle[1], L.nozzle[2], 0.22, 0.5);
  flames(g, 0.34, L.nozzle[1], L.nozzle[2], 0.22);
  brakeLamp(s, g, 0, 0.74, 1.16, 0.4);
}

function buildHeavy(s: GeoBuilder, g: GeoBuilder, c: KartColors, L: ChassisLayout): void {
  // A hauler: slab hull with a sloped bonnet, a bumper bar, four fenders, fat thrusters, a roll bar.
  const shade = `#${new Color(c.body).lerp(new Color(DARK), 0.4).getHexString()}`;
  s.box(1.2, 0.42, 1.75, { color: c.body, at: [0, 0.52, 0.15] });
  s.box(1.1, 0.3, 0.75, { color: c.body, at: [0, 0.5, -0.9], rot: [0.32, 0, 0] });
  s.box(0.3, 0.03, 0.8, { color: c.accent, glow: 0.8, at: [0, 0.7, -0.92], rot: [0.32, 0, 0] });
  s.box(1.7, 0.2, 0.22, { color: c.trim, at: [0, 0.36, -1.24] });
  s.box(0.26, 0.1, 0.05, { color: c.accent, glow: 1, at: [0.6, 0.38, -1.36], mirror: true });
  s.box(0.36, 0.3, 0.66, { color: shade, at: [0.74, 0.44, -0.62], mirror: true });
  s.box(0.38, 0.34, 0.72, { color: shade, at: [0.74, 0.46, 0.72], mirror: true });
  s.box(1.0, 0.06, 0.08, { color: c.accent, glow: 0.9, at: [0, 0.76, 1.0] });
  s.box(0.04, 0.07, 0.6, { color: c.accent, glow: 1, at: [0.935, 0.5, 0.72], mirror: true });
  s.box(0.04, 0.07, 0.5, { color: c.accent, glow: 1, at: [0.925, 0.48, -0.62], mirror: true });
  s.torus(0.5, 0.06, { color: c.accent, glow: 0.7, at: [0, 0.74, 0.62] }, Math.PI);
  s.box(0.12, 0.5, 0.12, { color: METAL, at: [0.26, 1.0, 1.02], rot: [0.2, 0, 0], mirror: true });
  s.box(1.0, 0.03, 1.9, { color: c.accent, glow: 1, at: [0, 0.29, 0.1] });
  hoverPad(s, c, 0.74, -0.62, 0.24);
  hoverPad(s, c, 0.74, 0.72, 0.26);
  thruster(s, c, 0.4, L.nozzle[1], L.nozzle[2], 0.3, 0.56);
  flames(g, 0.4, L.nozzle[1], L.nozzle[2], 0.3);
  brakeLamp(s, g, 0.74, 0.5, 1.09, 0.3);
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
  cockpit(solid, colors, L.seat, L.pilotScale);
  stateGlows(glow, L);
  return L;
}
