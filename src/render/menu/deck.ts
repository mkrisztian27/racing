/**
 * The launch deck: a chunky slab of plating floating in the nebula, with a start gantry, fuel
 * pods, a control booth, crates and railings, all merged into ONE lit mesh (the karts' cartoon
 * material, with baked contact shadows) and ONE mesh of lights and holograms (lights.ts).
 *
 * Stage space: the line-up stands along X at z = 0 and looks toward +Z, where the camera is; the
 * deck runs away from it to -Z. What ends up behind the menus' text (the middle of the deck, the
 * gantry's legs) is kept dark; the neon sits along the near edge, on the gantry's beam and in
 * the hologram above it, which the menus leave free.
 */
import { BufferAttribute, BufferGeometry } from 'three';
import { SEAT_COLORS } from '@/core/catalog';
import type { Quality } from '@/core/types';
import { GeoBuilder, type V3 } from '../karts/builder';
import type { Circuit } from './circuit';
import { MAX_RACERS, slotPosition } from './layout';
import { LIGHT } from './lights';

/** Neon is unlit and brighter than white by this much, as everywhere in the game. */
export const NEON = 1.7;

const HULL = '#11153a';
const HULL_DARK = '#141838';
const PLATE_A = '#151a47';
const PLATE_B = '#10143a';
const STEEL = '#39428c';
const STEEL_LIGHT = '#5662c0';
const CYAN = '#22e6ff';
const MAGENTA = '#ff3fd2';
const AMBER = '#ffb020';
const GOLD = '#ffd23f';
const WHITE = '#e8f4ff';

/** The deck's outline, metres. */
export const DECK = { halfWidth: 16, front: 3.6, back: -21, gantryZ: -19, beamY: 9.6 } as const;

export interface DeckParts {
  readonly solid: BufferGeometry;
  readonly lights: BufferGeometry;
  readonly triangles: { solid: number; lights: number };
}

/** A flat ribbon along the circuit, `half` metres to each side of `offset`, as a geometry for the builder. */
function ribbon(circuit: Circuit, offset: number, half: number, every: number): BufferGeometry {
  const n = Math.floor(circuit.count / every);
  const position = new Float32Array((n + 1) * 6);
  const normal = new Float32Array((n + 1) * 6);
  const index: number[] = [];
  for (let i = 0; i <= n; i++) {
    const s = ((i % n) * every) * 3;
    const dx = circuit.dir[s] as number;
    const dy = circuit.dir[s + 1] as number;
    const dz = circuit.dir[s + 2] as number;
    const ux = circuit.up[s] as number;
    const uy = circuit.up[s + 1] as number;
    const uz = circuit.up[s + 2] as number;
    // right = dir x up
    const rx = dy * uz - dz * uy;
    const ry = dz * ux - dx * uz;
    const rz = dx * uy - dy * ux;
    for (let side = 0; side < 2; side++) {
      const d = offset + (side === 0 ? -half : half);
      const o = (i * 2 + side) * 3;
      position[o] = (circuit.pos[s] as number) + rx * d;
      position[o + 1] = (circuit.pos[s + 1] as number) + ry * d;
      position[o + 2] = (circuit.pos[s + 2] as number) + rz * d;
      normal[o] = ux;
      normal[o + 1] = uy;
      normal[o + 2] = uz;
    }
    if (i < n) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(position, 3));
  geo.setAttribute('normal', new BufferAttribute(normal, 3));
  geo.setIndex(index);
  return geo;
}

