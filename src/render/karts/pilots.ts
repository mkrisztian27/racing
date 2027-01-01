/**
 * The eight pilots, modelled like vinyl toys. Pilot space: origin on the seat, +Y up, facing -Z,
 * about 1.1 m tall before the kart's pilot scale; the hands meet the steering yoke at
 * (±0.13, 0.28, -0.36).
 *
 * Each one has a face (eyes with a highlight, lids on the Blink bone, brows on the Brow bone), a
 * body, two arms on their own bones, and loose parts that sway. The chase camera looks at the BACK
 * of the pilot all race, so the back is designed as carefully as the face:
 *
 *   Pix       a second screen on the back of the head: signal bars, chevrons on a boost
 *   Blip      a curled tail and spots that flare on a boost
 *   Sprocket  a wind-up key that turns, a steam pipe, a status lamp that blinks
 *   Nova      a life-support pack with a tank, hoses and a beacon; a lit star on the helmet
 *   Zazz      a fat striped tail that whips, tabby stripes, the goggle strap's buckle
 *   Mimi      spots down the mantle, a bubbler on the bowl's collar
 *   Rook      a round shield slung on the back, horns, a comb
 *   Boulder   a crown of crystals on the shoulders and back that runs hot on a boost
 */
import { Color, type Vector3 } from 'three';
import type { PilotId } from '@/core/types';
import type { GeoBuilder, V3 } from './builder';
import { Bone, type KartColors } from './chassis';

export interface PilotRig {
  /** Neck: the head turns about this point. */
  head: V3;
  /** Right shoulder: the arm swings from here. The left shoulder is its mirror image. */
  arm: V3;
  /** Root of the pilot's loose part (antenna, stalks, rotor, tail, crest, sprout). */
  feature: V3;
  featureOn: 'head' | 'pilot';
  /** wobble: springs with the steering; spin: turns like a rotor; swish: sways like a tail. */
  featureMotion: 'wobble' | 'spin' | 'swish';
  /** Root of a second, lighter loose part on the head (ears, tentacles, a side aerial). */
  feature2?: V3;
  /** Where closed eyelids hide while the eyes are open: a point well inside the head. */
  blink: V3;
  blinkOn: 'head' | 'feature';
  /** How the second loose part moves. wind: turns like a wind-up key about the axis it sticks out along. */
  feature2Motion?: 'wobble' | 'wind';
  /** Where the signal parts hide while they are off: a point inside the head (or the body). */
  signal?: V3;
  signalOn?: 'head' | 'pilot';
  /** boost: lit while boosting or holding a charged drift. beacon: flashes about once a second. */
  signalMode?: 'boost' | 'beacon';
}

interface PilotDef {
  rig: PilotRig;
  build(s: GeoBuilder, g: GeoBuilder, c: KartColors): void;
}

const HALF_PI = Math.PI / 2;
const DARK = '#15172b';
const METAL = '#8890b0';
const WHITE = '#ffffff';
const P = Bone.Pilot;
const H = Bone.Head;
const F = Bone.Feature;
const F2 = Bone.Feature2;
const B = Bone.Blink;
const HAND: V3 = [0.13, 0.28, -0.36];

const mixA = new Color();
const mixB = new Color();
function mixHex(a: string, b: string, t: number): string {
  return `#${mixA.set(a).lerp(mixB.set(b), t).getHexString()}`;
}

/** Both arms, bent at the elbow, reaching the steering yoke. Each is on its own bone. */
function arms(
  s: GeoBuilder,
  color: string,
  hand: string,
  x: number,
  y: number,
  r: number,
  fist = r * 1.55,
): void {
  for (const side of [1, -1]) {
    const bone = side === 1 ? Bone.Arm : Bone.ArmL;
    s.tube(
      [
        [x * side, y, 0],
        [(x + 0.07) * side, (y + HAND[1]) / 2 - 0.05, -0.17],
        [HAND[0] * side, HAND[1], HAND[2]],
      ],
      [r, r * 0.92, r * 0.8],
      { color, bone, gloss: 0.5 },
      [4, 5, 6][s.lod],
    );
    if (s.lod < 2) s.pip(fist, { color: hand, bone, gloss: 0.6, at: [HAND[0] * side, HAND[1], HAND[2]] });
    else s.bead(fist, { color: hand, bone, gloss: 0.6, at: [HAND[0] * side, HAND[1], HAND[2]] }, 1);
  }
}

interface EyeOpts {
  bone: number;
  lid: string;
  /** Iris colour; the pupil is always dark. */
  iris?: string;
  /** Radians the eye looks outwards (its own side), so a pair does not squint. */
  splay?: number;
  /** Colour of an eyebrow over each eye, on the Brow bone. */
  brow?: string;
}

/** A round eye looking forward (-Z): white, iris, pupil, a highlight, and a lid on the Blink bone. */
function eye(s: GeoBuilder, x: number, y: number, z: number, r: number, o: EyeOpts): void {
  for (const side of x === 0 ? [1] : [1, -1]) {
    const cx = x * side;
    const a = (o.splay ?? 0) * side;
    const fx = Math.sin(a);
    const fz = -Math.cos(a);
    // Big eyes get the roundest ball; small ones are a few pixels across.
    s.bead(
      r,
      { color: '#f6f8ff', glow: 0.1, gloss: 1, at: [cx, y, z], bone: o.bone, cast: false },
      r < 0.09 && s.lod > 0 ? 1 : 0,
    );
    if (o.brow && s.lod > 0) {
      s.box(r * 1.7, r * 0.34, r * 0.5, {
        color: o.brow,
        at: [cx + fx * r * 0.7, y + r * 1.32, z + fz * r * 0.75],
        rot: [0, -a, side * 0.2],
        bone: Bone.Brow,
        shade: false,
        cast: false,
      });
    }
    if (o.iris && s.lod > 0) {
      s.pip(r * 0.72, {
        color: o.iris,
        gloss: 1,
        at: [cx + fx * r * 0.5, y, z + fz * r * 0.5],
        scale: [1, 1, 0.8],
        rot: [0, -a, 0],
        bone: o.bone,
        shade: false,
      });
    }
    const pupil = {
      color: o.iris && s.lod === 0 ? mixHex(o.iris, '#0b0c18', 0.6) : '#0b0c18',
      gloss: 1,
      at: [cx + fx * r * 0.68, y, z + fz * r * 0.68] as V3,
      scale: [1, 1.12, 0.7] as V3,
      rot: [0, -a, 0] as V3,
      bone: o.bone,
      shade: false,
    };
    // Round at the top tier, where the menu shows the face close up.
    if (s.lod === 2) s.bead(r * 0.5, pupil, 1);
    else s.pip(s.lod === 0 ? r * 0.6 : r * 0.5, pupil);
    if (s.lod > 0) {
      s.gem(r * 0.24, {
        color: WHITE,
        glow: 1,
        at: [cx + fx * r * 0.98 - r * 0.24, y + r * 0.3, z + fz * r * 0.98],
        bone: o.bone,
      });
    }
    // Closed: a lid over the front of the eye with a dark lash line across it.
    s.dome(
      r * 1.1,
      { color: o.lid, at: [cx, y, z], rot: [-HALF_PI, -a, 0], bone: B, shade: false },
      0.27,
      s.lod === 2 ? 8 : 6,
    );
    if (s.lod === 2) {
      s.box(r * 1.7, r * 0.16, r * 0.3, {
        color: '#0b0c18',
        at: [cx + fx * r * 1.05, y - r * 0.1, z + fz * r * 1.05],
        rot: [0, -a, 0],
        bone: B,
        shade: false,
        cast: false,
      });
    }
  }
}

