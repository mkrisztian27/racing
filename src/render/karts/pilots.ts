/**
 * The eight pilots, each built from a few dozen primitives. Pilot space: origin on the seat, +Y up,
 * facing -Z, about 1.1 m tall before the kart's pilot scale.
 *
 * The chase camera looks at the BACK of the pilot, so every pilot has something that reads from
 * behind and in outline: an antenna, three eye stalks, a rotor, a backpack aerial, ears and a
 * tail, a glass bowl, horns, glowing crystals.
 */
import { Color, ExtrudeGeometry, Shape } from 'three';
import type { PilotId } from '@/core/types';
import type { GeoBuilder, V3 } from './builder';
import { Bone, type KartColors } from './chassis';

export interface PilotRig {
  /** Neck: the head turns about this point. */
  head: V3;
  /** Right shoulder: the arm swings up from here to wave. */
  arm: V3;
  /** Root of the pilot's loose part (antenna, stalks, rotor, tail, crest, crystals). */
  feature: V3;
  featureOn: 'head' | 'pilot';
  /** wobble: springs with the steering; spin: turns like a rotor; swish: sways like a tail. */
  featureMotion: 'wobble' | 'spin' | 'swish';
}

interface PilotDef {
  rig: PilotRig;
  build(s: GeoBuilder, g: GeoBuilder, c: KartColors): void;
}

const HALF_PI = Math.PI / 2;
const DARK = '#14162a';
const METAL = '#727a99';
const WHITE = '#ffffff';
const P = Bone.Pilot;
const H = Bone.Head;
const F = Bone.Feature;

const mixA = new Color();
const mixB = new Color();
function mixHex(a: string, b: string, t: number): string {
  return `#${mixA.set(a).lerp(mixB.set(b), t).getHexString()}`;
}

/** Both arms reaching down and forward to the steering yoke. The right one is on the Arm bone. */
function arms(s: GeoBuilder, color: string, hand: string, x: number, y: number, r: number, len = 0.36): void {
  const dy = -0.55;
  const dz = -0.83;
  for (const side of [1, -1]) {
    const bone = side === 1 ? Bone.Arm : P;
    s.cyl(
      r,
      r * 0.85,
      len,
      { color, at: [x * side, y + (dy * len) / 2, (dz * len) / 2], rot: [0.98, 0, 0], bone },
      6,
    );
    s.bead(r * 1.5, { color: hand, at: [x * side, y + dy * len, dz * len], bone });
  }
}

/** A flat five-pointed star facing -Z. */
function starGeometry(radius: number, depth: number): ExtrudeGeometry {
  const shape = new Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? radius : radius * 0.45;
    const a = HALF_PI + (i * Math.PI) / 5;
    if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  return new ExtrudeGeometry(shape, { depth, bevelEnabled: false });
}

const pix: PilotDef = {
  rig: {
    head: [0, 0.52, 0],
    arm: [0.26, 0.4, 0],
    feature: [0, 0.97, 0],
    featureOn: 'head',
    featureMotion: 'wobble',
  },
  build(s, _g, c) {
    s.box(0.44, 0.4, 0.3, { color: c.body, at: [0, 0.24, 0], bone: P });
    s.box(0.3, 0.2, 0.04, { color: c.trim, at: [0, 0.28, -0.16], bone: P });
    s.box(0.08, 0.08, 0.03, { color: c.accent, glow: 1, at: [0.06, 0.3, -0.185], bone: P });
    s.box(0.32, 0.26, 0.05, { color: c.trim, at: [0, 0.26, 0.16], bone: P });
    s.box(0.22, 0.05, 0.03, { color: c.accent, glow: 1, at: [0, 0.32, 0.19], bone: P });
    s.cyl(0.07, 0.07, 0.12, { color: DARK, at: [0, 0.49, 0], bone: P }, 6);
    // A big square head with a screen for a face.
    s.box(0.58, 0.44, 0.46, { color: c.body, at: [0, 0.77, 0], bone: H });
    s.box(0.48, 0.3, 0.04, { color: '#0c1020', at: [0, 0.77, -0.235], bone: H });
    s.box(0.1, 0.13, 0.03, { color: '#a8f6ff', glow: 1, at: [0.12, 0.8, -0.255], bone: H, mirror: true });
    s.box(0.16, 0.03, 0.03, { color: '#a8f6ff', glow: 1, at: [0, 0.68, -0.255], bone: H });
    s.cyl(
      0.08,
      0.08,
      0.08,
      { color: c.trim, at: [0.32, 0.77, 0], rot: [0, 0, HALF_PI], bone: H, mirror: true },
      6,
    );
    s.box(0.42, 0.06, 0.03, { color: c.accent, glow: 0.9, at: [0, 0.86, 0.235], bone: H });
    s.box(0.34, 0.14, 0.03, { color: c.trim, at: [0, 0.7, 0.235], bone: H });
    s.cyl(0.02, 0.02, 0.32, { color: c.trim, at: [0, 1.14, 0], bone: F }, 4);
    s.bead(0.085, { color: c.accent, glow: 1, at: [0, 1.33, 0], bone: F });
    arms(s, c.trim, c.body, 0.29, 0.4, 0.055);
  },
};

