/**
 * The eight hover karts, sculpted like die-cast toys. Three weight classes share a chassis (light:
 * a slim hull with one engine; medium: a rounded cruiser with flank pods and twin thrusters;
 * heavy: a wide hauler with fenders, a roll hoop and exhaust stacks), and every pilot's kart has
 * its own proportions, nose and one big part nobody else has:
 *
 *   Pix       a retro rocket: porthole nose, hull bands, three swept fins
 *   Blip      a flying saucer: a wide rim with running lights and two trailing feelers
 *   Sprocket  a brass gyro-kart: boiler, smoke stacks and a caged propeller instead of a jet
 *   Nova      a twin-boom tail carrying an arched wing, wraparound visor
 *   Zazz      two cat-ear tail fins, whisker canards, a split screen
 *   Mimi      an arched hoop with bubble ends, a round bumper nose
 *   Rook      castle-turret fenders, a ram prow, a battlement for a wing
 *   Boulder   a tipper bed full of glowing ore behind a bull bar
 *
 * The REAR is the side the player looks at all race, so that is where the detail goes: the wing,
 * thruster bells with a rounded lip, tail lamps, a number plate with the seat's number, stacks.
 *
 * Model space: origin on the ground under the kart's centre, +Y up, -Z forward, +X right.
 */
import { Color, type Vector3 } from 'three';
import { PILOTS } from '@/core/catalog';
import type { PilotId, WeightClass } from '@/core/types';
import type { GeoBuilder, PartOpts, Section, V3 } from './builder';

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
  /** Eyebrows: up in surprise on a hit, down and set on a boost. */
  Brow: 13,
  /** The pilot's signal (a lamp, a screen icon, hot crystals): scaled up from nothing to show it. */
  Signal: 14,
} as const;
export const BONE_COUNT = 15;

export interface KartColors {
  /** The pilot's body colour. */
  body: string;
  /** The pilot's secondary colour. */
  trim: string;
  /**
   * The lobby seat's colour, and the one colour that glows: seat shell, neon trim, nozzle rings,
   * idle flame, windscreen tint, underglow, so players can find themselves.
   */
  accent: string;
  /** The kart's second paint colour (pods, fenders, fins). Defaults to `trim`. */
  panel?: string;
  /** The lobby seat, 0..7: its number (seat + 1) is on the plate at the back. */
  seat?: number;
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
  /** Half the body width and length, for the shield bubble and the warp streaks. */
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
const METAL = '#7f87a8';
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
    fan: [0, 0.81, 0.72],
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

const mixA = new Color();
const mixB = new Color();
function mix(a: string, b: string, t: number): string {
  return `#${mixA.set(a).lerp(mixB.set(b), t).getHexString()}`;
}

/** Width, height and length of each pilot's kart relative to its class: no two have the same outline. */
const PROPORTION: Record<PilotId, V3> = {
  pix: [0.95, 1, 1.06],
  blip: [1.08, 0.97, 0.92],
  sprocket: [1, 1.05, 0.97],
  nova: [1, 1, 1],
  zazz: [0.94, 0.97, 1.07],
  mimi: [1.06, 1.02, 0.94],
  rook: [0.98, 1, 1.04],
  boulder: [1.04, 1, 0.97],
};

const layouts = new Map<PilotId, ChassisLayout>();

/** Where things are on one pilot's kart: the class layout in that kart's proportions. */
export function kartLayout(pilot: PilotId): ChassisLayout {
  let layout = layouts.get(pilot);
  if (!layout) {
    const base = CHASSIS[PILOTS[pilot].weight];
    const k = PROPORTION[pilot];
    const m = (p: V3): V3 => [p[0] * k[0], p[1] * k[1], p[2] * k[2]];
    layout = {
      ...base,
      ...seatOf(m(base.seat), base.pilotScale),
      nozzle: m(base.nozzle),
      spark: m(base.spark),
      engine: m(base.engine),
      fan: m(base.fan),
      halfWidth: base.halfWidth * k[0],
      halfLength: base.halfLength * k[2],
      // Rook's bigger head and horns stand taller than the other heavy pilot.
      iconY: base.iconY + (pilot === 'rook' ? 0.1 : 0),
    };
    layouts.set(pilot, layout);
  }
  return layout;
}

/**
 * A hover pod: a dark dome over a rounded rim, a skirt of light in the seat colour underneath, and
 * a short strut up to the hull at `mount` so it never reads as a loose puck.
 */
function hoverPod(
  s: GeoBuilder,
  g: GeoBuilder,
  c: KartColors,
  x: number,
  z: number,
  r: number,
  mount: V3 | null,
): void {
  const mirror = x !== 0;
  const sides = [6, 9, 14][s.lod] as number;
  // Open underneath: nobody looks up at a pod.
  s.lathe(
    s.lod === 2
      ? [
          [r * 0.62, 0.02],
          [r, 0.08],
          [r * 0.9, 0.15],
          [r * 0.5, 0.2],
          [0, 0.215],
        ]
      : s.lod === 1
        ? [
            [r * 0.66, 0.02],
            [r, 0.085],
            [r * 0.74, 0.18],
            [0, 0.215],
          ]
        : [
            [r * 0.8, 0.03],
            [r, 0.08],
            [r * 0.7, 0.19],
            [0, 0.21],
          ],
    { color: DARK, gloss: 0.5, at: [x, 0.08, z], mirror, crease: 62 },
    sides,
  );
  // The skirt of light: wider at the top, so it shows from the side and from above.
  s.band(r * 1.04, r * 0.78, 0.05, { color: c.accent, glow: 1, at: [x, 0.125, z], mirror }, sides);
  if (mount) {
    s.tube([mount, [x, 0.25, z]], [0.085, 0.055], { color: METAL, gloss: 0.7, mirror, cast: true }, 4);
  }
  if (g.lod === 2) {
    g.band(
      r * 1.2,
      r * 0.72,
      0.12,
      { color: c.accent, glow: 0.5, fade: 0, at: [x, 0.05, z], rot: [Math.PI, 0, 0], mirror },
      8,
    );
  }
  // Without bloom the one wide halo under the kart stands in for a halo per pod.
}

/**
 * A thruster: a flared metal bell pointing back, ending at `nozzleZ`, with a fat rounded lip in
 * the seat colour and a throat that glows in it.
 */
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
  const sides = [7, 12, 14][s.lod] as number;
  // The front of the bell is inside the hull, so it is left open.
  s.lathe(
    s.lod === 2
      ? [
          [r * 0.62, 0],
          [r * 0.84, len * 0.22],
          [r * 0.76, len * 0.55],
          [r * 1.0, len * 0.96],
          [r * 0.86, len],
        ]
      : [
          [r * 0.7, 0],
          [r * 0.8, len * 0.52],
          [r * 1.0, len * 0.96],
          [r * 0.86, len],
        ],
    { color: METAL, gloss: 0.8, at, rot, mirror, crease: 50 },
    sides,
  );
  // Inside the bell: walls that go from dark at the lip to a hot core.
  s.lathe(
    [
      [0, len * 0.45],
      [r * 0.5, len * 0.5],
      [r * 0.88, len],
    ],
    {
      color: mix(c.accent, '#ffffff', 0.12),
      glow: 0.8,
      fade: 0.04,
      at,
      rot,
      mirror,
      cast: false,
      crease: 80,
    },
    sides,
  );
  if (s.lod === 0) {
    // A fat hoop stands in for the rounded lip where there are no triangles for one.
    s.band(
      r * 0.98,
      r * 1.16,
      len * 0.16,
      { color: c.accent, glow: 1, at: [x, y, nozzleZ - len * 0.1], rot, mirror },
      sides,
    );
  } else {
    s.torus(
      r * 1.03,
      r * 0.14,
      { color: c.accent, glow: 1, at: [x, y, nozzleZ - len * 0.08], mirror },
      Math.PI * 2,
      sides,
      s.lod === 2 ? 4 : 3,
    );
  }
}

