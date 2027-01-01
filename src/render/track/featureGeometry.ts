/**
 * Static geometry for things placed ON the track: start line, grid boxes, gantry, pillars, the
 * frames of gates, geyser vents and boost pads. Pure data, placed with track.frameAt().
 */
import { EDGE_JUNCTION, makeFrame, type Frame, type RibbonLink, type TrackRuntime } from '@/core/track';
import { linear, neon, type ThemePalette } from '../core/palette';
import { MeshBuilder, type V3 } from './meshBuilder';
import { pillarLook } from './looks';
import { NEON_GAIN, WALL_HEIGHT, facing, neg3 } from './ribbonGeometry';

/** Height of painted marks above the road; their material also uses polygon offset. */
const PAINT = 0.03;
export const PILLAR_HEIGHT = 4.5;
/** Height of a gate's door. */
export const GATE_HEIGHT = 2.4;
/** How far an open door lifts: its lower edge then hangs above the chase camera (2.6 m). */
export const GATE_DOOR_LIFT = 3.5;
export const GATE_TOP = GATE_DOOR_LIFT + GATE_HEIGHT + 0.1;

export interface FeatureBuilders {
  body: MeshBuilder;
  neon: MeshBuilder;
  decal: MeshBuilder;
  pads: MeshBuilder;
}

function v(x: { x: number; y: number; z: number }): [number, number, number] {
  return [x.x, x.y, x.z];
}

/** p + r·d + n·h + t·along in a frame. */
export function inFrame(f: Frame, d: number, h: number, along = 0): [number, number, number] {
  return [
    f.p.x + f.r.x * d + f.n.x * h + f.t.x * along,
    f.p.y + f.r.y * d + f.n.y * h + f.t.y * along,
    f.p.z + f.r.z * d + f.n.z * h + f.t.z * along,
  ];
}

/** An axis-aligned box in frame coordinates: d across, h up, a along the track. */
export function addBox(b: MeshBuilder, f: Frame, d0: number, d1: number, h0: number, h1: number, a0: number, a1: number, color: V3): void {
  const r = v(f.r);
  const n = v(f.n);
  const t = v(f.t);
  const P = (d: number, h: number, a: number) => inFrame(f, d, h, a);
  facing(b, P(d0, h0, a0), P(d0, h0, a1), P(d0, h1, a1), P(d0, h1, a0), neg3(r), color);
  facing(b, P(d1, h0, a0), P(d1, h0, a1), P(d1, h1, a1), P(d1, h1, a0), r, color);
  facing(b, P(d0, h0, a0), P(d1, h0, a0), P(d1, h0, a1), P(d0, h0, a1), neg3(n), color);
  facing(b, P(d0, h1, a0), P(d1, h1, a0), P(d1, h1, a1), P(d0, h1, a1), n, color);
  facing(b, P(d0, h0, a0), P(d1, h0, a0), P(d1, h1, a0), P(d0, h1, a0), neg3(t), color);
  facing(b, P(d0, h0, a1), P(d1, h0, a1), P(d1, h1, a1), P(d0, h1, a1), t, color);
}

/** A flat painted rectangle on the road. */
function paint(b: MeshBuilder, f: Frame, d0: number, d1: number, a0: number, a1: number, color: V3): void {
  facing(b, inFrame(f, d0, PAINT, a0), inFrame(f, d1, PAINT, a0), inFrame(f, d1, PAINT, a1), inFrame(f, d0, PAINT, a1), v(f.n), color);
}