export function buildDeck(quality: Quality, circuit: Circuit): DeckParts {
  const s = new GeoBuilder(quality, 'solid');
  const g = new GeoBuilder(quality, 'glow');
  const rich = quality !== 'low';
  const W = DECK.halfWidth;
  const depth = DECK.front - DECK.back;
  const midZ = (DECK.front + DECK.back) / 2;

  // ---- the slab -------------------------------------------------------------------------------
  s.rbox(W * 2, 1.5, depth, 0.4, { color: HULL, at: [0, -0.75, midZ], gloss: 0.3 }, 2);
  s.rbox(W * 2 - 5, 1.8, depth - 5, 0.7, { color: HULL_DARK, at: [0, -2.2, midZ] });
  // a bevelled nose under the near edge, with the deck's name plate of light
  s.rbox(W * 2 - 1.2, 0.5, 0.5, 0.12, { color: STEEL, at: [0, -0.5, DECK.front + 0.05], gloss: 0.5 });
  // (dim: on a phone held upright the camera looks down over this edge, and the racer card lies on top of it)
  s.box(W * 2 - 3, 0.1, 0.1, { color: CYAN, glow: 0.22, at: [0, -0.5, DECK.front + 0.33], shade: false });
  // engine pods under the corners
  for (const x of [-W + 3.5, W - 3.5]) {
    for (const z of [DECK.front - 3.5, DECK.back + 3.5]) {
      s.cyl(1.5, 1.0, 2.6, { color: STEEL, at: [x, -2.6, z], gloss: 0.45 });
      s.cyl(1.05, 1.25, 0.5, { color: HULL_DARK, at: [x, -4.1, z] });
      g.cone(1.0, 3.4, { color: CYAN, glow: 0.9, fade: 0, soft: true, at: [x, -5.9, z], rot: [Math.PI, 0, 0], gloss: LIGHT.breathe + (x > 0 ? 0.3 : 0) }, 8, false);
    }
  }

  // ---- plating --------------------------------------------------------------------------------
  const cols = 6;
  const rows = 4;
  const cellX = (W * 2 - 1.6) / cols;
  const cellZ = (depth - 1.6 - 4.2) / rows;
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const x = -W + 0.8 + cellX * (c + 0.5);
      const z = DECK.front - 4.2 - 0.8 - cellZ * (r + 0.5);
      s.rbox(cellX - 0.28, 0.1, cellZ - 0.28, 0.05, { color: (c + r) % 2 ? PLATE_A : PLATE_B, at: [x, 0.0, z], gloss: 0.55, cast: false });
    }
  }
  // the apron the racers stand on: one long plate, a little lighter
  s.rbox(W * 2 - 1.9, 0.1, 3.9, 0.05, { color: '#1a2054', at: [0, 0.0, DECK.front - 2.75], gloss: 0.6, cast: false });
  // light channels between the plates, running away from the camera
  for (let c = 1; c < cols; c++) {
    const x = -W + 0.8 + cellX * c;
    s.box(0.07, 0.04, depth - 7.6, { color: c % 2 ? CYAN : MAGENTA, glow: 0.55, at: [x, 0.03, midZ - 2.4], shade: false });
  }

  // ---- kerbs with neon along the sides and the back -------------------------------------------
  for (const side of [-1, 1]) {
    const x = side * (W - 0.45);
    s.rbox(0.7, 0.5, depth - 1.2, 0.14, { color: STEEL, at: [x, 0.25, midZ], gloss: 0.5 });
    s.box(0.14, 0.07, depth - 2.4, { color: side < 0 ? MAGENTA : CYAN, glow: 1, at: [x, 0.53, midZ], shade: false });
    // railing posts
    const posts = rich ? 8 : 5;
    for (let i = 0; i < posts; i++) {
      const z = DECK.back + 1.5 + ((depth - 3) * i) / (posts - 1);
      s.cyl(0.09, 0.11, 1.0, { color: STEEL_LIGHT, at: [x, 1.0, z] }, 6);
    }
    s.box(0.1, 0.1, depth - 3, { color: STEEL_LIGHT, at: [x, 1.5, midZ] });
  }
  s.rbox(W * 2 - 1.6, 0.5, 0.7, 0.14, { color: STEEL, at: [0, 0.25, DECK.back + 0.45], gloss: 0.5 });
  s.box(W * 2 - 3, 0.07, 0.14, { color: AMBER, glow: 0.9, at: [0, 0.53, DECK.back + 0.45], shade: false });

  // ---- the start line and the racers' marks ---------------------------------------------------
  const tiles = 26;
  for (let i = 0; i < tiles; i++) {
    const x = (i - (tiles - 1) / 2) * 0.9;
    s.box(0.45, 0.03, 0.3, { color: '#8ea4e6', glow: 0.12, at: [x - 0.225, 0.065, 2.45], shade: false });
    s.box(0.45, 0.03, 0.3, { color: '#8ea4e6', glow: 0.12, at: [x + 0.225, 0.065, 2.75], shade: false });
  }
  const slot = { x: 0, z: 0 };
  for (let i = 0; i < MAX_RACERS; i++) {
    slotPosition(i, slot);
    const color = SEAT_COLORS[i % SEAT_COLORS.length] ?? WHITE;
    // a chevron of light in front of every seat, in the seat's colour
    s.box(0.9, 0.03, 0.09, { color, glow: 0.8, at: [slot.x - 0.36, 0.065, slot.z + 1.78], rot: [0, 0.5, 0], shade: false });
    s.box(0.9, 0.03, 0.09, { color, glow: 0.8, at: [slot.x + 0.36, 0.065, slot.z + 1.78], rot: [0, -0.5, 0], shade: false });
  }
  // the hero's pad: two inlaid rings round the middle seat
  s.torus(1.62, 0.045, { color: GOLD, glow: 0.85, at: [0, 0.07, 0], rot: [Math.PI / 2, 0, 0], shade: false }, Math.PI * 2, rich ? 40 : 24, 3);
  s.cyl(1.5, 1.5, 0.04, { color: '#222a6a', at: [0, 0.055, 0], gloss: 0.7, cast: false }, rich ? 28 : 18);

  // ---- the start gantry -----------------------------------------------------------------------
  const gz = DECK.gantryZ;
  const by = DECK.beamY;
  // the legs stand on outriggers beside the deck: on the home screen they are at the very edges of the picture
  const legX = W + 1.2;
  for (const side of [-1, 1]) {
    const x = side * legX;
    s.rbox(4.6, 1.3, 3.6, 0.3, { color: HULL, at: [x - side * 0.6, -0.65, gz], gloss: 0.3 });
    s.rbox(2.4, 0.7, 2.4, 0.2, { color: STEEL, at: [x, 0.35, gz], gloss: 0.4 });
    s.rbox(1.25, by, 1.25, 0.22, { color: '#2b3276', at: [x, by / 2, gz], gloss: 0.4 }, 2);
    s.rbox(1.6, 0.5, 1.6, 0.14, { color: STEEL_LIGHT, at: [x, by * 0.46, gz], gloss: 0.5 });
    // a brace from the leg up to the beam
    s.tube(
      [
        [x - side * 0.5, by - 4.4, gz],
        [x - side * 1.6, by - 1.9, gz],
        [x - side * 4.2, by - 0.25, gz],
      ],
      [0.3, 0.26, 0.22],
      { color: STEEL },
    );
    // a beacon on top
    s.cyl(0.16, 0.22, 0.9, { color: STEEL_LIGHT, at: [x, by + 1.25, gz] }, 6);
    g.ball(0.26, { color: '#ff5a4d', glow: NEON, at: [x, by + 1.85, gz], gloss: LIGHT.beacon + (side < 0 ? 0 : 0.5) }, 2);
    g.halo(0.8, { color: '#ff5a4d', glow: 0.6, at: [x, by + 1.85, gz], gloss: LIGHT.beacon + (side < 0 ? 0 : 0.5) });
  }
  s.rbox(legX * 2 + 2.6, 1.05, 1.5, 0.26, { color: '#2f3884', at: [0, by + 0.3, gz], gloss: 0.5 }, 2);
  s.rbox(legX * 2 - 3, 0.3, 1.0, 0.1, { color: STEEL_LIGHT, at: [0, by - 0.4, gz], gloss: 0.5 });
  s.box(legX * 2 + 1.6, 0.1, 0.1, { color: CYAN, glow: 1, at: [0, by + 0.86, gz + 0.72], shade: false });
  s.box(legX * 2 + 1.6, 0.1, 0.1, { color: MAGENTA, glow: 1, at: [0, by - 0.24, gz + 0.72], shade: false });
  // the start lights: five pairs of red that come on one by one, then green
  const lampZ = gz + 0.62;
  s.rbox(7.4, 1.9, 0.5, 0.16, { color: '#10132e', at: [0, by - 1.55, gz + 0.3], gloss: 0.6 });
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 1.36;
    const code = LIGHT.red + (i + 1) * 0.1;
    for (const y of [by - 1.15, by - 1.95]) {
      g.ball(0.27, { color: y > by - 1.5 ? '#ff2a3c' : '#38ff7a', glow: NEON, at: [x, y, lampZ], scale: [1, 1, 0.5], gloss: y > by - 1.5 ? code : LIGHT.green }, 2);
      g.halo(0.62, { color: y > by - 1.5 ? '#ff2a3c' : '#38ff7a', glow: 0.5, at: [x, y, lampZ + 0.1], gloss: y > by - 1.5 ? code : LIGHT.green });
    }
  }
  // the hologram over the beam: a chequered flag between two projector horns
  for (const side of [-1, 1]) {
    s.cone(0.34, 0.9, { color: STEEL_LIGHT, at: [side * 7.2, by + 1.2, gz], gloss: 0.5 }, 8);
  }
  g.box(13.4, 2.2, 0.02, { color: CYAN, glow: 0.62, at: [0, by + 2.1, gz], gloss: LIGHT.flag + 0.2 });
  g.box(13.9, 0.09, 0.03, { color: WHITE, glow: 1.2, at: [0, by + 3.26, gz], gloss: LIGHT.holo + 0.4 });
  g.box(13.9, 0.09, 0.03, { color: WHITE, glow: 1.2, at: [0, by + 0.94, gz], gloss: LIGHT.holo + 0.4 });
  for (const side of [-1, 1]) {
    g.cone(0.5, 2.4, { color: CYAN, glow: 0.22, fade: 0.1, at: [side * 7.1, by + 2.1, gz], scale: [0.5, 1, 0.12], rot: [0, 0, side * 0.09], gloss: LIGHT.holo }, 6, false);
  }

  // ---- fuel pods on the left ------------------------------------------------------------------
  const fuel = (x: number, z: number, h: number, phase: number): void => {
    s.cyl(1.25, 1.35, 0.4, { color: STEEL, at: [x, 0.2, z], gloss: 0.4 });
    s.capsule(1.0, h, { color: '#a83a2c', at: [x, 0.4 + 1.0 + h / 2, z], gloss: 0.85 }, rich ? 10 : 8);
    s.cyl(1.06, 1.06, 0.32, { color: '#f0e9d8', at: [x, 0.4 + 1.0 + h * 0.78, z], gloss: 0.7 });
    s.cyl(1.05, 1.05, 0.22, { color: AMBER, glow: 0.7, at: [x, 0.4 + 1.0 + h * 0.3, z], shade: false });
    s.cyl(0.3, 0.36, 0.5, { color: STEEL_LIGHT, at: [x, 0.4 + 2.0 + h + 0.15, z] }, 6);
    g.halo(1.5, { color: AMBER, glow: 0.22, at: [x, 0.4 + 1.0 + h * 0.3, z + 0.6], gloss: LIGHT.breathe + phase });
  };
  fuel(-W + 3.2, -4.6, 2.6, 0);
  fuel(-W + 3.0, -7.6, 3.4, 0.3);
  fuel(-W + 5.6, -6.3, 2.0, 0.6);
  // a hose from the pods to a pump by the apron
  s.tube(
    [
      [-W + 4.4, 0.5, -4.2],
      [-W + 5.4, 0.18, -2.6],
      [-W + 4.6, 0.16, -1.1],
      [-W + 5.1, 0.9, -0.1],
    ],
    0.13,
    { color: '#10132e', gloss: 0.1 },
  );
  s.rbox(0.9, 1.5, 0.7, 0.16, { color: '#d8a21c', at: [-W + 5.2, 0.75, 0.15], gloss: 0.7 });
  s.box(0.5, 0.3, 0.04, { color: CYAN, glow: 0.8, at: [-W + 5.2, 1.12, 0.52], shade: false });

  // ---- the control booth on the right ---------------------------------------------------------
  const bx = W - 3.8;
  const bz = -6.4;
  s.rbox(4.2, 0.5, 4.4, 0.16, { color: STEEL, at: [bx, 0.25, bz], gloss: 0.4 });
  s.rbox(1.1, 2.6, 1.1, 0.2, { color: '#2b3276', at: [bx, 1.8, bz], gloss: 0.4 });
  s.rbox(4.0, 1.9, 3.6, 0.5, { color: '#e9ecff', at: [bx, 4.0, bz], gloss: 0.8 }, 2);
  s.rbox(4.2, 0.35, 3.8, 0.12, { color: MAGENTA, at: [bx, 3.1, bz], gloss: 0.7 });
  // the window band toward the line-up and the camera
  s.rbox(3.3, 0.85, 0.12, 0.05, { color: '#ffe9a8', glow: 0.7, at: [bx, 4.15, bz + 1.78], shade: false });
  s.rbox(0.12, 0.85, 2.7, 0.05, { color: '#ffe9a8', glow: 0.7, at: [bx - 1.98, 4.15, bz], shade: false });
  s.rbox(4.3, 0.3, 3.9, 0.12, { color: '#2f3884', at: [bx, 5.05, bz], gloss: 0.5 });
  // a dish and an aerial on the roof
  s.cyl(0.08, 0.1, 2.6, { color: STEEL_LIGHT, at: [bx + 1.2, 6.5, bz - 0.8] }, 5);
  g.ball(0.16, { color: CYAN, glow: NEON, at: [bx + 1.2, 7.9, bz - 0.8], gloss: LIGHT.beacon + 0.25 }, 2);
  g.halo(0.55, { color: CYAN, glow: 0.6, at: [bx + 1.2, 7.9, bz - 0.8], gloss: LIGHT.beacon + 0.25 });
  s.dome(0.95, { color: '#e9ecff', at: [bx - 0.8, 6.0, bz + 0.2], rot: [2.3, 0.5, 0], gloss: 0.7 }, 0.2);
  s.cyl(0.1, 0.14, 0.8, { color: STEEL_LIGHT, at: [bx - 0.8, 5.55, bz + 0.2] }, 5);

  // ---- things standing about ------------------------------------------------------------------
  const crate = (at: V3, size: number, color: string, turn: number): void => {
    s.rbox(size, size, size, size * 0.12, { color, at: [at[0], at[1] + size / 2, at[2]], rot: [0, turn, 0], gloss: 0.5 });
    s.box(size * 1.02, size * 0.14, size * 1.02, { color: '#10132e', at: [at[0], at[1] + size * 0.5, at[2]], rot: [0, turn, 0] });
  };
  crate([W - 3.0, 0.05, 0.6], 1.1, '#3f8cff', 0.3);
  crate([W - 4.3, 0.05, 1.3], 0.9, '#d8a21c', -0.2);
  crate([W - 3.2, 1.15, 0.7], 0.8, '#ff4d6d', 0.7);
  crate([-W + 7.6, 0.05, -9.4], 1.2, '#7dff6b', 0.2);
  if (rich) {
    crate([-W + 2.6, 0.05, -1.4], 1.0, '#a86bff', 0.5);
    crate([W - 6.6, 0.05, -10.6], 1.3, '#3f8cff', -0.4);
    // a tyre-less tool trolley and two marker cones
    for (const [x, z] of [
      [-8.6, 1.2],
      [9.2, 1.9],
      [-10.4, -2.6],
    ] as const) {
      s.cone(0.3, 0.75, { color: '#ff7a1a', at: [x, 0.43, z], gloss: 0.6 }, 8);
      s.cyl(0.4, 0.42, 0.07, { color: '#ff7a1a', at: [x, 0.085, z] }, 8);
      s.cyl(0.2, 0.235, 0.12, { color: WHITE, glow: 0.4, at: [x, 0.47, z], shade: false }, 8, false);
    }
  }

  // ---- the pit lane on the left, behind the row: on the home screen this is the strip under the buttons ----
  // arrows of light on the plating, pointing to the hero's pad
  for (let i = 0; i < 4; i++) {
    const x = -10.2 + i * 1.9;
    for (const dir of [-1, 1]) {
      g.box(0.85, 0.02, 0.11, { color: CYAN, glow: 1.25, at: [x, 0.08, -3.1 + dir * 0.27], rot: [0, dir * 0.7, 0], gloss: LIGHT.run + 0.75 - i * 0.12 });
    }
  }
  // a cargo sled with two crates and a lit edge
  s.rbox(2.6, 0.26, 1.5, 0.1, { color: STEEL, at: [-8.4, 0.3, -5.0], rot: [0, 0.25, 0], gloss: 0.5 });
  s.box(2.5, 0.06, 0.06, { color: MAGENTA, glow: 0.9, at: [-8.2, 0.3, -4.26], rot: [0, 0.25, 0], shade: false });
  crate([-8.9, 0.43, -5.1], 0.8, '#3f8cff', 0.25);
  crate([-7.8, 0.43, -4.8], 0.62, '#d8a21c', 0.6);
  // a tool stand with a small screen
  s.rbox(0.7, 0.9, 0.5, 0.12, { color: '#e9ecff', at: [-4.6, 0.5, -4.3], rot: [0, -0.3, 0], gloss: 0.7 });
  s.box(0.5, 0.3, 0.04, { color: '#7dff6b', glow: 0.8, at: [-4.52, 0.68, -4.04], rot: [0, -0.3, 0], shade: false });
  for (const [x, z] of [
    [-6.2, -3.9],
    [-11.3, -3.6],
  ] as const) {
    s.cone(0.26, 0.64, { color: '#ff7a1a', at: [x, 0.38, z], gloss: 0.6 }, 8);
    s.cyl(0.36, 0.38, 0.07, { color: '#ff7a1a', at: [x, 0.085, z] }, 8);
  }

  // ---- lights that move -----------------------------------------------------------------------
  // running lights down both sides of the apron and away along the deck
  const run = rich ? 14 : 10;
  for (let i = 0; i < run; i++) {
    const z = DECK.front - 1.0 - ((depth - 8) * i) / (run - 1);
    for (const side of [-1, 1]) {
      g.box(0.5, 0.05, 0.2, { color: GOLD, glow: NEON, at: [side * (W - 1.7), 0.09, z], gloss: LIGHT.run + (i / run) * 0.98 });
      if (quality !== 'high') g.halo(0.5, { color: GOLD, glow: 0.35, at: [side * (W - 1.7), 0.14, z], gloss: LIGHT.run + (i / run) * 0.98 });
    }
  }
  // a band of light that sweeps across the plating now and then
  g.box(W * 2 - 2.4, 0.01, depth - 6, { color: '#6fb4ff', glow: 0.16, at: [0, 0.075, midZ - 2], gloss: LIGHT.sweep });

  // ---- the circuit: two rails of light and a faint road between them --------------------------
  const every = quality === 'low' ? 2 : 1;
  g.add(ribbon(circuit, -2.1, 0.1, every), { color: CYAN, glow: 1.05 });
  g.add(ribbon(circuit, 2.1, 0.1, every), { color: MAGENTA, glow: 1.05 });
  g.add(ribbon(circuit, 0, 2.0, every), { color: '#3a4cff', glow: 0.1, gloss: LIGHT.breathe });

  return { solid: s.build(false), lights: g.build(false), triangles: { solid: s.triangles, lights: g.triangles } };
}