const blip: PilotDef = {
  rig: {
    head: [0, 0.22, 0],
    arm: [0.3, 0.3, 0],
    feature: [0, 0.84, 0],
    featureOn: 'head',
    featureMotion: 'wobble',
  },
  build(s, _g, c) {
    s.torus(0.27, 0.08, { color: c.trim, at: [0, 0.16, 0], rot: [HALF_PI, 0, 0], bone: P });
    s.torus(0.31, 0.03, { color: c.accent, glow: 0.9, at: [0, 0.27, 0], rot: [HALF_PI, 0, 0], bone: P });
    // The jelly bell: the whole body is the head.
    s.ball(1, { color: c.body, at: [0, 0.52, 0], scale: [0.37, 0.4, 0.35], bone: H });
    s.bead(0.07, {
      color: mixHex(c.body, WHITE, 0.6),
      at: [-0.16, 0.7, -0.2],
      scale: [1, 1.4, 0.6],
      bone: H,
    });
    s.box(0.16, 0.035, 0.04, { color: c.trim, at: [0, 0.44, -0.335], bone: H });
    // Three eyes on stalks: the middle one straight up, the outer two splayed.
    const eye = (x: number, y: number, tilt: number): void => {
      s.cyl(
        0.035,
        0.045,
        0.24,
        { color: c.body, at: [x * 0.62, y - 0.17, 0], rot: [0, 0, tilt], bone: F },
        5,
      );
      s.bead(0.105, { color: WHITE, glow: 0.35, at: [x, y, 0], bone: F });
      s.bead(0.05, { color: DARK, at: [x, y, -0.085], bone: F });
    };
    eye(0, 1.16, 0);
    eye(0.29, 1.06, -0.75);
    eye(-0.29, 1.06, 0.75);
    arms(s, c.body, c.trim, 0.3, 0.3, 0.05, 0.3);
  },
};

const sprocket: PilotDef = {
  rig: {
    head: [0, 0.2, 0],
    arm: [0.25, 0.26, 0],
    feature: [0, 0.9, 0],
    featureOn: 'head',
    featureMotion: 'spin',
  },
  build(s, _g, c) {
    s.cyl(0.17, 0.23, 0.2, { color: c.trim, at: [0, 0.1, 0], bone: P });
    s.torus(0.21, 0.03, { color: c.accent, glow: 1, at: [0, 0.2, 0], rot: [HALF_PI, 0, 0], bone: P });
    // A ball with one big lamp of an eye.
    s.ball(0.36, { color: c.body, at: [0, 0.56, 0], bone: H });
    s.torus(0.352, 0.04, { color: c.trim, at: [0, 0.5, 0], rot: [HALF_PI, 0, 0], bone: H });
    s.cyl(0.2, 0.2, 0.07, { color: c.trim, at: [0, 0.62, -0.3], rot: [HALF_PI, 0, 0], bone: H });
    s.cyl(0.16, 0.16, 0.07, {
      color: WHITE,
      glow: 0.4,
      at: [0, 0.62, -0.315],
      rot: [HALF_PI, 0, 0],
      bone: H,
    });
    s.cyl(0.085, 0.085, 0.07, {
      color: '#12b8ff',
      glow: 1,
      at: [0, 0.62, -0.33],
      rot: [HALF_PI, 0, 0],
      bone: H,
    });
    s.box(0.2, 0.1, 0.04, { color: c.accent, glow: 0.9, at: [0, 0.66, 0.335], rot: [-0.25, 0, 0], bone: H });
    s.cyl(
      0.04,
      0.04,
      0.05,
      { color: c.trim, at: [0.14, 0.5, 0.335], rot: [HALF_PI, 0, 0], bone: H, mirror: true },
      6,
    );
    // Rotor beanie.
    s.cyl(0.028, 0.028, 0.18, { color: c.trim, at: [0, 0.98, 0], bone: F }, 5);
    s.box(0.78, 0.022, 0.1, { color: c.trim, at: [0, 1.07, 0], bone: F });
    s.box(0.12, 0.028, 0.11, { color: c.accent, glow: 1, at: [0.34, 1.07, 0], bone: F, mirror: true });
    s.bead(0.05, { color: c.accent, glow: 1, at: [0, 1.1, 0], bone: F });
    arms(s, METAL, c.trim, 0.25, 0.26, 0.035, 0.32);
  },
};