/**
 * The plume behind one thruster. Cruising: a short flame in the seat colour round a white-hot
 * core, with shock diamonds. Boosting: a longer orange one. Both are light only (added to the
 * picture, soft at the outline, fading to nothing at the tip) and no wider than the nozzle, so they
 * trail behind and below the tail and never cover the body. They scale about the nozzle.
 */
function flames(g: GeoBuilder, c: KartColors, x: number, y: number, nozzleZ: number, r: number): void {
  const mirror = x !== 0;
  const sides = [6, 7, 8][g.lod] as number;
  const plume = (radius: number, len: number, color: string, glow: number, bone: number, n: number): void => {
    g.lathe(
      g.lod === 0
        ? [
            [radius * 0.8, 0],
            [radius * 0.82, len * 0.3],
            [0, len],
          ]
        : [
            [radius * 0.72, 0],
            [radius, len * 0.16],
            [radius * 0.66, len * 0.55],
            [0, len],
          ],
      {
        color,
        glow,
        fade: 0,
        soft: true,
        at: [x, y, nozzleZ],
        rot: [HALF_PI, 0, 0],
        bone,
        mirror,
        crease: 80,
      },
      n,
    );
  };
  // Shock diamonds: soft knots of light strung along the axis, smaller towards the tip.
  const diamonds = (len: number, color: string, bone: number, count: number): void => {
    for (let i = 0; i < count; i++) {
      g.gem(r * (0.3 - i * 0.07), {
        color,
        glow: 0.55 - i * 0.1,
        soft: true,
        at: [x, y, nozzleZ + len * (0.2 + i * 0.2)],
        scale: [1, 1, 0.6],
        bone,
        mirror,
      });
    }
  };
  const hot = mix(c.accent, '#ffffff', 0.7);
  plume(r * 0.8, 0.66, c.accent, 0.55, Bone.Flame, sides);
  if (g.lod > 0) plume(r * 0.4, 0.42, hot, 0.36, Bone.Flame, sides - 2);
  diamonds(0.66, hot, Bone.Flame, g.lod === 2 ? 3 : g.lod + 1);
  // The boost flame: the one thing on the kart that may feed the glow pass, and only along its
  // heart, so the glow is a streak behind the nozzle and never a ball round the kart.
  plume(r * 0.84, 1.3, '#ff6a1c', g.lod > 0 ? 1.2 : 0.62, Bone.Boost, sides - 1);
  if (g.lod > 0) plume(r * 0.4, 0.95, '#ffd27a', 1.5, Bone.Boost, sides - 2);
  if (g.lod > 0) diamonds(1.3, '#ffe9a8', Bone.Boost, g.lod);
  // The chase camera looks straight up the flame, whose walls are then edge-on and dim: a hot
  // heart sits in the nozzle's mouth, orange at its rim and pale gold in the middle, bright enough
  // to feed the glow pass and no wider than the nozzle. (Low has its halo ball instead.)
  if (g.lod > 0) {
g.gem(0.25, { color: '#ff6a1c', glow: 1.0, soft: true, at: [x, y, nozzleZ + 0.1], scale: [1, 1, 0.5], bone: Bone.Boost, mirror });
    g.gem(0.15, { color: '#ffe9a8', glow: 1.7, soft: true, at: [x, y, nozzleZ + 0.12], scale: [1, 1, 0.5], bone: Bone.Boost, mirror });
  }
  // Low has no glow pass: one soft ball of light on each flame, behind the nozzle ring so that it
  // does not bleach it. (halo() builds nothing on the other tiers.)
  g.halo(r * 1.4, { color: c.accent, glow: 0.15, at: [x, y, nozzleZ + 0.3], bone: Bone.Flame, mirror });
  g.halo(r * 1.5, { color: '#ff7a2a', glow: 0.2, at: [x, y, nozzleZ + 0.3], bone: Bone.Boost, mirror });
}

/** Tail lamps: a dim lens that is always lit and a bright one (plus halo) on the Brake bone. */
function tailLamp(s: GeoBuilder, g: GeoBuilder, x: number, y: number, z: number, w: number, h: number): void {
  const mirror = x !== 0;
  if (s.lod === 2)
    s.rbox(w * 1.3, h * 1.45, 0.06, h * 0.5, { color: METAL, gloss: 0.9, at: [x, y, z - 0.015], mirror });
  if (s.lod === 2)
    s.rbox(w, h, 0.08, Math.min(w, h) * 0.45, { color: '#c01a2c', glow: 0.6, at: [x, y, z], mirror });
  else s.box(w, h, 0.08, { color: '#c01a2c', glow: 0.6, at: [x, y, z], mirror });
  if (s.lod > 0) {
    s.box(w * 1.12, h * 1.15, 0.08, {
      color: BRAKE_RED,
      glow: 1,
      at: [x, y, z + 0.02],
      bone: Bone.Brake,
      mirror,
    });
  }
  // On Low the lamps glow by a halo of their own: a faint one always, a strong one under braking.
  g.halo(w * 1.3, { color: '#ff2a3c', glow: 0.22, at: [x, y, z + 0.05], mirror });
  g.halo(w * 1.5, { color: BRAKE_RED, glow: 0.45, at: [x, y, z + 0.05], bone: Bone.Brake, mirror });
}