function addStart(track: TrackRuntime, pal: ThemePalette, out: FeatureBuilders): void {
  const f = track.frameAt(0, track.startS, makeFrame());
  // (paint, not light: the chequers stay under the bloom threshold)
  const white = linear(pal.line, 0.9);
  const hw = f.halfWidth;
  const cols = Math.max(2, Math.round(hw * 2));
  const size = (hw * 2) / cols;
  for (let c = 0; c < cols; c++) {
    for (let row = 0; row < 2; row++) {
      if ((c + row) % 2 === 0) paint(out.decal, f, -hw + c * size, -hw + (c + 1) * size, row * size - size, row * size, white);
    }
  }
  // No gantry: every world's scenery spans the start with its own (the signal gantry, the hangar
  // mouth, the arch), and a second frame inside it only clutters the grid. What is left is a low
  // marker post at each end of the line, in that side's colour, so the line reads from the side.
  const body = linear(pal.body, 1.6);
  const eL = hw + f.shoulderL + 0.75;
  const eR = hw + f.shoulderR + 0.75;
  addBox(out.body, f, -eL - 0.3, -eL, -0.5, 1.5, -0.15, 0.15, body);
  addBox(out.body, f, eR, eR + 0.3, -0.5, 1.5, -0.15, 0.15, body);
  addBox(out.neon, f, -eL - 0.34, -eL + 0.04, 1.5, 1.72, -0.19, 0.19, neon(pal.glowL));
  addBox(out.neon, f, eR - 0.04, eR + 0.34, 1.5, 1.72, -0.19, 0.19, neon(pal.glowR));

  // grid boxes: an open bracket in front of each starting place
  const g = makeFrame();
  for (const slot of track.grid) {
    track.frameAt(0, slot.s, g);
    paint(out.decal, g, slot.d - 1.15, slot.d + 1.15, 1.5, 1.68, white);
    paint(out.decal, g, slot.d - 1.15, slot.d - 0.97, 0.3, 1.5, white);
    paint(out.decal, g, slot.d + 0.97, slot.d + 1.15, 0.3, 1.5, white);
  }
}

/** A cylinder standing on the road along the frame's up axis. */
function addCylinder(b: MeshBuilder, f: Frame, d: number, radius: number, h0: number, h1: number, color: V3, sides = 10, cap = true): void {
  const ring = (k: number, h: number): [number, number, number] => {
    const a = (k / sides) * Math.PI * 2;
    return inFrame(f, d + Math.cos(a) * radius, h, Math.sin(a) * radius);
  };
  for (let k = 0; k < sides; k++) {
    const a = ((k + 0.5) / sides) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const n: V3 = [f.r.x * c + f.t.x * s, f.r.y * c + f.t.y * s, f.r.z * c + f.t.z * s];
    facing(b, ring(k, h0), ring(k + 1, h0), ring(k + 1, h1), ring(k, h1), n, color);
    if (cap) {
      const centre = inFrame(f, d, h1);
      facing(b, centre, ring(k, h1), ring(k + 1, h1), centre, v(f.n), color);
    }
  }
}

/**
 * A shape turned about the frame's up axis at lateral offset d: `profile` lists (radius, height)
 * from the bottom up. Normals follow the slope, so a flare catches the light from above.
 */
function addLathe(b: MeshBuilder, f: Frame, d: number, profile: readonly (readonly [number, number])[], color: V3, sides = 10): void {
  const ring = (k: number, radius: number, h: number): [number, number, number] => {
    const a = (k / sides) * Math.PI * 2;
    return inFrame(f, d + Math.cos(a) * radius, h, Math.sin(a) * radius);
  };
  for (let j = 0; j < profile.length - 1; j++) {
    const [r0, h0] = profile[j]!;
    const [r1, h1] = profile[j + 1]!;
    const slope = Math.atan2(r0 - r1, h1 - h0);
    for (let k = 0; k < sides; k++) {
      const a = ((k + 0.5) / sides) * Math.PI * 2;
      const c = Math.cos(a) * Math.cos(slope);
      const s = Math.sin(a) * Math.cos(slope);
      const u = Math.sin(slope);
      const n: V3 = [f.r.x * c + f.t.x * s + f.n.x * u, f.r.y * c + f.t.y * s + f.n.y * u, f.r.z * c + f.t.z * s + f.n.z * u];
      facing(b, ring(k, r0, h0), ring(k + 1, r0, h0), ring(k + 1, r1, h1), ring(k, r1, h1), n, color);
    }
  }
}

/** A thick glowing mushroom stem: what you must steer round is the foot, drawn at the collision radius. */
function addStem(out: FeatureBuilders, f: Frame, d: number, radius: number, pal: ThemePalette): void {
  const flesh = linear(pal.line, 0.55);
  const cap = linear(pal.wall, 1.2);
  const band = linear(pal.hazard, NEON_GAIN);
  const gills = neon(pal.glowL);
  const r = radius;
  addLathe(out.body, f, d, [[r * 1.02, -0.2], [r, 0.5], [r * 0.82, 1.5], [r * 0.74, 4.2], [r * 0.86, 5.6]], flesh);
  // the ring at bumper height is the warning; the gills light the stem from above
  addLathe(out.neon, f, d, [[r * 0.97, 0.85], [r * 0.92, 1.25]], band);
  addLathe(out.neon, f, d, [[r * 0.86, 5.6], [r * 2.5, 6.3]], gills);
  addLathe(out.body, f, d, [[r * 2.6, 6.25], [r * 2.35, 6.9], [r * 1.5, 7.5], [r * 0.5, 7.8], [0, 7.85]], cap);
}

