/**
 * Static geometry for things placed ON the track: start line, grid boxes, gantry, pillars, the
 * frames of gates, geyser vents and boost pads. Pure data, placed with track.frameAt().
 */
import { makeFrame, type Frame, type TrackRuntime } from '@/core/track';
import { linear, type ThemePalette } from '../core/palette';
import { MeshBuilder, type V3 } from './meshBuilder';
import { NEON_GAIN, facing, neg3 } from './ribbonGeometry';

/** Height of painted marks above the road; their material also uses polygon offset. */
const PAINT = 0.03;
export const PILLAR_HEIGHT = 4.5;
export const GATE_HEIGHT = 2.4;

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
  const white = linear(pal.line, 1.15);
  const hw = f.halfWidth;
  const cols = Math.max(2, Math.round(hw * 2));
  const size = (hw * 2) / cols;
  for (let c = 0; c < cols; c++) {
    for (let row = 0; row < 2; row++) {
      if ((c + row) % 2 === 0) paint(out.decal, f, -hw + c * size, -hw + (c + 1) * size, row * size - size, row * size, white);
    }
  }
  // gantry: two posts and a beam with a neon face on both sides
  const body = linear(pal.body, 1.6);
  const eL = hw + f.shoulderL + 1.2;
  const eR = hw + f.shoulderR + 1.2;
  addBox(out.body, f, -eL - 0.7, -eL, -0.5, 8.4, -0.35, 0.35, body);
  addBox(out.body, f, eR, eR + 0.7, -0.5, 8.4, -0.35, 0.35, body);
  addBox(out.body, f, -eL - 0.7, eR + 0.7, 7.2, 8.4, -0.5, 0.5, body);
  const glowL = linear(pal.glowL, NEON_GAIN);
  const glowR = linear(pal.glowR, NEON_GAIN);
  addBox(out.neon, f, -eL, 0, 7.0, 7.2, -0.6, 0.6, glowL);
  addBox(out.neon, f, 0, eR, 7.0, 7.2, -0.6, 0.6, glowR);
  addBox(out.neon, f, -eL - 0.85, -eL - 0.7, 0, 7.2, -0.12, 0.12, glowL);
  addBox(out.neon, f, eR + 0.7, eR + 0.85, 0, 7.2, -0.12, 0.12, glowR);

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

function addFeatures(track: TrackRuntime, pal: ThemePalette, out: FeatureBuilders): void {
  const f = makeFrame();
  const stone = linear(pal.wall, 1.25);
  const glow = linear(pal.hazard, NEON_GAIN);
  const frame = linear(pal.body, 1.8);
  for (const ft of track.features) {
    track.frameAt(ft.ribbon, ft.s, f);
    switch (ft.type) {
      case 'pillar':
        addCylinder(out.body, f, ft.d, ft.radius, -0.2, PILLAR_HEIGHT, stone);
        addCylinder(out.neon, f, ft.d, ft.radius + 0.06, 0.9, 1.3, glow, 10, false);
        addCylinder(out.neon, f, ft.d, ft.radius + 0.06, PILLAR_HEIGHT - 0.35, PILLAR_HEIGHT + 0.02, glow, 10, true);
        break;
      case 'gate': {
        const hw = f.halfWidth;
        addBox(out.body, f, -hw - 0.5, -hw, 0, GATE_HEIGHT + 1.2, -0.6, 0.6, frame);
        addBox(out.body, f, hw, hw + 0.5, 0, GATE_HEIGHT + 1.2, -0.6, 0.6, frame);
        addBox(out.body, f, -0.2, 0.2, 0, GATE_HEIGHT + 1.2, -0.6, 0.6, frame);
        addBox(out.body, f, -hw - 0.5, hw + 0.5, GATE_HEIGHT + 1.2, GATE_HEIGHT + 1.8, -0.6, 0.6, frame);
        break;
      }
      case 'geyser': {
        // vent: a glowing ring painted on the road
        const sides = 16;
        for (let k = 0; k < sides; k++) {
          const a0 = (k / sides) * Math.PI * 2;
          const a1 = ((k + 1) / sides) * Math.PI * 2;
          const inner = ft.radius * 0.8;
          const P = (a: number, rad: number) => inFrame(f, ft.d + Math.cos(a) * rad, PAINT, Math.sin(a) * rad);
          facing(out.decal, P(a0, inner), P(a1, inner), P(a1, ft.radius), P(a0, ft.radius), v(f.n), glow);
        }
        break;
      }
      case 'boostPad':
      case 'sweeper':
        break;
    }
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
  addPads(track, out.pads);
}