/** A head lamp looking forward: dark bezel, warm lens. */
function headLamp(s: GeoBuilder, _g: GeoBuilder, x: number, y: number, z: number, r: number): void {
  const mirror = x !== 0;
  if (s.lod === 2) {
    s.cyl(r * 1.25, r * 1.1, 0.07, { color: DARK, at: [x, y, z + 0.02], rot: [HALF_PI, 0, 0], mirror }, 10);
  }
  if (s.lod === 0)
    s.gem(r * 1.15, { color: LAMP, glow: 1, at: [x, y, z - 0.01], scale: [1, 1, 0.5], mirror });
  else if (s.lod === 1) s.pip(r, { color: LAMP, glow: 1, at: [x, y, z - 0.015], scale: [1, 1, 0.5], mirror });
  else s.bead(r, { color: LAMP, glow: 1, at: [x, y, z - 0.015], scale: [1, 1, 0.5], mirror }, 1);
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

/** One station of a wing: distance from the centre line, height, chord centre (z), chord, thickness. */
type Station = readonly [x: number, y: number, z: number, chord: number, thick: number];

/**
 * A wing across the kart with a real aerofoil section, from the centre line out to the tip and
 * mirrored. It can arch, sweep and taper. `stripe` paints a band along the top, `edge` runs a neon
 * line along the trailing edge.
 */
function wing(s: GeoBuilder, half: readonly Station[], o: PartOpts, stripe?: string, edge?: string): void {
  const all: Station[] = [
    ...half
      .slice(1)
      .reverse()
      .map(([x, y, z, ch, t]): Station => [-x, y, z, ch, t]),
    ...half,
  ];
  const sections: Section[] = all.map(([x, y, z, ch, t]) => ({
    z: x,
    w: ch / 2,
    y0: y - t / 2,
    y1: y + t / 2,
    n: 2.3,
    x: -z,
  }));
  const rot: V3 = [0, HALF_PI, 0];
  s.loft(sections, { gloss: 0.9, rot, around: [6, 6, 8][s.lod], ...o });
  if (stripe && s.lod > 0) {
    s.loft(sections, { color: stripe, gloss: 0.9, rot, arc: [-0.1, 0.1], lift: 0.008, around: 10 });
  }
  if (edge) {
    // Through the tips and the centre only: the line bows with the wing.
    const ends = [all[0] as Station, all[(all.length - 1) / 2] as Station, all[all.length - 1] as Station];
    s.tube(
      ends.map(([x, y, z, ch]): V3 => [x, y, z + ch / 2 - 0.012]),
      0.024,
      { color: edge, glow: 1 },
      4,
    );
  }
}

const DIGITS: readonly string[] = ['bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgecd', 'abc', 'abcdefg'];

/**
 * The number plate at the back: a dark rounded plate leaning back by `tilt` so the chase camera
 * reads it, with the seat's number (1 to 8) lit in the seat colour.
 */
function numberPlate(s: GeoBuilder, c: KartColors, at: V3, tilt: number, size = 1): void {
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const rot: V3 = [-tilt, 0, 0];
  const place = (u: number, v: number, n: number): V3 => [
    at[0] + u,
    at[1] + v * cos + n * sin,
    at[2] - v * sin + n * cos,
  ];
  const w = 0.25 * size;
  const h = 0.22 * size;
  s.rbox(w, h, 0.04, 0.02, { color: RUBBER, gloss: 0.6, at, rot });
  if (s.lod === 2) {
    s.rbox(w * 1.14, h * 1.16, 0.025, 0.02, { color: METAL, gloss: 0.9, at: place(0, 0, -0.012), rot });
  }
  const H = 0.13 * size;
  const W = 0.075 * size;
  const t = 0.028 * size;
  if (s.lod === 0) {
    s.box(W + t, H, 0.02, { color: c.accent, glow: 1, at: place(0, 0, 0.02), rot });
    return;
  }
  const lit = DIGITS[(((c.seat ?? 0) % 8) + 8) % 8] ?? 'bc';
  const seg = (name: string, u: number, v: number, upright: boolean): void => {
    if (!lit.includes(name)) return;
    s.box(upright ? t : W + t, upright ? H / 2 + t : t, 0.02, {
      color: c.accent,
      glow: 1,
      at: place(u, v, 0.02),
      rot,
      cast: false,
    });
  };
  seg('a', 0, H / 2, false);
  seg('g', 0, 0, false);
  seg('d', 0, -H / 2, false);
  seg('b', W / 2, H / 4, true);
  seg('c', W / 2, -H / 4, true);
  seg('e', -W / 2, -H / 4, true);
  seg('f', -W / 2, H / 4, true);
}

/** The padded cockpit rim, the seat shell in the seat colour, the dark tub and the steering yoke. */
function cockpit(s: GeoBuilder, c: KartColors, L: ChassisLayout): void {
  const [x, y, z] = L.seat;
  const k = L.pilotScale;
  if (s.lod === 2) {
    s.cyl(
      0.3,
      0.3,
      0.05,
      { color: RUBBER, gloss: 0.05, at: [x, y + 0.055, z - 0.08 * k], scale: [k, 1, 1.4 * k] },
      8,
    );
  }
  s.torus(
    1,
    0.15,
    {
      color: DARK,
      gloss: 0.15,
      at: [x, y + 0.075, z - 0.08 * k],
      rot: [HALF_PI + 0.06, 0, 0],
      scale: [0.34 * k, 0.47 * k, 0.36 * k],
    },
    Math.PI * 2,
    [7, 8, 12][s.lod],
  );
  // The seat shell: what the chase camera sees of the seat colour, whoever the pilot is.
  const back = {
    color: c.accent,
    gloss: 0.9,
    at: [x, y + 0.2 * k, z + 0.35 * k] as V3,
    rot: [0.2, 0, 0] as V3,
  };
  if (s.lod === 0) s.box(0.56 * k, 0.4 * k, 0.15, back);
  else s.rbox(0.56 * k, 0.4 * k, 0.15, 0.065, back);
  if (s.lod === 2) {
    s.box(0.42 * k, 0.3 * k, 0.06, {
      color: RUBBER,
      gloss: 0.1,
      at: [x, y + 0.22 * k, z + 0.275 * k],
      rot: [0.2, 0, 0],
    });
  }
  // Column from the floor, and the yoke itself on its own bone.
  const [yx, yy, yz] = L.yoke;
  if (s.lod > 0)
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

/**
 * The engine fan: blades on the Spin bone. Lying flat on the engine deck inside a metal ring, or
 * (axis 'z') standing behind the kart as a propeller.
 */
function fan(s: GeoBuilder, c: KartColors, L: ChassisLayout, r: number, color = METAL): void {
  const [x, y, z] = L.fan;
  const flat = L.fanAxis === 'y';
  if (flat && s.lod === 0) return;
  const blades = flat ? 4 : 3;
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2;
    s.box(r * 0.95, 0.03, r * (flat ? 0.42 : 0.5), {
      color,
      gloss: 0.7,
      at: flat
        ? [x + Math.cos(a) * r * 0.5, y, z - Math.sin(a) * r * 0.5]
        : [x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5, z],
      rot: flat ? [0.35, a, 0] : [HALF_PI + 0.4, 0, a],
      bone: Bone.Spin,
      cast: false,
      shade: false,
    });
  }
  s.gem(r * 0.32, { color: c.accent, glow: 1, at: [x, y, z], bone: Bone.Spin });
  if (flat) {
    if (s.lod === 2) s.band(r * 1.1, r * 1.16, 0.07, { color: METAL, gloss: 0.8, at: [x, y - 0.005, z] }, 10);
    if (s.lod === 2) s.cyl(r, r, 0.02, { color: RUBBER, at: [x, y - 0.035, z], shade: false }, 8);
  }
}

/** A round emblem in the seat colour with a pale ring: the kart's racing badge. */
function badge(s: GeoBuilder, c: KartColors, at: V3, rot: V3, r: number, mirror = false): void {
  if (s.lod === 0) return;
  s.cyl(r, r, 0.016, { color: '#f4f6ff', gloss: 0.9, at, rot, mirror, shade: false, cast: false }, 10, false);
  s.cyl(r * 0.68, r * 0.68, 0.024, { color: c.accent, glow: 0.7, at, rot, mirror, cast: false }, 8, false);
}

type Screen = 'bubble' | 'visor' | 'split';

/** A wind deflector ahead of the cockpit: glass tinted in the seat colour that catches the light. */
function windscreen(s: GeoBuilder, c: KartColors, kind: Screen, at: V3, scale: V3): void {
  if (s.lod === 0) return;
  const glass = { color: mix(c.accent, '#ffffff', 0.25), gloss: 1, glow: 0.16, shade: false };
  const around = s.lod === 2 ? 12 : 8;
  if (kind === 'split') {
    s.dome(
      1,
      {
        ...glass,
        at: [scale[0] * 0.56, at[1], at[2]],
        scale: [scale[0] * 0.5, scale[1] * 1.1, scale[2]],
        mirror: true,
      },
      0.25,
      around - 2,
    );
  } else if (kind === 'visor') {
    s.dome(1, { ...glass, at, scale: [scale[0] * 1.3, scale[1] * 0.85, scale[2] * 1.15] }, 0.25, around);
  } else {
    s.dome(1, { ...glass, at, scale }, 0.25, around);
  }
}

function sec(z: number, w: number, y0: number, y1: number, n = 2.6): Section {
  return { z, w, y0, y1, n };
}

/** The strip of light under the hull and, on tiers without bloom, its soft halo. */
function underglow(s: GeoBuilder, g: GeoBuilder, c: KartColors, w: number, len: number, z: number): void {
  if (s.lod > 0) s.rbox(w, 0.03, len, 0.012, { color: c.accent, glow: 1, at: [0, 0.24, z] });
  g.halo(w * 1.25, { color: c.accent, glow: 0.13, at: [0, 0.15, z], scale: [1, 0.2, (len / w) * 0.9] });
}

type Build = (s: GeoBuilder, g: GeoBuilder, c: KartColors, L: ChassisLayout) => void;

// ---------------------------------------------------------------------------------------------
// Light class: a slim hull, one engine, three pods.

const buildPix: Build = (s, g, c, L) => {
  // A retro rocket: round sections, a porthole in a blunt nose, painted bands, three swept fins.
  const panel = c.panel ?? c.trim;
  const hull: Section[] = [
    sec(-1.1, 0.1, 0.33, 0.49, 2.1),
    sec(-1.0, 0.2, 0.28, 0.55, 2.1),
    sec(-0.7, 0.28, 0.25, 0.6, 2.2),
    sec(-0.38, 0.33, 0.24, 0.64, 2.4),
    sec(-0.05, 0.36, 0.24, 0.58, 2.8),
    sec(0.32, 0.37, 0.25, 0.6, 2.8),
    sec(0.56, 0.35, 0.27, 0.78, 2.4),
    sec(0.8, 0.31, 0.3, 0.8, 2.2),
    sec(0.98, 0.26, 0.33, 0.75, 2.1),
  ];
  s.loft(hull, { color: c.body, gloss: 0.95, around: [8, 10, 16][s.lod], open: 0.39 });
  if (s.lod > 0) {
    s.loft(hull.slice(1, 3), { color: panel, gloss: 0.9, arc: [-0.5, 0.5], lift: 0.01, around: 12 });
    s.loft([sec(0.6, 0.345, 0.275, 0.79, 2.4), sec(0.7, 0.33, 0.285, 0.8, 2.3)], {
      color: c.accent,
      glow: 0.9,
      arc: [-0.32, 0.32],
      lift: 0.01,
      around: 12,
    });
  }
  // The porthole.
  s.torus(0.105, 0.034, { color: panel, gloss: 0.9, at: [0, 0.41, -1.1] }, Math.PI * 2, [6, 8, 10][s.lod]);
  s.dome(
    0.095,
    {
      color: mix(c.accent, '#ffffff', 0.3),
      glow: 0.5,
      gloss: 1,
      at: [0, 0.41, -1.1],
      rot: [-HALF_PI, 0, 0],
      scale: [1, 0.6, 1],
    },
    0.25,
    s.lod === 2 ? 10 : 8,
  );
  windscreen(s, c, 'bubble', [0, 0.605, -0.33], [0.22, 0.15, 0.2]);
  // Fins: a tall dorsal one with a lit tip, and two stub wings that carry the rear pods.
  fin(
    s,
    [
      [-0.24, 0],
      [0.2, 0],
      [-0.3, 0.44],
      [-0.47, 0.44],
    ],
    0.09,
    [0, 0.77, 0.56],
    0,
    c.body,
  );
  fin(
    s,
    [
      [-0.425, 0.37],
      [-0.25, 0.37],
      [-0.3, 0.45],
      [-0.48, 0.45],
    ],
    0.11,
    [0, 0.77, 0.56],
    0,
    c.accent,
    1,
  );
  fin(
    s,
    [
      [-0.26, 0],
      [0.24, 0],
      [-0.2, 0.36],
      [-0.42, 0.36],
    ],
    0.085,
    [0.29, 0.45, 0.68],
    1.95,
    panel,
  );
  s.rbox(0.035, 0.045, 0.2, 0.014, { color: c.accent, glow: 1, at: [0.64, 0.325, 1.0], mirror: true });
  underglow(s, g, c, 0.42, 1.1, 0.2);
  badge(s, c, [0.355, 0.47, -0.02], [0, 0, HALF_PI], 0.1, true);
  if (s.lod === 2) {
    for (const z of [-0.5, -0.3, 0.45]) {
      s.gem(0.02, { color: METAL, gloss: 1, at: [0.2, 0.6, z], mirror: true, shade: false });
    }
  }
  s.pip(1, { color: c.body, gloss: 0.9, at: [0, 0.3, -0.74], scale: [0.17, 0.08, 0.26], cast: true });
  hoverPod(s, g, c, 0, -0.74, 0.19, null);
  hoverPod(s, g, c, 0.52, 0.86, 0.2, [0.46, 0.38, 0.86]);
  thruster(s, g, c, 0, L.nozzle[1], L.nozzle[2], 0.27, 0.46);
  flames(g, c, 0, L.nozzle[1], L.nozzle[2], 0.27);
  numberPlate(s, c, [0, 0.9, 0.97], 0.6, 0.9);
  tailLamp(s, g, 0.2, 0.74, 0.99, 0.1, 0.07);
  headLamp(s, g, 0.22, 0.42, -0.96, 0.055);
};

const buildBlip: Build = (s, g, c, L) => {
  // A flying saucer: a stubby hull through a wide rim with running lights, and trailing feelers.
  const panel = c.panel ?? c.trim;
  const hull: Section[] = [
    sec(-1.04, 0.12, 0.34, 0.46, 2.2),
    sec(-0.92, 0.24, 0.29, 0.54, 2.3),
    sec(-0.58, 0.33, 0.26, 0.62, 2.5),
    sec(-0.2, 0.37, 0.25, 0.6, 2.8),
    sec(0.3, 0.38, 0.25, 0.6, 2.8),
    sec(0.56, 0.36, 0.27, 0.78, 2.5),
    sec(0.82, 0.3, 0.3, 0.78, 2.3),
    sec(0.98, 0.22, 0.34, 0.7, 2.2),
  ];
  s.loft(hull, { color: c.body, gloss: 0.95, around: [8, 10, 16][s.lod], open: 0.39 });
  s.loft(hull.slice(0, 4), { color: c.accent, glow: 0.9, arc: [-0.07, 0.07], lift: 0.012 });
  s.lathe(
    s.lod === 0
      ? [
          [0.3, 0.31],
          [0.64, 0.385],
          [0.3, 0.46],
        ]
      : [
          [0.3, 0.3],
          [0.56, 0.33],
          [0.645, 0.385],
          [0.56, 0.44],
          [0.3, 0.47],
        ],
    { color: panel, gloss: 0.9, at: [0, 0, 0.04], scale: [1, 1, 1.22], crease: 70 },
    [10, 14, 20][s.lod],
  );
  // Running lights round the rim.
  const lights = s.lod === 0 ? 4 : 10;
  for (let i = 0; i < lights; i++) {
    const a = ((i + 0.5) / lights) * Math.PI * 2;
    s.gem(0.04, {
      color: i % 2 === 0 ? c.accent : '#ffffff',
      glow: 1,
      at: [Math.sin(a) * 0.645, 0.385, 0.04 + Math.cos(a) * 0.645 * 1.22],
    });
  }
  windscreen(s, c, 'visor', [0, 0.585, -0.36], [0.23, 0.15, 0.2]);
  // Feelers trailing from the rim, with lit tips.
  s.tube(
    [
      [0.32, 0.42, 0.7],
      [0.42, 0.56, 0.96],
      [0.46, 0.4, 1.12],
    ],
    [0.04, 0.032, 0.018],
    { color: c.body, gloss: 0.9, mirror: true },
    5,
  );
  s.pip(0.055, { color: c.accent, glow: 1, at: [0.46, 0.38, 1.13], mirror: true });
  underglow(s, g, c, 0.5, 1.0, 0.1);
  hoverPod(s, g, c, 0, -0.6, 0.18, [0, 0.3, -0.6]);
  hoverPod(s, g, c, 0.4, 0.5, 0.2, [0.4, 0.34, 0.5]);
  thruster(s, g, c, 0, L.nozzle[1], L.nozzle[2], 0.25, 0.44);
  flames(g, c, 0, L.nozzle[1], L.nozzle[2], 0.25);
  fin(
    s,
    [
      [-0.2, 0],
      [0.16, 0],
      [-0.2, 0.22],
      [-0.32, 0.22],
    ],
    0.08,
    [0, 0.77, 0.74],
    0,
    panel,
  );
  numberPlate(s, c, [0, 0.86, 0.97], 0.7, 0.9);
  tailLamp(s, g, 0.3, 0.385, 0.75, 0.12, 0.07);
  headLamp(s, g, 0.24, 0.43, -0.9, 0.07);
};

const buildSprocket: Build = (s, g, c, L) => {
  // A brass gyro-kart: skids, a boiler behind the seat, smoke stacks, and a caged propeller.
  const panel = c.panel ?? c.trim;
  const hull: Section[] = [
    sec(-1.06, 0.15, 0.3, 0.52, 2.6),
    sec(-0.95, 0.25, 0.27, 0.58, 2.6),
    sec(-0.66, 0.3, 0.25, 0.6, 2.8),
    sec(-0.36, 0.34, 0.24, 0.64, 3),
    sec(-0.05, 0.36, 0.24, 0.58, 3),
    sec(0.32, 0.37, 0.25, 0.6, 3),
    sec(0.56, 0.34, 0.27, 0.66, 2.8),
    sec(0.8, 0.25, 0.32, 0.62, 2.4),
    sec(0.93, 0.12, 0.42, 0.6, 2.2),
  ];
  s.loft(hull, { color: c.body, gloss: 0.95, around: [8, 10, 16][s.lod], open: 0.39 });
  s.loft(hull.slice(1, 4), { color: c.accent, glow: 0.9, arc: [-0.06, 0.06], lift: 0.012 });
  // One big lamp in a brass ring: the kart has its pilot's face.
  s.torus(0.125, 0.04, { color: panel, gloss: 0.9, at: [0, 0.41, -1.07] }, Math.PI * 2, [6, 8, 10][s.lod]);
  headLamp(s, g, 0, 0.41, -1.075, 0.1);
  windscreen(s, c, 'split', [0, 0.6, -0.33], [0.22, 0.14, 0.18]);
  // Skids on stub wings.
  const skid: Section[] = [
    sec(-0.42, 0.02, 0.32, 0.36, 2.2),
    sec(-0.3, 0.1, 0.26, 0.42, 2.4),
    sec(0.3, 0.13, 0.24, 0.45, 2.6),
    sec(0.82, 0.12, 0.25, 0.44, 2.6),
    sec(0.93, 0.08, 0.28, 0.42, 2.4),
  ];
  s.loft(skid, {
    color: panel,
    gloss: 0.85,
    at: [0.5, 0, 0],
    mirror: true,
    around: [6, 6, 8][s.lod],
    open: 0.4,
  });
  s.rbox(0.34, 0.07, 0.34, 0.03, { color: c.body, gloss: 0.9, at: [0.36, 0.37, 0.3], mirror: true });
  s.rbox(0.03, 0.05, 0.9, 0.014, { color: c.accent, glow: 1, at: [0.635, 0.36, 0.28], mirror: true });
  // The boiler, with bands, a pressure dome and two stacks.
  s.capsule(0.235, 0.3, { color: panel, gloss: 0.85, at: [0, 0.75, 0.62], rot: [HALF_PI, 0, 0] });
  for (const z of [0.5, 0.74]) {
    s.band(0.243, 0.243, 0.05, { color: c.body, gloss: 0.9, at: [0, 0.75, z], rot: [HALF_PI, 0, 0] });
  }
  s.tube(
    [
      [0.25, 0.56, 0.44],
      [0.33, 0.86, 0.5],
      [0.35, 1.04, 0.62],
    ],
    [0.045, 0.05, 0.066],
    { color: METAL, gloss: 0.85, mirror: true },
    5,
  );
  if (s.lod > 0) s.gem(0.055, { color: RUBBER, at: [0.352, 1.06, 0.64], mirror: true, shade: false });
  // The propeller's cage rests on the skids and the boiler.
  s.torus(
    0.385,
    0.03,
    { color: METAL, gloss: 0.85, at: [0, L.fan[1], L.fan[2] - 0.02] },
    Math.PI * 2,
    [8, 12, 16][s.lod],
  );
  fan(s, c, L, 0.35, c.body);
  s.cone(
    0.085,
    0.2,
    { color: panel, gloss: 0.9, at: [0, L.fan[1], L.fan[2] + 0.02], rot: [HALF_PI, 0, 0], bone: Bone.Spin },
    8,
  );
  underglow(s, g, c, 0.42, 1.1, 0.2);
  badge(s, c, [0.375, 0.44, 0.1], [0, 0, HALF_PI], 0.1, true);
  if (s.lod === 2) {
    for (const a of [-0.7, 0, 0.7]) {
      s.gem(0.022, {
        color: METAL,
        gloss: 1,
        at: [Math.sin(a) * 0.24, 0.75 + Math.cos(a) * 0.24, 0.62],
        shade: false,
      });
    }
  }
  hoverPod(s, g, c, 0, -0.74, 0.19, null);
  hoverPod(s, g, c, 0.5, 0.58, 0.21, null);
  flames(g, c, 0, L.nozzle[1], L.nozzle[2], 0.15);
  numberPlate(s, c, [0, 1.0, 0.7], 1.0, 0.85);
  tailLamp(s, g, 0.5, 0.35, 0.93, 0.13, 0.09);
};

// ---------------------------------------------------------------------------------------------
// Medium class: a rounded cruiser with flank pods and twin thrusters.

function mediumHull(s: GeoBuilder, c: KartColors, nose: number): Section[] {
  const hull: Section[] = [
    sec(-1.19, 0.05 + nose, 0.37 - nose * 0.3, 0.42 + nose * 0.5, 2.2),
    sec(-1.06, 0.25 + nose * 0.5, 0.3, 0.52, 2.4),
    sec(-0.76, 0.41, 0.26, 0.63, 2.6),
    sec(-0.4, 0.5, 0.24, 0.72, 2.8),
    sec(-0.02, 0.54, 0.24, 0.63, 3),
    sec(0.4, 0.55, 0.25, 0.65, 3),
    sec(0.68, 0.51, 0.27, 0.82, 2.8),
    sec(0.98, 0.45, 0.3, 0.78, 2.6),
    sec(1.1, 0.36, 0.34, 0.72, 2.4),
  ];
  s.loft(hull, { color: c.body, gloss: 0.95, around: [8, 10, 16][s.lod], open: 0.39 });
  s.loft(hull.slice(0, 4), { color: c.accent, glow: 0.9, arc: [-0.06, 0.06], lift: 0.012 });
  return hull;
}

/** Flank pods with an intake, pods, thrusters, lamps: what every medium kart has. */
function mediumRunningGear(s: GeoBuilder, g: GeoBuilder, c: KartColors, L: ChassisLayout): void {
  const panel = c.panel ?? c.trim;
  const pod: Section[] = [
    sec(-0.62, 0.13, 0.27, 0.53, 3),
    sec(-0.5, 0.16, 0.24, 0.57, 3),
    sec(0.3, 0.18, 0.24, 0.58, 3),
    sec(0.85, 0.15, 0.26, 0.54, 2.8),
    sec(0.98, 0.08, 0.31, 0.48, 2.4),
  ];
  s.loft(pod, {
    color: panel,
    gloss: 0.85,
    at: [0.64, 0, 0],
    mirror: true,
    around: [6, 6, 8][s.lod],
    open: 0.4,
  });
  if (s.lod === 2) {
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
  underglow(s, g, c, 0.74, 1.5, 0.05);
  if (s.lod === 2) {
    // Fuel hoses from the engine deck to the thrusters.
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
  }
  hoverPod(s, g, c, 0.44, -0.74, 0.2, [0.4, 0.34, -0.74]);
  hoverPod(s, g, c, 0.62, 0.68, 0.22, null);
  thruster(s, g, c, 0.32, L.nozzle[1], L.nozzle[2], 0.23, 0.46);
  flames(g, c, 0.32, L.nozzle[1], L.nozzle[2], 0.23);
  fan(s, c, L, 0.16);
  tailLamp(s, g, 0.64, 0.42, 1.0, 0.16, 0.1);
  headLamp(s, g, 0.25, 0.43, -1.07, 0.06);
}

const buildNova: Build = (s, g, c, L) => {
  // The all-rounder: a nose wing, a wraparound visor, and a twin-boom tail under an arched wing.
  const panel = c.panel ?? c.trim;
  mediumHull(s, c, 0);
  windscreen(s, c, 'visor', [0, 0.685, -0.37], [0.34, 0.17, 0.24]);
  if (s.lod < 2) s.rbox(1.2, 0.055, 0.24, 0.025, { color: c.trim, gloss: 0.85, at: [0, 0.3, -0.97] });
  else
    wing(
      s,
      [
        [0, 0.3, -0.98, 0.26, 0.055],
        [0.6, 0.31, -0.95, 0.2, 0.05],
      ],
      { color: c.trim },
    );
  if (s.lod === 2)
    s.rbox(0.05, 0.14, 0.26, 0.02, { color: c.body, gloss: 0.9, at: [0.6, 0.33, -0.95], mirror: true });
  fin(
    s,
    [
      [-0.26, 0],
      [0.26, 0],
      [-0.04, 0.36],
      [-0.3, 0.42],
    ],
    0.08,
    [0.66, 0.5, 0.9],
    0,
    panel,
  );
  // Low enough that the chase camera sees the pilot's pack over it.
  wing(
    s,
    [
      [0, 0.92, 1.08, 0.38, 0.062],
      [0.36, 0.91, 1.08, 0.36, 0.06],
      [0.7, 0.86, 1.1, 0.3, 0.05],
    ],
    { color: c.body },
    c.trim,
    c.accent,
  );
  badge(s, c, [0, 0.665, -0.75], [0.3, 0, 0], 0.12);
  numberPlate(s, c, [0, 0.78, 1.2], 0.3, 0.85);
  mediumRunningGear(s, g, c, L);
};

const buildZazz: Build = (s, g, c, L) => {
  // Sleek and sharp: whisker canards, a split screen, and two cat-ear fins over a tail lip.
  const panel = c.panel ?? c.trim;
  mediumHull(s, c, 0);
  windscreen(s, c, 'split', [0, 0.685, -0.37], [0.34, 0.17, 0.24]);
  wing(
    s,
    s.lod === 2
      ? [
          [0, 0.31, -1.02, 0.2, 0.045],
          [0.36, 0.32, -0.95, 0.19, 0.045],
          [0.66, 0.34, -0.78, 0.1, 0.03],
        ]
      : [
          [0, 0.31, -1.02, 0.2, 0.045],
          [0.66, 0.34, -0.8, 0.11, 0.03],
        ],
    { color: panel },
  );
  // The ears face the chase camera: broad triangles with a lit inside.
  s.plate(
    [
      [-0.22, 0],
      [0.22, 0],
      [0.13, 0.44],
    ],
    0.11,
    { color: c.body, gloss: 0.9, at: [0.46, 0.7, 1.02], rot: [-0.16, 0, -0.2], mirror: true },
  );
  s.plate(
    [
      [-0.12, 0.05],
      [0.14, 0.05],
      [0.09, 0.31],
    ],
    0.04,
    { color: c.accent, glow: 0.95, at: [0.46, 0.7, 1.075], rot: [-0.16, 0, -0.2], mirror: true },
    0.01,
  );
  wing(
    s,
    [
      [0, 0.83, 1.1, 0.24, 0.055],
      [0.44, 0.8, 1.1, 0.22, 0.05],
    ],
    { color: panel },
    undefined,
    c.accent,
  );
  badge(s, c, [0, 0.665, -0.75], [0.3, 0, 0], 0.12);
  numberPlate(s, c, [0, 0.93, 1.13], 0.35);
  mediumRunningGear(s, g, c, L);
};

const buildMimi: Build = (s, g, c, L) => {
  // Round and soft: a bumper-ball nose, no screen (she brings her own bowl), a hoop with bubble ends.
  const panel = c.panel ?? c.trim;
  mediumHull(s, c, 0.1);
  s.ball(0.15, { color: panel, gloss: 1, at: [0, 0.42, -1.16], scale: [1.15, 0.9, 0.8] }, 4);
  const hoop: V3[] = [
    [-0.64, 0.5, 0.96],
    [-0.52, 0.86, 1.0],
    [0, 1.0, 1.03],
    [0.52, 0.86, 1.0],
    [0.64, 0.5, 0.96],
  ];
  s.tube(hoop, 0.075, { color: panel, gloss: 0.9, cast: true }, s.lod === 0 ? 4 : 5);
  s.tube(
    hoop.slice(1, 4).map(([x, y, z]): V3 => [x * 0.96, y + 0.005, z + 0.07]),
    0.026,
    { color: c.accent, glow: 1 },
    4,
  );
  s.ball(
    0.16,
    { color: mix(c.accent, '#ffffff', 0.35), gloss: 1, glow: 0.22, at: [0.66, 0.54, 0.96], mirror: true },
    4,
  );
  badge(s, c, [0, 0.665, -0.75], [0.3, 0, 0], 0.12);
  numberPlate(s, c, [0, 0.8, 1.05], 0.85);
  mediumRunningGear(s, g, c, L);
};

// ---------------------------------------------------------------------------------------------
// Heavy class: a blunt, tall hull, a roll hoop, exhaust stacks, fat pods.

function heavyHull(s: GeoBuilder, c: KartColors): void {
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
  s.loft(hull, { color: c.body, gloss: 0.95, around: [8, 10, 16][s.lod], open: 0.39 });
  s.loft(hull.slice(1, 4), { color: c.accent, glow: 0.9, arc: [-0.03, 0.03], lift: 0.012 });
}

function heavyRunningGear(s: GeoBuilder, g: GeoBuilder, c: KartColors, L: ChassisLayout): void {
  s.rbox(0.04, 0.06, 0.6, 0.018, { color: c.accent, glow: 1, at: [0.975, 0.47, 0.7], mirror: true });
  // Roll hoop behind the seat and exhaust stacks.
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
  underglow(s, g, c, 0.9, 1.8, 0.05);
  if (s.lod === 2) s.gem(0.05, { color: LAMP, glow: 1, at: [0.22, 1.37, 0.585], mirror: true });
  hoverPod(s, g, c, 0.72, -0.66, 0.24, null);
  hoverPod(s, g, c, 0.72, 0.7, 0.26, null);
  thruster(s, g, c, 0.36, L.nozzle[1], L.nozzle[2], 0.3, 0.52);
  flames(g, c, 0.36, L.nozzle[1], L.nozzle[2], 0.3);
  fan(s, c, L, 0.2);
  tailLamp(s, g, 0.74, 0.5, 1.15, 0.18, 0.11);
  headLamp(s, g, 0.4, 0.54, -1.25, 0.085);
}

const buildRook: Build = (s, g, c, L) => {
  // A rolling castle: turret fenders with parapets, a ram prow, a battlement across the tail.
  const panel = c.panel ?? c.trim;
  heavyHull(s, c);
  windscreen(s, c, 'split', [0, 0.845, -0.36], [0.42, 0.17, 0.24]);
  const turret = (z: number, r: number, y: number): void => {
    s.lathe(
      // Open underneath: the pod below hides it.
      [
        [r, -0.18],
        [r, 0.1],
        [r * 1.16, 0.13],
        [r * 1.16, 0.22],
        [0, 0.22],
      ],
      { color: panel, gloss: 0.85, at: [0.72, y, z], mirror: true },
      [6, 9, 12][s.lod],
    );
    if (s.lod === 2) {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.5;
        s.box(0.11, 0.08, 0.11, {
          color: c.body,
          gloss: 0.9,
          at: [0.72 + Math.sin(a) * r * 0.92, y + 0.25, z + Math.cos(a) * r * 0.92],
          rot: [0, a, 0],
          mirror: true,
        });
      }
    }
  };
  turret(-0.66, 0.23, 0.42);
  turret(0.7, 0.25, 0.45);
  // The ram.
  s.loft(
    [
      sec(-1.365, 0.05, 0.34, 0.42, 3),
      sec(-1.3, 0.3, 0.3, 0.5, 3.4),
      sec(-1.2, 0.52, 0.28, 0.56, 4),
      sec(-1.1, 0.6, 0.28, 0.5, 4),
    ],
    { color: panel, gloss: 0.85, around: s.lod === 0 ? 6 : 8, open: 0.4 },
  );
  s.tube(
    [
      [0, 0.44, -1.355],
      [0.54, 0.555, -1.16],
    ],
    0.028,
    { color: c.accent, glow: 1, mirror: true },
    4,
  );
  // The battlement.
  s.rbox(1.36, 0.15, 0.3, 0.05, { color: panel, gloss: 0.85, at: [0, 0.99, 1.14], rot: [0.12, 0, 0] });
  for (const x of [0.2, 0.56]) {
    const merlon = {
      color: c.body,
      gloss: 0.9,
      at: [x, 1.115, 1.12] as V3,
      rot: [0.12, 0, 0] as V3,
      mirror: true,
    };
    if (s.lod === 2) s.rbox(0.24, 0.15, 0.27, 0.045, merlon);
    else s.box(0.24, 0.15, 0.27, merlon);
  }
  s.rbox(0.44, 0.05, 0.05, 0.02, { color: c.accent, glow: 1, at: [0.42, 0.975, 1.3], mirror: true });
  badge(s, c, [0, 0.842, -0.8], [0.13, 0, 0], 0.13);
  numberPlate(s, c, [0, 0.97, 1.295], 0.2);
  heavyRunningGear(s, g, c, L);
};

const buildBoulder: Build = (s, g, c, L) => {
  // A quarry hauler: bull bar, fat fenders, and a tipper bed of glowing ore behind the roll hoop.
  const panel = c.panel ?? c.trim;
  const stone = '#d9b48c';
  heavyHull(s, c);
  windscreen(s, c, 'bubble', [0, 0.845, -0.36], [0.42, 0.17, 0.24]);
  s.ball(
    1,
    { color: panel, gloss: 0.85, at: [0.72, 0.42, -0.66], scale: [0.25, 0.24, 0.42], mirror: true },
    s.lod === 2 ? 4 : 3,
  );
  s.ball(
    1,
    { color: panel, gloss: 0.85, at: [0.72, 0.45, 0.7], scale: [0.27, 0.27, 0.46], mirror: true },
    s.lod === 2 ? 4 : 3,
  );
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
  s.box(0.62, 0.2, 0.06, { color: RUBBER, at: [0, 0.5, -1.245], rot: [-0.25, 0, 0], shade: false });
  for (let i = 0; i < (s.lod === 0 ? 1 : 2); i++) {
    s.rbox(0.5, 0.034, 0.04, 0.012, { color: c.accent, glow: 1, at: [0, 0.46 + i * 0.09, -1.27 + i * 0.02] });
  }
  // The tipper bed: side boards, a stone tailgate, and the load.
  if (s.lod === 2)
    s.rbox(0.1, 0.26, 0.5, 0.04, { color: c.body, gloss: 0.95, at: [0.6, 1.02, 1.0], mirror: true });
  else s.box(0.1, 0.26, 0.5, { color: c.body, gloss: 0.95, at: [0.6, 1.02, 1.0], mirror: true });
  s.rbox(1.3, 0.3, 0.12, 0.05, { color: stone, gloss: 0.1, at: [0, 1.0, 1.27], rot: [0.14, 0, 0] }, 2);
  if (s.lod > 0) s.chunk(0.3, { color: panel, gloss: 0, at: [0, 0.98, 0.98], scale: [1.7, 0.5, 0.8] });
  const ore = (x: number, z: number, h: number, r: number, rx: number, rz: number, pale = 0): void => {
    s.cone(
      r,
      h,
      { color: mix(c.accent, '#ffffff', pale), glow: 0.9, at: [x, 1.08 + h * 0.3, z], rot: [rx, 0, rz] },
      5,
    );
  };
  ore(-0.3, 0.98, 0.42, 0.1, 0.2, 0.3);
  ore(0.26, 1.02, 0.36, 0.09, 0.25, -0.35);
  if (s.lod > 0) {
    ore(0, 0.94, 0.3, 0.08, -0.1, 0.05, 0.45);
    ore(0.42, 0.92, 0.24, 0.07, 0, -0.6);
    ore(-0.1, 1.1, 0.24, 0.07, 0.5, 0.2, 0.25);
  }
  if (g.lod === 1) g.halo(0.42, { color: c.accent, glow: 0.18, at: [0, 1.2, 1.0], scale: [1.3, 0.6, 0.8] });
  s.rbox(0.4, 0.05, 0.05, 0.02, { color: c.accent, glow: 1, at: [0.42, 0.9, 1.335], mirror: true });
  badge(s, c, [0, 0.842, -0.8], [0.13, 0, 0], 0.13);
  numberPlate(s, c, [0, 1.02, 1.345], 0.14);
  heavyRunningGear(s, g, c, L);
};

const BUILDERS: Record<PilotId, Build> = {
  pix: buildPix,
  blip: buildBlip,
  sprocket: buildSprocket,
  nova: buildNova,
  zazz: buildZazz,
  mimi: buildMimi,
  rook: buildRook,
  boulder: buildBoulder,
};

/**
 * Adds a pilot's kart to the solid and glow builders and returns where things are on it. The
 * builders' frame is left at the identity.
 */
export function buildChassis(
  pilot: PilotId,
  solid: GeoBuilder,
  glow: GeoBuilder,
  colors: KartColors,
): ChassisLayout {
  const k = PROPORTION[pilot];
  solid.setFrame([0, 0, 0], k);
  glow.setFrame([0, 0, 0], k);
  BUILDERS[pilot](solid, glow, colors, CHASSIS[PILOTS[pilot].weight]);
  solid.setFrame([0, 0, 0], 1);
  glow.setFrame([0, 0, 0], 1);
  const L = kartLayout(pilot);
  cockpit(solid, colors, L);
  return L;
}