function addFeatures(track: TrackRuntime, pal: ThemePalette, out: FeatureBuilders): void {
  const f = makeFrame();
  const stone = linear(pal.wall, 1.25);
  const glow = linear(pal.hazard, NEON_GAIN);
  const frame = linear(pal.body, 1.8);
  for (const ft of track.features) {
    track.frameAt(ft.ribbon, ft.s, f);
    switch (ft.type) {
      case 'pillar':
        if (pillarLook(ft.look) === 'stem') {
          addStem(out, f, ft.d, ft.radius, pal);
          break;
        }
        addCylinder(out.body, f, ft.d, ft.radius, -0.2, PILLAR_HEIGHT, stone);
        addCylinder(out.neon, f, ft.d, ft.radius + 0.06, 0.9, 1.3, glow, 10, false);
        addCylinder(out.neon, f, ft.d, ft.radius + 0.06, PILLAR_HEIGHT - 0.35, PILLAR_HEIGHT + 0.02, glow, 10, true);
        break;
      case 'gate': {
        // A door frame: two posts and a lintel the open door lifts up to. Nothing stands in the
        // middle of the road: both halves are driven through, one at a time.
        const hw = f.halfWidth;
        addBox(out.body, f, -hw - 0.5, -hw, 0, GATE_TOP + 0.4, -0.6, 0.6, frame);
        addBox(out.body, f, hw, hw + 0.5, 0, GATE_TOP + 0.4, -0.6, 0.6, frame);
        addBox(out.body, f, -hw - 0.5, hw + 0.5, GATE_TOP, GATE_TOP + 0.4, -0.6, 0.6, frame);
        addBox(out.body, f, -0.15, 0.15, GATE_DOOR_LIFT, GATE_TOP, -0.5, 0.5, frame);
        // the sill the doors close onto, striped across the road
        const blocks = Math.max(4, Math.round(hw));
        for (let k = 0; k < blocks; k++) {
          const d0 = -hw + (k / blocks) * hw * 2;
          paint(out.decal, f, d0, d0 + hw / blocks, -0.5, 0.5, glow);
        }
        break;
      }
      case 'geyser': {
        // vent: a low stone rim round a glowing ring painted on the road
        const sides = 16;
        for (let k = 0; k < sides; k++) {
          const a0 = (k / sides) * Math.PI * 2;
          const a1 = ((k + 1) / sides) * Math.PI * 2;
          const inner = ft.radius * 0.72;
          const P = (a: number, rad: number) => inFrame(f, ft.d + Math.cos(a) * rad, PAINT, Math.sin(a) * rad);
          facing(out.decal, P(a0, inner), P(a1, inner), P(a1, ft.radius * 0.9), P(a0, ft.radius * 0.9), v(f.n), glow);
        }
        addLathe(out.body, f, ft.d, [[ft.radius * 1.04, 0], [ft.radius * 0.92, 0.12], [ft.radius * 0.88, 0.02]], stone, 16);
        addLathe(out.body, f, ft.d, [[ft.radius * 0.3, 0], [ft.radius * 0.22, 0.14], [ft.radius * 0.14, 0.02]], stone, 8);
        break;
      }
      case 'boostPad':
      case 'sweeper':
        break;
    }
  }
}

/** A chevron ">" painted or mounted in the plane given by `P`, pointing toward +x of that plane. */
function chevron(b: MeshBuilder, P: (x: number, y: number) => [number, number, number], n: V3, cx: number, cy: number, size: number, color: V3): void {
  const w = size * 0.32;
  facing(b, P(cx - size * 0.5, cy + size), P(cx - size * 0.5 + w, cy + size), P(cx + size * 0.5, cy), P(cx + size * 0.5 - w, cy), n, color);
  facing(b, P(cx - size * 0.5, cy - size), P(cx - size * 0.5 + w, cy - size), P(cx + size * 0.5, cy), P(cx + size * 0.5 - w, cy), n, color);
}