/** A smile: a short dark arc on the face, bowing down in the middle. */
function smile(s: GeoBuilder, y: number, z: number, w: number, bone: number, color = '#2a1020'): void {
  if (s.lod === 0 || (s.lod === 1 && w < 0.1)) {
    s.box(w * 1.6, w * 0.3, w * 0.3, {
      color,
      bone,
      at: [0, y + w * 0.1, z + w * 0.05],
      shade: false,
      cast: false,
    });
    return;
  }
  s.tube(
    [
      [-w, y + w * 0.35, z + w * 0.12],
      [0, y, z],
      [w, y + w * 0.35, z + w * 0.12],
    ],
    w * 0.16,
    { color, bone, shade: false },
    4,
  );
}

/** A flat shape standing in the pilot's length (outline in forward, up), for crests and flags. */
function blade(
  s: GeoBuilder,
  outline: readonly (readonly [number, number])[],
  thick: number,
  at: V3,
  color: string,
  glow: number,
  bone: number,
): void {
  s.plate(outline, thick, {
    color,
    glow,
    at,
    bone,
    gloss: 0.7,
    deform: (p: Vector3) => p.set(p.z, p.y, -p.x),
  });
}

function starOutline(radius: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? radius : radius * 0.48;
    const a = HALF_PI + (i * Math.PI) / 5;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

const pix: PilotDef = {
  rig: {
    head: [0, 0.5, 0],
    arm: [0.24, 0.38, 0],
    feature: [0, 1.0, 0],
    featureOn: 'head',
    featureMotion: 'wobble',
    feature2: [0, 0.78, 0],
    blink: [0, 0.78, 0],
    blinkOn: 'head',
    signal: [0, 0.79, 0.12],
    signalMode: 'boost',
  },
  build(s, g, c) {
    const screen = '#0c1226';
    const face = '#a8f6ff';
    const hot = '#ffe15a';
    s.rbox(0.42, 0.4, 0.32, 0.1, { color: c.body, gloss: 0.9, at: [0, 0.22, 0], bone: P }, 2);
    s.rbox(0.26, 0.17, 0.06, 0.025, { color: c.trim, gloss: 0.8, at: [0, 0.26, -0.145], bone: P });
    s.gem(0.04, { color: c.accent, glow: 1, at: [0.06, 0.27, -0.175], bone: P });
    // Battery pack on the back with two glowing cells.
    s.rbox(0.3, 0.26, 0.12, 0.045, { color: c.trim, gloss: 0.8, at: [0, 0.27, 0.17], bone: P });
    s.rbox(0.07, 0.16, 0.04, 0.02, {
      color: c.accent,
      glow: 1,
      at: [0.07, 0.28, 0.225],
      bone: P,
      mirror: true,
    });
    s.cyl(0.08, 0.1, 0.1, { color: DARK, at: [0, 0.47, 0], bone: P }, 8);
    // A big rounded-square head with a screen for a face.
    s.rbox(0.62, 0.48, 0.48, 0.14, { color: c.body, gloss: 0.95, at: [0, 0.78, 0], bone: H, fine: true }, 3);
    s.rbox(0.48, 0.32, 0.06, 0.03, { color: screen, gloss: 1, at: [0, 0.78, -0.222], bone: H, shade: false });
    s.rbox(0.1, 0.15, 0.03, 0.04, { color: face, glow: 1, at: [0.11, 0.8, -0.245], bone: H, mirror: true });
    s.rbox(0.14, 0.035, 0.03, 0.014, { color: face, glow: 1, at: [0, 0.675, -0.245], bone: H });
    // Pixel brows.
    s.box(0.1, 0.026, 0.03, {
      color: face,
      glow: 1,
      at: [0.11, 0.905, -0.245],
      rot: [0, 0, 0.12],
      bone: Bone.Brow,
      mirror: true,
    });
    // Blink: the eyes become two lines.
    s.rbox(0.13, 0.18, 0.03, 0.02, {
      color: screen,
      at: [0.11, 0.8, -0.255],
      bone: B,
      mirror: true,
      shade: false,
    });
    s.rbox(0.11, 0.028, 0.03, 0.012, {
      color: face,
      glow: 1,
      at: [0.11, 0.78, -0.262],
      bone: B,
      mirror: true,
    });
    // Ear dials.
    s.cyl(
      0.11,
      0.11,
      0.07,
      { color: c.trim, gloss: 0.8, at: [0.33, 0.78, 0], rot: [0, 0, HALF_PI], bone: H, mirror: true },
      s.lod === 0 ? 8 : 10,
    );
    s.gem(0.06, { color: c.accent, glow: 1, at: [0.375, 0.78, 0], bone: H, mirror: true });
    // The back of the head is a second screen, for whoever is behind: signal bars while cruising,
    // and two chevrons that light up on a boost or a charged drift.
    s.rbox(0.48, 0.32, 0.06, 0.03, { color: screen, gloss: 1, at: [0, 0.79, 0.222], bone: H, shade: false });
    [0.07, 0.12, 0.18].forEach((h, i) => {
      s.box(0.07, h, 0.03, { color: face, glow: 1, at: [(i - 1) * 0.11, 0.69 + h / 2, 0.25], bone: H });
    });
    s.box(0.42, 0.27, 0.03, { color: screen, at: [0, 0.79, 0.262], bone: Bone.Signal, shade: false });
    for (const y of [0.74, 0.84]) {
      s.box(0.15, 0.045, 0.03, {
        color: hot,
        glow: 1,
        at: [0.05, y, 0.275],
        rot: [0, 0, -0.7],
        bone: Bone.Signal,
        mirror: true,
      });
    }
    // Antenna with a lamp.
    s.tube(
      [
        [0, 1.0, 0],
        [0, 1.16, 0.03],
        [0, 1.3, 0],
      ],
      0.022,
      { color: c.trim, bone: F },
      4,
    );
    s.bead(0.085, { color: c.accent, glow: 1, at: [0, 1.34, 0], bone: F, fine: true });
    g.halo(0.2, { color: c.accent, glow: 0.28, at: [0, 1.34, 0], bone: F });
    arms(s, c.trim, c.body, 0.26, 0.38, 0.05);
  },
};

const blip: PilotDef = {
  rig: {
    head: [0, 0.2, 0],
    arm: [0.3, 0.32, 0],
    feature: [0, 0.82, 0],
    featureOn: 'head',
    featureMotion: 'wobble',
    blink: [0, 0.95, 0],
    blinkOn: 'feature',
    signal: [0, 0.5, 0.1],
    signalMode: 'boost',
  },
  build(s, g, c) {
    const pale = mixHex(c.body, WHITE, 0.55);
    const mouth = mixHex(c.trim, DARK, 0.55);
    // A frilled collar, and the jelly bell: the whole body is the head.
    s.torus(0.27, 0.085, { color: c.trim, gloss: 0.6, at: [0, 0.15, 0], rot: [HALF_PI, 0, 0], bone: P });
    s.torus(0.325, 0.03, { color: c.accent, glow: 1, at: [0, 0.255, 0], rot: [HALF_PI, 0, 0], bone: P });
    s.lathe(
      [
        [0, 0.14],
        [0.27, 0.14],
        [0.37, 0.3],
        [0.38, 0.5],
        [0.31, 0.72],
        [0.17, 0.86],
        [0, 0.9],
      ],
      { color: c.body, gloss: 1, bone: H, crease: 75 },
      s.lod === 0 ? 10 : s.seg,
    );
    // One face, high on the bell, right under the stalks: a wide grin and two pale cheeks.
    smile(s, 0.585, -0.372, 0.13, H, mouth);
    if (s.lod > 0) {
      s.pip(0.05, {
        color: pale,
        gloss: 1,
        at: [0.235, 0.6, -0.27],
        scale: [1, 0.7, 0.5],
        bone: H,
        mirror: true,
        shade: false,
      });
    }
    // Three eyes on stalks: the middle one straight up, the outer two splayed.
    const stalk = (x: number, y: number): void => {
      s.tube(
        [
          [x * 0.45, 0.8, 0],
          [x * 0.85, (0.8 + y) / 2 + 0.02, -0.01],
          [x, y, -0.02],
        ],
        [0.055, 0.045, 0.04],
        { color: c.body, gloss: 0.9, bone: F },
        5,
      );
    };
    stalk(0, 1.12);
    stalk(0.33, 1.02);
    stalk(-0.33, 1.02);
    eye(s, 0, 1.15, -0.02, 0.115, { bone: F, lid: c.body });
    eye(s, 0.34, 1.05, -0.02, 0.1, { bone: F, lid: c.body, splay: 0.35 });
    // The back: a curled tail with a lit tip, and spots that flare up on a boost.
    s.tube(
      [
        [0, 0.3, 0.3],
        [0, 0.34, 0.52],
        [0, 0.52, 0.58],
        [0, 0.6, 0.47],
      ],
      [0.07, 0.055, 0.04, 0.025],
      { color: c.body, gloss: 0.9, bone: H },
      5,
    );
    const spots: [number, number, number, number][] = [
      [0, 0.68, 0.325, 0.07],
      [0.17, 0.5, 0.335, 0.055],
      [-0.17, 0.5, 0.335, 0.055],
    ];
    for (const [x, y, z, r] of spots) {
      s.pip(r, { color: c.accent, glow: 0.75, at: [x, y, z], scale: [1, 1, 0.35], bone: H });
      s.pip(r * 1.3, {
        color: mixHex(c.accent, WHITE, 0.6),
        glow: 1,
        at: [x, y, z + 0.012],
        scale: [1, 1, 0.35],
        bone: Bone.Signal,
      });
    }
    g.halo(0.3, { color: c.accent, glow: 0.26, at: [0, 0.58, 0.36], bone: Bone.Signal });
    arms(s, c.body, c.trim, 0.31, 0.32, 0.045, 0.06);
    // Three stubby fingers on each hand.
    for (const side of [1, -1]) {
      for (let i = -1; i <= 1; i++) {
        s.pip(0.034, {
          color: c.trim,
          gloss: 0.6,
          at: [HAND[0] * side + i * 0.05, HAND[1] + 0.045 - Math.abs(i) * 0.015, HAND[2] - 0.045],
          bone: side === 1 ? Bone.Arm : Bone.ArmL,
        });
      }
    }
  },
};

const sprocket: PilotDef = {
  rig: {
    head: [0, 0.22, 0],
    arm: [0.24, 0.26, 0],
    feature: [0, 0.94, 0],
    featureOn: 'head',
    featureMotion: 'spin',
    feature2: [0, 0.6, 0.4],
    feature2Motion: 'wind',
    blink: [0, 0.6, -0.05],
    blinkOn: 'head',
    signal: [0.17, 0.8, 0.18],
    signalMode: 'beacon',
  },
  build(s, g, c) {
    s.lathe(
      [
        [0, 0],
        [0.22, 0],
        [0.25, 0.1],
        [0.16, 0.24],
        [0, 0.26],
      ],
      { color: c.trim, gloss: 0.7, bone: P },
    );
    s.torus(0.215, 0.03, { color: c.accent, glow: 1, at: [0, 0.16, 0], rot: [HALF_PI, 0, 0], bone: P });
    // A ball with one big lamp of an eye.
    s.ball(0.37, { color: c.body, gloss: 1, at: [0, 0.58, 0], bone: H, fine: true });
    s.torus(0.362, 0.04, { color: c.trim, gloss: 0.7, at: [0, 0.5, 0], rot: [HALF_PI, 0, 0], bone: H });
    s.cyl(0.215, 0.215, 0.1, {
      color: c.trim,
      gloss: 0.7,
      at: [0, 0.63, -0.3],
      rot: [HALF_PI, 0, 0],
      bone: H,
    });
    s.bead(0.175, {
      color: '#f6f8ff',
      glow: 0.12,
      gloss: 1,
      at: [0, 0.63, -0.325],
      scale: [1, 1, 0.45],
      bone: H,
      fine: true,
    });
    s.bead(0.115, { color: '#12b8ff', glow: 0.85, at: [0, 0.63, -0.375], scale: [1, 1, 0.4], bone: H }, 1);
    s.pip(0.058, {
      color: '#06121f',
      gloss: 1,
      at: [0, 0.63, -0.41],
      scale: [1, 1, 0.4],
      bone: H,
      shade: false,
    });
    s.gem(0.036, { color: WHITE, glow: 1, at: [-0.05, 0.68, -0.418], bone: H });
    // A riveted brow over the lamp.
    s.rbox(0.34, 0.06, 0.1, 0.025, {
      color: c.trim,
      gloss: 0.8,
      at: [0, 0.865, -0.285],
      rot: [0.5, 0, 0],
      bone: Bone.Brow,
    });
    // Blink: a shutter in the body colour with a seam.
    s.dome(
      0.2,
      {
        color: c.body,
        at: [0, 0.63, -0.33],
        rot: [-HALF_PI, 0, 0],
        scale: [1, 0.5, 1],
        bone: B,
        shade: false,
      },
      0.25,
      8,
    );
    s.rbox(0.36, 0.028, 0.04, 0.012, { color: c.trim, at: [0, 0.625, -0.432], bone: B, shade: false });
    // The back of the head: a hatch, a wind-up key that turns, and a status lamp that blinks.
    s.rbox(0.26, 0.24, 0.06, 0.03, {
      color: c.trim,
      gloss: 0.7,
      at: [0, 0.6, 0.335],
      rot: [-0.08, 0, 0],
      bone: H,
    });
    s.cyl(
      0.032,
      0.032,
      0.14,
      { color: METAL, gloss: 0.9, at: [0, 0.6, 0.42], rot: [HALF_PI, 0, 0], bone: F2 },
      6,
    );
    s.torus(
      0.078,
      0.026,
      { color: c.body, gloss: 1, at: [0.1, 0.6, 0.49], bone: F2, mirror: true },
      Math.PI * 2,
      [6, 7, 9][s.lod],
    );
    s.gem(0.045, { color: DARK, at: [0.17, 0.82, 0.25], bone: H });
    s.pip(0.055, { color: c.accent, glow: 1, at: [0.17, 0.82, 0.25], bone: Bone.Signal });
    g.halo(0.15, { color: c.accent, glow: 0.3, at: [0.17, 0.82, 0.25], bone: Bone.Signal });
    // A steam pipe from the body up into the head.
    s.tube(
      [
        [-0.14, 0.14, 0.16],
        [-0.22, 0.3, 0.26],
        [-0.16, 0.44, 0.27],
      ],
      0.032,
      { color: METAL, gloss: 0.85, bone: P },
      5,
    );
    // Rotor beanie.
    s.cyl(0.03, 0.04, 0.16, { color: c.trim, at: [0, 1.0, 0], bone: F }, 5);
    s.rbox(0.84, 0.028, 0.12, 0.013, {
      color: c.trim,
      gloss: 0.8,
      at: [0, 1.07, 0],
      rot: [0.16, 0, 0],
      bone: F,
      cast: false,
    });
    s.rbox(0.13, 0.034, 0.13, 0.015, {
      color: c.accent,
      glow: 1,
      at: [0.37, 1.07, 0],
      rot: [0.16, 0, 0],
      bone: F,
      mirror: true,
    });
    s.gem(0.06, { color: c.accent, glow: 1, at: [0, 1.1, 0], bone: F });
    arms(s, METAL, c.trim, 0.24, 0.26, 0.034, 0.07);
  },
};

const nova: PilotDef = {
  rig: {
    head: [0, 0.5, 0],
    arm: [0.23, 0.38, 0],
    feature: [0.14, 0.5, 0.3],
    featureOn: 'pilot',
    featureMotion: 'wobble',
    blink: [0, 0.8, 0.02],
    blinkOn: 'head',
    signal: [-0.13, 0.5, 0.3],
    signalOn: 'pilot',
    signalMode: 'beacon',
  },
  build(s, g, c) {
    const skin = '#ffd0a6';
    s.lathe(
      [
        [0, 0],
        [0.2, 0],
        [0.235, 0.12],
        [0.22, 0.32],
        [0.15, 0.45],
        [0, 0.47],
      ],
      { color: c.body, gloss: 0.6, bone: P },
    );
    if (s.lod === 2)
      s.rbox(0.22, 0.15, 0.07, 0.03, { color: c.trim, gloss: 0.8, at: [0, 0.27, -0.2], bone: P });
    else s.box(0.22, 0.15, 0.07, { color: c.trim, gloss: 0.8, at: [0, 0.27, -0.2], bone: P });
    if (s.lod > 0) s.gem(0.035, { color: c.accent, glow: 1, at: [0.05, 0.29, -0.24], bone: P });
    // The life-support pack: an air tank between two lamp strips, hoses over the shoulders, and a
    // beacon that blinks.
    s.rbox(0.44, 0.44, 0.22, 0.085, { color: c.trim, gloss: 0.85, at: [0, 0.3, 0.27], bone: P });
    if (s.lod === 2) {
      s.capsule(0.085, 0.2, { color: c.body, gloss: 0.9, at: [0, 0.31, 0.385], bone: P }, 10);
      s.band(0.09, 0.09, 0.05, { color: DARK, at: [0, 0.31, 0.385], bone: P }, 10);
    } else {
      s.cyl(
        0.085,
        0.085,
        0.34,
        { color: c.body, gloss: 0.9, at: [0, 0.31, 0.385], bone: P },
        s.lod === 1 ? 8 : 6,
      );
    }
    s.box(0.06, 0.2, 0.04, { color: c.accent, glow: 1, at: [0.155, 0.31, 0.375], bone: P, mirror: true });
    s.tube(
      [
        [0.16, 0.47, 0.32],
        [0.27, 0.6, 0.2],
        [0.19, 0.5, 0.03],
      ],
      0.032,
      { color: DARK, gloss: 0.3, bone: P, mirror: true },
      s.lod === 2 ? 5 : 4,
    );
    s.gem(0.045, { color: DARK, at: [-0.13, 0.545, 0.3], bone: P });
    s.pip(0.055, { color: c.accent, glow: 1, at: [-0.13, 0.55, 0.3], bone: Bone.Signal });
    if (g.lod === 1) g.halo(0.16, { color: c.accent, glow: 0.3, at: [-0.13, 0.55, 0.3], bone: Bone.Signal });
    if (s.lod === 2)
      s.cyl(0.05, 0.065, 0.08, { color: METAL, gloss: 0.8, at: [0.11, 0.07, 0.3], bone: P, mirror: true }, 6);
    if (s.lod === 2)
      s.torus(0.2, 0.05, { color: c.trim, gloss: 0.8, at: [0, 0.47, 0], rot: [HALF_PI, 0, 0], bone: P });
    // Round helmet with an open face: a kid with big eyes, a tuft of hair and a grin.
    s.ball(0.37, { color: c.trim, gloss: 1, at: [0, 0.82, 0.02], bone: H, fine: true });
    s.dome(
      1,
      {
        color: skin,
        gloss: 0.4,
        at: [0, 0.8, -0.13],
        rot: [-HALF_PI, 0, 0],
        scale: [0.27, 0.25, 0.25],
        bone: H,
        shade: false,
      },
      0.25,
    );
    if (s.lod === 2)
      s.torus(0.27, 0.04, { color: c.body, gloss: 0.8, at: [0, 0.8, -0.24], scale: [1, 0.93, 1], bone: H });
    eye(s, 0.1, 0.82, -0.325, 0.062, { bone: H, lid: skin, iris: '#3f7bff', brow: '#8a4a22' });
    smile(s, 0.7, -0.375, 0.06, H, '#8a3020');
    if (s.lod > 0)
      s.gem(0.075, { color: c.body, gloss: 0.5, at: [0.04, 0.985, -0.26], scale: [1.6, 0.7, 1], bone: H });
    // The back of the helmet: an orange shell with a lit star, under the stripe.
    s.dome(
      0.378,
      { color: c.body, gloss: 1, at: [0, 0.82, 0.02], rot: [HALF_PI + 0.12, 0, 0], bone: H },
      0.155,
      [8, 12, 16][s.lod],
    );
    s.torus(
      0.376,
      0.04,
      { color: c.trim, gloss: 0.8, at: [0, 0.82, 0.02], rot: [0, HALF_PI, 0.95], bone: H },
      Math.PI - 0.95,
    );
    if (s.lod > 0) {
      s.cyl(
        0.09,
        0.09,
        0.07,
        { color: c.accent, glow: 0.9, at: [0.355, 0.8, 0.02], rot: [0, 0, HALF_PI], bone: H, mirror: true },
        s.lod === 2 ? 10 : 6,
      );
    }
    s.plate(
      starOutline(0.14),
      0.04,
      { color: mixHex(c.accent, WHITE, 0.25), glow: 0.95, at: [0, 0.8, 0.392], rot: [0.1, 0, 0], bone: H },
      s.lod === 2 ? 0.01 : 0,
    );
    // The visor glass.
    if (g.lod > 0)
      g.dome(
        0.3,
        {
          color: '#bfe6ff',
          glow: 0.5,
          alpha: 0.05,
          fresnel: true,
          at: [0, 0.8, -0.16],
          rot: [-HALF_PI, 0, 0],
          scale: [1, 0.75, 0.95],
          bone: H,
        },
        0.25,
      );
    if (g.lod > 0)
      g.pip(0.04, {
        color: WHITE,
        glow: 0.8,
        at: [-0.14, 0.93, -0.34],
        scale: [1.6, 0.6, 0.4],
        rot: [0, 0, 0.6],
        bone: H,
      });
    // Backpack aerial with a lamp and a pennant.
    s.tube(
      [
        [0.14, 0.5, 0.3],
        [0.14, 1.06, 0.31],
      ],
      0.016,
      { color: METAL, bone: F },
      4,
    );
    s.gem(0.075, { color: c.accent, glow: 1, at: [0.14, 1.1, 0.3], bone: F });
    if (g.lod === 1) g.halo(0.15, { color: c.accent, glow: 0.26, at: [0.14, 1.1, 0.3], bone: F });
    if (s.lod === 2) {
      blade(
        s,
        [
          [-0.2, 0],
          [0, -0.07],
          [0, 0.07],
        ],
        0.02,
        [0.14, 0.97, 0.31],
        c.accent,
        0.8,
        F,
      );
    }
    arms(s, c.body, c.trim, 0.25, 0.38, 0.058);
  },
};

const zazz: PilotDef = {
  rig: {
    head: [0, 0.46, 0],
    arm: [0.19, 0.36, 0],
    feature: [0, 0.38, 0.18],
    featureOn: 'pilot',
    featureMotion: 'swish',
    feature2: [0, 0.98, 0.02],
    blink: [0, 0.76, 0],
    blinkOn: 'head',
  },
  build(s, g, c) {
    const fur = mixHex(c.body, WHITE, 0.72);
    const lens = mixHex(c.accent, WHITE, 0.3);
    s.lathe(
      [
        [0, 0],
        [0.19, 0],
        [0.21, 0.14],
        [0.16, 0.36],
        [0, 0.42],
      ],
      { color: c.trim, gloss: 0.5, bone: P },
    );
    s.torus(
      0.16,
      0.055,
      { color: c.accent, glow: 0.7, at: [0, 0.43, 0], rot: [HALF_PI, 0, 0], bone: P },
      Math.PI * 2,
      s.lod === 2 ? 8 : 6,
    );
    // Wide head with cheek tufts. The face is two big cat eyes and a small muzzle, nothing else.
    s.ball(1, {
      color: c.body,
      gloss: 0.7,
      at: [0, 0.76, 0],
      scale: [0.37, 0.31, 0.33],
      bone: H,
      fine: true,
    });
    s.cone(
      0.11,
      0.2,
      { color: c.body, gloss: 0.7, at: [0.34, 0.68, -0.02], rot: [0, 0, -1.9], bone: H, mirror: true },
      5,
    );
    s.pip(0.085, { color: fur, at: [0, 0.665, -0.275], scale: [1.25, 0.8, 0.7], bone: H, shade: false });
    s.gem(0.034, {
      color: '#3a1030',
      gloss: 1,
      at: [0, 0.695, -0.335],
      scale: [1.3, 0.9, 1],
      bone: H,
      shade: false,
    });
    eye(s, 0.155, 0.785, -0.245, 0.1, {
      bone: H,
      lid: c.body,
      iris: '#d8ff5a',
      splay: 0.16,
      brow: c.trim,
    });
    // Goggles pushed up on the forehead: two round lenses that glow; the strap and its buckle
    // show from behind.
    s.torus(
      0.33,
      0.042,
      { color: c.trim, at: [0, 0.9, 0.03], rot: [HALF_PI - 0.25, 0, 0], scale: [1.06, 1, 0.96], bone: H },
      Math.PI * 2,
      s.lod === 0 ? 8 : 12,
    );
    if (s.lod > 0) {
      s.torus(
        0.092,
        0.03,
        { color: c.trim, gloss: 0.8, at: [0.13, 0.975, -0.235], rot: [-0.5, 0, 0], bone: H, mirror: true },
        Math.PI * 2,
        s.lod === 2 ? 10 : 7,
      );
    }
    (s.lod === 2 ? s.bead.bind(s) : s.pip.bind(s))(s.lod === 0 ? 0.1 : 0.085, {
      color: lens,
      glow: 0.6,
      gloss: 1,
      at: [0.13, 0.97, -0.228],
      rot: [-0.5, 0, 0],
      scale: [1, 1, 0.4],
      bone: H,
      mirror: true,
      shade: false,
    });
    s.rbox(0.13, 0.09, 0.05, 0.02, { color: c.accent, glow: 1, at: [0, 0.975, 0.335], bone: H });
    // Tabby stripes down the back of the head.
    for (const [y, z, w] of [
      [0.84, 0.305, 0.13],
      [0.75, 0.325, 0.16],
      [0.66, 0.3, 0.12],
    ] as const) {
      if (s.lod === 2)
        s.pip(1, { color: c.trim, at: [0, y, z], scale: [w, 0.026, 0.04], bone: H, shade: false });
      else s.gem(1, { color: c.trim, at: [0, y, z], scale: [w, 0.03, 0.04], bone: H, shade: false });
    }
    // Ears with glowing insides: they spring about on their own bone.
    const ear: [number, number][] = [
      [-0.13, 0],
      [0.13, 0],
      [0.03, 0.3],
    ];
    s.plate(ear, 0.09, {
      color: c.body,
      gloss: 0.7,
      at: [0.22, 0.98, 0.03],
      rot: [0, 0, -0.3],
      bone: F2,
      mirror: true,
    });
    s.plate(
      [
        [-0.07, 0.03],
        [0.07, 0.03],
        [0.02, 0.21],
      ],
      0.04,
      { color: c.accent, glow: 0.8, at: [0.215, 0.985, -0.02], rot: [0, 0, -0.3], bone: F2, mirror: true },
      0.01,
    );
    // A fat striped tail curling up over the seat back, with a lit tip: it whips about.
    s.tube(
      s.lod === 0
        ? [
            [0, 0.36, 0.14],
            [0, 0.62, 0.64],
            [0, 1.04, 0.52],
          ]
        : [
            [0, 0.36, 0.14],
            [0, 0.5, 0.48],
            [0, 0.8, 0.66],
            [0, 1.04, 0.52],
          ],
      [0.08, 0.08, 0.07, 0.055],
      { color: c.body, gloss: 0.6, bone: F },
      s.lod === 2 ? 7 : 5,
    );
    if (s.lod > 0) {
      s.band(0.088, 0.088, 0.06, { color: c.trim, at: [0, 0.52, 0.5], rot: [0.9, 0, 0], bone: F }, 6);
      s.band(0.082, 0.082, 0.06, { color: c.trim, at: [0, 0.78, 0.665], rot: [0.1, 0, 0], bone: F }, 6);
    }
    s.bead(0.105, { color: c.accent, glow: 0.9, at: [0, 1.08, 0.49], bone: F }, s.lod === 1 ? 1 : 0);
    if (g.lod === 1) g.halo(0.2, { color: c.accent, glow: 0.26, at: [0, 1.08, 0.49], bone: F });
    arms(s, c.trim, c.body, 0.2, 0.36, 0.05, 0.08);
  },
};

const mimi: PilotDef = {
  rig: {
    head: [0, 0.4, 0],
    arm: [0.28, 0.3, 0],
    feature: [0, 1.04, 0.06],
    featureOn: 'head',
    featureMotion: 'wobble',
    feature2: [0, 0.62, 0.02],
    blink: [0, 0.8, 0.03],
    blinkOn: 'head',
  },
  build(s, g, c) {
    // The bowl's collar, with a lit base.
    s.lathe(
      [
        [0, 0.12],
        [0.23, 0.12],
        [0.33, 0.24],
        [0.345, 0.36],
        [0.29, 0.42],
        [0, 0.42],
      ],
      { color: METAL, gloss: 0.8, bone: P },
    );
    s.band(0.35, 0.338, 0.07, { color: c.accent, glow: 1, at: [0, 0.3, 0], bone: P });
    // A bubbler on the back of the collar, with a hose into the bowl.
    s.rbox(0.22, 0.16, 0.12, 0.04, { color: DARK, gloss: 0.6, at: [0, 0.3, 0.36], bone: P });
    if (s.lod > 0) s.gem(0.04, { color: c.accent, glow: 1, at: [0.05, 0.31, 0.425], bone: P, mirror: true });
    else s.gem(0.05, { color: c.accent, glow: 1, at: [0, 0.31, 0.425], bone: P });
    if (s.lod > 0) {
      s.tube(
        [
          [0, 0.37, 0.38],
          [0.03, 0.5, 0.4],
          [0, 0.56, 0.3],
        ],
        0.028,
        { color: DARK, gloss: 0.4, bone: P },
        4,
      );
    }
    // The octopus: a tall mantle, wide eyes, rosy cheeks, a little smile.
    s.ball(
      1,
      { color: c.body, gloss: 0.9, at: [0, 0.78, 0.03], scale: [0.25, 0.25, 0.25], bone: H, fine: true },
      1,
    );
    s.ball(
      1,
      { color: c.body, gloss: 0.9, at: [0, 0.93, 0.08], scale: [0.21, 0.19, 0.22], bone: H, fine: true },
      2,
    );
    eye(s, 0.105, 0.78, -0.165, 0.078, { bone: H, lid: c.body, splay: 0.25, brow: '#0c6a60' });
    if (s.lod > 0)
      s.gem(0.05, {
        color: c.trim,
        glow: 0.35,
        at: [0.19, 0.69, -0.13],
        scale: [1, 0.7, 0.5],
        bone: H,
        mirror: true,
      });
    smile(s, 0.68, -0.222, 0.04, H, '#0c4a44');
    // Spots down the back of the mantle.
    for (const [x, y, z, r] of [
      [0, 1.0, 0.285, 0.05],
      [0.1, 0.86, 0.255, 0.04],
      [-0.1, 0.86, 0.255, 0.04],
      [0, 0.74, 0.27, 0.035],
    ] as const) {
      if (s.lod === 0) s.gem(r, { color: c.trim, glow: 0.3, at: [x, y, z], scale: [1, 1, 0.35], bone: H });
      else s.pip(r, { color: c.trim, glow: 0.3, at: [x, y, z], scale: [1, 1, 0.35], bone: H });
    }
    // Tentacles curling under her, on their own bone so they sway.
    const curl = (x: number, z: number): void => {
      s.tube(
        s.lod === 2
          ? [
              [x, 0.64, z],
              [x * 1.7, 0.5, z * 1.7],
              [x * 2.1, 0.52, z * 2.1],
              [x * 2.0, 0.62, z * 2.3],
            ]
          : [
              [x, 0.64, z],
              [x * 1.9, 0.5, z * 1.9],
              [x * 2.0, 0.62, z * 2.3],
            ],
        [0.06, 0.045, 0.028],
        { color: c.body, gloss: 0.9, bone: F2 },
        4,
      );
    };
    curl(0.11, -0.06);
    curl(-0.11, -0.06);
    if (s.lod > 0) {
      curl(0.1, 0.1);
      curl(-0.1, 0.1);
    }
    // A bow on top.
    s.pip(0.075, {
      color: c.trim,
      glow: 0.3,
      gloss: 0.8,
      at: [0.08, 1.12, 0.06],
      scale: [1.1, 0.8, 0.6],
      rot: [0, 0, 0.35],
      bone: F,
      mirror: true,
    });
    if (s.lod > 0) s.gem(0.045, { color: c.trim, glow: 0.3, at: [0, 1.11, 0.06], bone: F });
    // The bowl: a smooth ball of glass that shows only as a rim of light, one small crisp glint,
    // and a bubble or two.
    g.ball(0.45, {
      color: '#a8e2ff',
      glow: 0.5,
      alpha: 0.04,
      fresnel: true,
      at: [0, 0.82, 0.02],
      bone: H,
      fine: true,
    });
    (g.lod === 2 ? g.bead.bind(g) : g.pip.bind(g))(0.034, {
      color: WHITE,
      glow: 0.9,
      at: [-0.2, 1.06, -0.27],
      scale: [0.8, 1.6, 0.4],
      rot: [0, 0, -0.5],
      bone: H,
    });
    (g.lod === 2 ? g.bead.bind(g) : g.pip.bind(g))(0.03, {
      color: WHITE,
      glow: 0.8,
      at: [0.22, 1.05, 0.28],
      scale: [0.8, 1.5, 0.4],
      rot: [0, 0, 0.5],
      bone: H,
    });
    if (g.lod === 2) {
      g.pip(0.03, { color: '#d8f4ff', glow: 0.5, alpha: 0.1, fresnel: true, at: [0.24, 0.98, 0.1], bone: H });
      g.pip(0.02, { color: '#d8f4ff', glow: 0.5, alpha: 0.1, fresnel: true, at: [0.2, 1.07, 0.16], bone: H });
    }
    // Two long tentacles come out through the collar to steer.
    arms(s, c.body, c.trim, 0.3, 0.3, 0.048, 0.065);
  },
};

const ROOK_NECK: V3 = [0, 0.55, 0];
const rook: PilotDef = {
  rig: {
    head: [0, 0.52, 0],
    arm: [0.34, 0.38, 0],
    feature: [0, 1.0, 0.04],
    featureOn: 'head',
    featureMotion: 'wobble',
    blink: [0, 0.8, 0],
    blinkOn: 'head',
  },
  build(s, _g, c) {
    const horn = '#f6eedb';
    const slot = '#120c24';
    // A barrel chest in plate armour.
    s.lathe(
      [
        [0, 0],
        [0.27, 0],
        [0.32, 0.16],
        [0.33, 0.36],
        [0.22, 0.5],
        [0, 0.52],
      ],
      { color: c.body, gloss: 0.8, bone: P, scale: [1.18, 1, 0.82] },
    );
    const plate = s.lod === 0 ? 0.3 : 1;
    s.rbox(0.42 * plate, 0.24, 0.08, 0.04, {
      color: c.trim,
      gloss: 0.9,
      at: [0, 0.32, -0.23],
      rot: [-0.12, 0, 0],
      bone: P,
      scale: [1 / plate, 1, 1],
    });
    // A round shield slung on the back, with a lit boss.
    s.lathe(
      s.lod === 2
        ? [
            [0, 0],
            [0.23, 0],
            [0.26, 0.035],
            [0.22, 0.07],
            [0.09, 0.1],
            [0, 0.1],
          ]
        : [
            [0, 0],
            [0.24, 0],
            [0.25, 0.05],
            [0.1, 0.1],
            [0, 0.1],
          ],
      { color: c.trim, gloss: 0.9, at: [0, 0.31, 0.21], rot: [HALF_PI + 0.1, 0, 0], bone: P },
    );
    if (s.lod > 0)
      s.band(0.262, 0.262, 0.03, {
        color: c.body,
        gloss: 0.9,
        at: [0, 0.306, 0.246],
        rot: [HALF_PI + 0.1, 0, 0],
        bone: P,
      });
    s.pip(0.07, { color: c.accent, glow: 1, at: [0, 0.3, 0.315], scale: [1, 1, 0.6], bone: P });
    s.ball(
      0.17,
      { color: c.trim, gloss: 0.9, at: [0.41, 0.45, 0], scale: [1.1, 0.8, 1.15], bone: P, mirror: true },
      4,
    );
    s.cone(
      0.055,
      0.17,
      { color: c.accent, glow: 0.8, at: [0.48, 0.59, 0], rot: [0, 0, -0.6], bone: P, mirror: true },
      5,
    );
    // A big helmeted head: a dark slot with two bright eyes under a brow, a jaw guard, two curved
    // horns, and a comb along the top.
    s.scaled(ROOK_NECK, 1.2, () => {
      s.rbox(0.42, 0.38, 0.42, 0.13, { color: c.body, gloss: 0.9, at: [0, 0.76, 0], bone: H, fine: true }, 3);
      s.rbox(0.3, 0.14, 0.16, 0.06, {
        color: c.trim,
        gloss: 0.9,
        at: [0, 0.63, -0.17],
        scale: [1.2, 1, 1],
        bone: H,
      });
      s.rbox(0.34, 0.13, 0.05, 0.025, { color: slot, at: [0, 0.8, -0.193], bone: H, shade: false });
      s.rbox(0.09, 0.08, 0.03, 0.03, {
        color: '#ffe15a',
        glow: 1,
        at: [0.085, 0.8, -0.214],
        bone: H,
        mirror: true,
      });
      s.box(0.19, 0.045, 0.06, {
        color: c.trim,
        gloss: 0.9,
        at: [0.1, 0.875, -0.2],
        rot: [0, 0, -0.22],
        bone: Bone.Brow,
        mirror: true,
      });
      s.box(0.12, 0.1, 0.03, { color: slot, at: [0.085, 0.8, -0.224], bone: B, mirror: true, shade: false });
      if (s.lod > 0) {
        s.box(0.1, 0.022, 0.03, {
          color: '#ffe15a',
          glow: 1,
          at: [0.085, 0.785, -0.232],
          bone: B,
          mirror: true,
        });
      }
      // The back of the helmet: a neck guard and a lit slit.
      s.rbox(0.32, 0.09, 0.06, 0.03, { color: c.trim, gloss: 0.9, at: [0, 0.655, 0.2], bone: H });
      s.rbox(0.2, 0.045, 0.04, 0.018, { color: c.accent, glow: 1, at: [0, 0.79, 0.205], bone: H });
      s.tube(
        [
          [0.18, 0.86, 0],
          [0.47, 0.92, -0.01],
          [0.5, 1.28, -0.05],
        ],
        [0.1, 0.085, 0.05, 0.016],
        { color: horn, gloss: 0.8, bone: H, mirror: true },
        s.lod === 2 ? 7 : 5,
      );
      if (s.lod > 0) {
        s.band(
          0.105,
          0.1,
          0.05,
          {
            color: c.accent,
            glow: 0.9,
            at: [0.3, 0.875, 0],
            rot: [0, 0, HALF_PI - 0.15],
            bone: H,
            mirror: true,
          },
          8,
        );
      }
      // The comb: a smooth, fat ridge from brow to nape in the seat colour, shaded like the rest.
      s.tube(
        [
          [0, 0.9, -0.2],
          [0, 1.02, -0.09],
          [0, 1.03, 0.1],
          [0, 0.9, 0.23],
        ],
        [0.035, 0.07, 0.075, 0.04],
        { color: c.accent, glow: 0.3, gloss: 0.9, bone: F, scale: [0.75, 1, 1] },
        s.lod === 2 ? 7 : 5,
      );
    });
    arms(s, c.body, c.trim, 0.36, 0.38, 0.085, 0.115);
  },
};

const boulder: PilotDef = {
  rig: {
    head: [0, 0.56, 0],
    arm: [0.4, 0.4, 0],
    feature: [0.04, 1.03, 0.02],
    featureOn: 'head',
    featureMotion: 'wobble',
    blink: [0, 0.8, 0.02],
    blinkOn: 'head',
    signal: [0, 0.6, 0.25],
    signalOn: 'pilot',
    signalMode: 'boost',
  },
  build(s, g, c) {
    // Warm sandstone: a few big rounded boulders, with glowing veins and a crown of crystals on
    // the shoulders and back, where the chase camera looks.
    const stone = '#dfb88c';
    const shade = '#b98a60';
    const vein = (x: number, y: number, z: number, len: number, tilt: number, bone: number): void => {
      s.box(0.045, len, 0.05, { color: c.body, glow: 1, at: [x, y, z], rot: [0, 0, tilt], bone });
    };
    s.rbox(0.84, 0.6, 0.68, 0.2, { color: stone, gloss: 0.1, at: [0, 0.28, 0.02], bone: P }, 2);
    s.rbox(0.3, 0.27, 0.34, 0.1, {
      color: shade,
      gloss: 0.1,
      at: [0.47, 0.45, 0.02],
      rot: [0, 0, -0.2],
      bone: P,
      mirror: true,
    });
    // A glowing heart in the chest, and veins.
    s.pip(0.1, { color: c.body, glow: 1, at: [0, 0.34, -0.325], scale: [1, 1, 0.5], bone: P });
    if (s.lod > 0) {
      vein(0.15, 0.24, -0.322, 0.2, 0.9, P);
      vein(-0.16, 0.4, -0.322, 0.18, -0.8, P);
    }
    vein(0.2, 0.3, 0.362, 0.3, -0.5, P);
    if (s.lod > 0) vein(-0.22, 0.26, 0.362, 0.26, 0.6, P);
    // A big square head: round ember eyes under a heavy brow that moves, and a jutting jaw.
    s.rbox(0.6, 0.46, 0.52, 0.17, { color: stone, gloss: 0.1, at: [0, 0.8, 0], bone: H, fine: true }, 2);
    if (s.lod === 0) s.box(0.44, 0.13, 0.18, { color: shade, gloss: 0.1, at: [0, 0.64, -0.19], bone: H });
    else s.rbox(0.44, 0.13, 0.18, 0.055, { color: shade, gloss: 0.1, at: [0, 0.64, -0.19], bone: H });
    if (s.lod > 0)
      s.gem(0.045, {
        color: '#f6eedb',
        gloss: 0.8,
        at: [0.11, 0.715, -0.25],
        scale: [1, 1.3, 1],
        bone: H,
        mirror: true,
      });
    eye(s, 0.14, 0.835, -0.215, 0.12, { bone: H, lid: shade, iris: c.body });
    const brow = {
      color: shade,
      gloss: 0.1,
      at: [0, 0.955, -0.2] as V3,
      rot: [0.28, 0, 0] as V3,
      bone: Bone.Brow,
    };
    if (s.lod === 0) s.box(0.54, 0.11, 0.16, brow);
    else s.rbox(0.54, 0.11, 0.16, 0.05, brow);
    vein(0.08, 0.84, 0.262, 0.2, 0.4, H);
    if (s.lod > 0) vein(-0.1, 0.72, 0.262, 0.14, -0.7, H);
    // Crystals: a cluster on the back and one on each shoulder. They run hot on a boost.
    const crystal = (
      x: number,
      y: number,
      z: number,
      h: number,
      r: number,
      rx: number,
      rz: number,
      pale = 0,
    ): void => {
      s.cone(
        r,
        h,
        { color: mixHex(c.body, WHITE, pale), glow: 0.88, at: [x, y, z], rot: [rx, 0, rz], bone: P },
        6,
      );
    };
    crystal(-0.2, 0.78, 0.32, 0.5, 0.12, 0.4, 0.3);
    crystal(0.2, 0.72, 0.34, 0.38, 0.1, 0.45, -0.35);
    crystal(0, 0.64, 0.42, 0.28, 0.075, 0.7, 0, 0.45);
    crystal(0.52, 0.66, 0.06, 0.26, 0.075, 0.15, -0.45);
    if (s.lod > 0) crystal(-0.5, 0.64, 0.02, 0.2, 0.065, 0.1, 0.5, 0.3);
    if (g.lod === 1) g.halo(0.34, { color: c.body, glow: 0.2, at: [0, 0.76, 0.36], bone: P });
    s.gem(0.07, { color: WHITE, glow: 1, at: [-0.27, 0.99, 0.41], bone: Bone.Signal });
    s.gem(0.055, { color: WHITE, glow: 1, at: [0.26, 0.88, 0.41], bone: Bone.Signal });
    g.halo(0.5, { color: c.body, glow: 0.3, at: [0, 0.8, 0.38], bone: Bone.Signal });
    // A sprout on top of the head, with a lit bud.
    s.tube(
      [
        [0.04, 1.03, 0.02],
        [0.05, 1.15, 0.04],
        [0.02, 1.25, 0.02],
      ],
      0.018,
      { color: '#4fae3a', bone: F },
      4,
    );
    (s.lod === 2 ? s.pip.bind(s) : s.gem.bind(s))(0.06, {
      color: '#6fd24a',
      gloss: 0.6,
      at: [0.1, 1.19, 0.03],
      scale: [1.4, 0.35, 0.8],
      rot: [0, 0, 0.5],
      bone: F,
    });
    if (s.lod > 0)
      (s.lod === 2 ? s.pip.bind(s) : s.gem.bind(s))(0.05, {
        color: '#6fd24a',
        gloss: 0.6,
        at: [-0.04, 1.17, 0.04],
        scale: [1.4, 0.35, 0.8],
        rot: [0, 0, -0.5],
        bone: F,
      });
    s.gem(0.055, { color: c.accent, glow: 1, at: [0.02, 1.28, 0.02], bone: F });
    arms(s, shade, stone, 0.4, 0.4, 0.1, 0.14);
  },
};

export const PILOT_DEFS: Record<PilotId, PilotDef> = { pix, blip, sprocket, nova, zazz, mimi, rook, boulder };