const nova: PilotDef = {
  rig: {
    head: [0, 0.5, 0],
    arm: [0.25, 0.38, 0],
    feature: [0.13, 0.5, 0.27],
    featureOn: 'pilot',
    featureMotion: 'wobble',
  },
  build(s, _g, c) {
    s.cyl(0.19, 0.22, 0.42, { color: c.body, at: [0, 0.22, 0], bone: P });
    s.box(0.22, 0.15, 0.06, { color: c.trim, at: [0, 0.28, -0.2], bone: P });
    s.box(0.06, 0.05, 0.03, { color: c.accent, glow: 1, at: [0.05, 0.3, -0.235], bone: P });
    s.box(0.38, 0.42, 0.2, { color: c.trim, at: [0, 0.3, 0.26], bone: P });
    s.box(0.09, 0.18, 0.03, { color: c.accent, glow: 1, at: [0.1, 0.32, 0.365], bone: P, mirror: true });
    s.torus(0.2, 0.045, { color: c.trim, at: [0, 0.46, 0], rot: [HALF_PI, 0, 0], bone: P });
    // Round helmet, dark visor, a star on the visor and a stripe over the top.
    s.ball(0.35, { color: c.trim, at: [0, 0.8, 0], bone: H });
    s.ball(1, { color: '#141a3c', at: [0, 0.8, -0.14], scale: [0.28, 0.23, 0.26], bone: H });
    s.add(starGeometry(0.11, 0.03), {
      color: c.body,
      glow: 1,
      at: [0.09, 0.85, -0.41],
      rot: [0.15, 0.2, 0.2],
      bone: H,
    });
    s.torus(0.352, 0.035, { color: c.body, at: [0, 0.8, 0], rot: [0, HALF_PI, 0], bone: H });
    s.cyl(
      0.08,
      0.08,
      0.06,
      { color: c.accent, glow: 0.9, at: [0.34, 0.8, 0], rot: [0, 0, HALF_PI], bone: H, mirror: true },
      6,
    );
    // Backpack aerial with a lamp.
    s.cyl(0.016, 0.016, 0.5, { color: METAL, at: [0.13, 0.75, 0.27], bone: F }, 4);
    s.bead(0.065, { color: c.accent, glow: 1, at: [0.13, 1.02, 0.27], bone: F });
    arms(s, c.body, c.trim, 0.25, 0.38, 0.06);
  },
};

const zazz: PilotDef = {
  rig: {
    head: [0, 0.48, 0],
    arm: [0.2, 0.38, 0],
    feature: [0, 0.12, 0.42],
    featureOn: 'pilot',
    featureMotion: 'swish',
  },
  build(s, _g, c) {
    s.cyl(0.15, 0.2, 0.42, { color: c.trim, at: [0, 0.22, 0], bone: P });
    s.torus(0.17, 0.055, { color: c.accent, glow: 0.6, at: [0, 0.45, 0], rot: [HALF_PI, 0, 0], bone: P });
    // Wide head, tall ears, goggles with a strap that shows from behind.
    s.ball(1, { color: c.body, at: [0, 0.75, 0], scale: [0.35, 0.29, 0.31], bone: H });
    s.bead(0.1, {
      color: mixHex(c.body, WHITE, 0.75),
      at: [0, 0.67, -0.27],
      scale: [1.3, 0.8, 0.7],
      bone: H,
    });
    s.bead(0.03, { color: DARK, at: [0, 0.7, -0.345], bone: H });
    s.cone(
      0.15,
      0.34,
      { color: c.body, at: [0.21, 1.06, 0.02], rot: [0, 0, -0.32], bone: H, mirror: true },
      4,
    );
    s.cone(
      0.085,
      0.22,
      { color: c.accent, glow: 0.7, at: [0.2, 1.04, -0.045], rot: [0, 0, -0.32], bone: H, mirror: true },
      4,
    );
    s.torus(0.325, 0.045, {
      color: c.trim,
      at: [0, 0.81, 0.01],
      rot: [HALF_PI, 0, 0],
      scale: [1.06, 1, 0.96],
      bone: H,
    });
    s.cyl(0.125, 0.125, 0.1, {
      color: c.trim,
      at: [0.15, 0.81, -0.26],
      rot: [HALF_PI, 0, 0],
      bone: H,
      mirror: true,
    });
    s.cyl(0.09, 0.09, 0.03, {
      color: '#8af4ff',
      glow: 1,
      at: [0.15, 0.81, -0.315],
      rot: [HALF_PI, 0, 0],
      bone: H,
      mirror: true,
    });
    // Tail curling up behind the seat.
    s.cyl(0.05, 0.06, 0.5, { color: c.body, at: [0, 0.36, 0.5], rot: [0.32, 0, 0], bone: F }, 6);
    s.cyl(0.045, 0.05, 0.3, { color: c.body, at: [0, 0.72, 0.55], rot: [-0.35, 0, 0], bone: F }, 6);
    s.bead(0.085, { color: c.accent, glow: 0.8, at: [0, 0.88, 0.49], bone: F });
    arms(s, c.trim, c.body, 0.2, 0.38, 0.05);
  },
};