/** The stretch of the main road (metres, from <= to) where its wall is open for a link, or null. */
function opening(track: TrackRuntime, link: RibbonLink): [number, number] | null {
  const rb = track.main;
  const edge = link.side === 'L' ? rb.edgeL : rb.edgeR;
  let first = Infinity;
  let last = -Infinity;
  for (let i = Math.floor(link.from / rb.step) - 2; i <= Math.ceil(link.to / rb.step) + 2; i++) {
    if (edge[((i % rb.n) + rb.n) % rb.n] !== EDGE_JUNCTION) continue;
    first = Math.min(first, i);
    last = Math.max(last, i);
  }
  return last < first ? null : [(first - 0.5) * rb.step, (last + 0.5) * rb.step];
}

/**
 * Signposts every shortcut: arrows on the road sweeping toward the opening in the wall, and a
 * chevron board on a tall post at the point where the two roads part. Without them the mouth of
 * a shortcut is just a wall that happens to be missing.
 */
function addJunctionSigns(track: TrackRuntime, pal: ThemePalette, out: FeatureBuilders): void {
  const f = makeFrame();
  const sign = linear(pal.boost, NEON_GAIN);
  const board = linear(pal.body, 0.7);
  const post = linear(pal.body, 1.8);
  for (const link of track.main.links) {
    const branch = track.ribbons[link.other];
    // only where the shortcut LEAVES: its far end needs no invitation
    if (!branch || link.otherS > branch.length / 2) continue;
    const mouth = opening(track, link);
    if (!mouth) continue;
    const side = link.side === 'L' ? -1 : 1;
    const [from, to] = mouth;
    // arrows on the road: they start before the opening and drift toward it
    for (let k = 0; k < 4; k++) {
      const s = from - 22 + k * ((to - from) * 0.5 + 22) / 3;
      track.frameAt(0, s, f);
      const d = side * f.halfWidth * (0.3 + 0.14 * k);
      const turn = side * 0.6;
      const c = Math.cos(turn);
      const sn = Math.sin(turn);
      // local x = the way the arrow points: along the road, turned toward the opening
      const P = (x: number, y: number): [number, number, number] => inFrame(f, d + x * sn + y * c * -side, PAINT, x * c - y * sn * -side);
      chevron(out.decal, P, v(f.n), 0, 0, 1.5, sign);
      chevron(out.decal, P, v(f.n), 1.3, 0, 1.5, sign);
    }
    // the board at the parting of the ways, above the camera's height so nobody drives through it
    track.frameAt(0, to + 1, f);
    const c = side * (f.halfWidth + 0.25);
    addBox(out.body, f, c - 0.18, c + 0.18, WALL_HEIGHT - 0.2, 3.7, -0.18, 0.18, post);
    addBox(out.body, f, c - 2.1, c + 2.1, 3.7, 5.5, -0.12, 0.12, board);
    const face = (x: number, y: number): [number, number, number] => inFrame(f, c + x * side, 4.6 + y, -0.16);
    for (const x of [-1.1, 0.1, 1.3]) chevron(out.neon, face, neg3(v(f.t)), x, 0, 0.62, sign);
    addBox(out.neon, f, c - 2.18, c + 2.18, 3.62, 3.7, -0.14, 0.14, sign);
  }
}

/** Boost pads follow the road surface; uv = (across -1..1, metres from the pad's start, length). */
function addPads(track: TrackRuntime, out: MeshBuilder): void {
  const f = makeFrame();
  for (const ft of track.features) {
    if (ft.type !== 'boostPad') continue;
    const steps = Math.max(1, Math.ceil(ft.length / 1.5));
    const first = out.vertexCount;
    for (let k = 0; k <= steps; k++) {
      const a = (k / steps) * ft.length;
      track.frameAt(ft.ribbon, ft.s - ft.length / 2 + a, f);
      const n = v(f.n);
      out.vertex(inFrame(f, ft.d - ft.width / 2, PAINT * 2), n, [1, 1, 1], [-1, a, ft.length, 0]);
      out.vertex(inFrame(f, ft.d + ft.width / 2, PAINT * 2), n, [1, 1, 1], [1, a, ft.length, 0]);
    }
    for (let k = 0; k < steps; k++) {
      const a = first + k * 2;
      out.triangle(a, a + 1, a + 3);
      out.triangle(a, a + 3, a + 2);
    }
  }
}

export function addTrackFeatures(track: TrackRuntime, pal: ThemePalette, out: FeatureBuilders): void {
  addStart(track, pal, out);
  addFeatures(track, pal, out);
  addJunctionSigns(track, pal, out);
  addPads(track, out.pads);
}