const mimi: PilotDef = {
  rig: {
    head: [0, 0.4, 0],
    arm: [0.3, 0.28, 0],
    feature: [0, 0.98, 0.02],
    featureOn: 'head',
    featureMotion: 'wobble',
  },
  build(s, g, c) {
    s.cyl(0.31, 0.25, 0.14, { color: METAL, at: [0, 0.3, 0], bone: P });
    s.cyl(0.26, 0.22, 0.05, { color: c.accent, glow: 1, at: [0, 0.21, 0], bone: P });
    s.torus(0.32, 0.045, { color: c.trim, glow: 0.35, at: [0, 0.38, 0], rot: [HALF_PI, 0, 0], bone: P });
    // The octopus: a tall mantle, wide eyes, rosy cheeks, stubby tentacles underneath.
    s.ball(1, { color: c.body, at: [0, 0.7, 0.02], scale: [0.25, 0.24, 0.25], bone: H });
    s.bead(0.2, { color: c.body, at: [0, 0.86, 0.07], bone: H });
    s.bead(0.075, { color: WHITE, glow: 0.35, at: [0.11, 0.7, -0.19], bone: H, mirror: true });
    s.bead(0.04, { color: DARK, at: [0.11, 0.7, -0.25], bone: H, mirror: true });
    s.cyl(
      0.05,
      0.05,
      0.03,
      { color: c.trim, glow: 0.4, at: [0.18, 0.61, -0.17], rot: [HALF_PI, 0, -0.7], bone: H, mirror: true },
      5,
    );
    s.cone(
      0.06,
      0.18,
      { color: c.body, at: [0.13, 0.48, -0.08], rot: [Math.PI, 0, 0.3], bone: H, mirror: true },
      5,
    );
    // A bow on top.
    s.cone(
      0.07,
      0.13,
      { color: c.trim, glow: 0.3, at: [0.07, 1.05, 0.05], rot: [0, 0, HALF_PI], bone: F, mirror: true },
      5,
    );
    // The bowl: glass rim light, a faint water tint and a glint.
    g.ball(0.43, { color: '#9fdcff', glow: 0.34, alpha: 0.04, fresnel: true, at: [0, 0.76, 0], bone: H });
    g.bead(0.06, { color: WHITE, glow: 0.8, at: [0.2, 0.98, -0.27], scale: [0.8, 1.7, 0.4], bone: H });
    arms(s, c.body, c.trim, 0.3, 0.28, 0.055);
  },
};

const rook: PilotDef = {
  rig: {
    head: [0, 0.5, 0],
    arm: [0.36, 0.36, 0],
    feature: [0, 0.92, 0.02],
    featureOn: 'head',
    featureMotion: 'wobble',
  },
  build(s, _g, c) {
    const horn = '#f4ecd6';
    s.box(0.64, 0.44, 0.38, { color: c.body, at: [0, 0.25, 0], bone: P });
    s.box(0.42, 0.24, 0.05, { color: c.trim, at: [0, 0.31, -0.2], bone: P });
    s.box(0.46, 0.3, 0.05, { color: c.trim, at: [0, 0.28, 0.2], bone: P });
    s.box(0.26, 0.06, 0.03, { color: c.accent, glow: 1, at: [0, 0.32, 0.235], bone: P });
    s.ball(0.17, { color: c.trim, at: [0.43, 0.44, 0], scale: [1.1, 0.75, 1.15], bone: P, mirror: true });
    s.cone(
      0.055,
      0.18,
      { color: c.accent, glow: 0.7, at: [0.5, 0.58, 0], rot: [0, 0, -0.6], bone: P, mirror: true },
      5,
    );
    // A small helmeted head with a glowing slit and two big horns.
    s.box(0.42, 0.36, 0.4, { color: c.body, at: [0, 0.74, 0], bone: H });
    s.box(0.36, 0.12, 0.12, { color: c.trim, at: [0, 0.61, -0.18], bone: H });
    s.box(0.32, 0.07, 0.03, { color: '#ffe15a', glow: 1, at: [0, 0.78, -0.21], bone: H });
    s.box(0.3, 0.05, 0.03, { color: c.trim, at: [0, 0.68, 0.205], bone: H });
    s.cyl(
      0.06,
      0.095,
      0.28,
      { color: horn, at: [0.32, 0.86, 0], rot: [0, 0, -1.1], bone: H, mirror: true },
      6,
    );
    s.cone(0.062, 0.38, { color: horn, at: [0.48, 1.08, 0], rot: [0, 0, -0.12], bone: H, mirror: true }, 6);
    // Crest along the top of the helmet.
    s.box(0.08, 0.18, 0.36, { color: c.accent, glow: 0.85, at: [0, 1.0, 0.02], bone: F });
    arms(s, c.body, c.trim, 0.36, 0.36, 0.09);
  },
};

const boulder: PilotDef = {
  rig: {
    head: [0, 0.54, 0],
    arm: [0.38, 0.36, 0],
    feature: [0, 0.5, 0.26],
    featureOn: 'pilot',
    featureMotion: 'wobble',
  },
  build(s, _g, c) {
    const rock = mixHex(c.trim, c.body, 0.5);
    const lump = mixHex(c.trim, c.body, 0.18);
    const crack = (x: number, y: number, z: number, len: number, tilt: number, bone: number): void => {
      s.box(0.07, len, 0.1, { color: c.body, glow: 1, at: [x, y, z], rot: [0, 0, tilt], bone });
    };
    s.chunk(0.4, { color: rock, at: [0, 0.27, 0.02], scale: [1.15, 0.95, 0.95], bone: P });
    s.rock(0.21, { color: lump, at: [0.45, 0.42, 0.02], bone: P, mirror: true });
    crack(0.1, 0.3, -0.33, 0.34, 0.45, P);
    crack(-0.1, 0.22, -0.33, 0.26, -0.7, P);
    crack(0.08, 0.34, 0.37, 0.36, -0.5, P);
    crack(-0.13, 0.28, 0.37, 0.3, 0.6, P);
    crack(0.36, 0.3, 0.12, 0.26, 0.2, P);
    crack(-0.36, 0.3, 0.12, 0.26, -0.2, P);
    s.box(0.12, 0.12, 0.06, { color: c.accent, glow: 1, at: [0, 0.14, 0.37], rot: [0, 0, 0.78], bone: P });
    // A small craggy head with ember eyes under a heavy brow.
    s.rock(0.25, { color: rock, at: [0, 0.76, 0], scale: [1.1, 0.9, 1], bone: H });
    s.box(0.1, 0.07, 0.05, { color: c.body, glow: 1, at: [0.1, 0.77, -0.19], bone: H, mirror: true });
    s.box(0.4, 0.08, 0.12, { color: lump, at: [0, 0.85, -0.15], rot: [0.25, 0, 0], bone: H });
    crack(0.02, 0.8, 0.2, 0.2, 0.4, H);
    // Crystals growing out of the back.
    s.cone(0.1, 0.42, { color: c.body, glow: 0.85, at: [-0.2, 0.74, 0.28], rot: [0.4, 0, 0.3], bone: F }, 4);
    s.cone(
      0.08,
      0.3,
      { color: c.body, glow: 0.85, at: [0.18, 0.68, 0.3], rot: [0.45, 0, -0.35], bone: F },
      4,
    );
    s.cone(
      0.06,
      0.22,
      { color: mixHex(c.body, WHITE, 0.4), glow: 0.9, at: [0, 0.62, 0.36], rot: [0.7, 0, 0], bone: F },
      4,
    );
    arms(s, lump, rock, 0.38, 0.36, 0.1);
  },
};

export const PILOT_DEFS: Record<PilotId, PilotDef> = { pix, blip, sprocket, nova, zazz, mimi, rook, boulder };
