/** Builds all static track geometry as plain arrays, one merged mesh per material. */
import type { TrackRuntime } from '@/core/track';
import type { ThemePalette } from '../core/palette';
import { addTrackFeatures } from './featureGeometry';
import { MeshBuilder, type MeshData } from './meshBuilder';
import { addRibbon, type RibbonMarks } from './ribbonGeometry';

export interface TrackGeometry {
  /** Main ribbon road surface. */
  road: MeshData;
  /** Branch road surfaces, drawn with a depth offset so they never fight the main road where they overlap. */
  roadBranch: MeshData;
  /** Lit, opaque: walls, under-body, tunnel shell, pillars, gantry. */
  body: MeshData;
  /** Unlit, bright: wall-top strips, kerbs, tunnel lights, hoops. */
  neon: MeshData;
  /** Transparent tube panels. */
  glass: MeshData;
  /** Paint on the road: start line, grid boxes, vents. */
  decal: MeshData;
  boostPads: MeshData;
}

/**
 * Where the walls are lowered: cross-traffic comes from beyond one wall and leaves beyond the
 * other, so the barrier drops to a striped kerb along the stretch each crossing lane covers.
 */
export function wallMarks(track: TrackRuntime): RibbonMarks[] {
  const marks = track.ribbons.map((rb) => ({ lowL: new Uint8Array(rb.n), lowR: new Uint8Array(rb.n) }));
  for (const f of track.features) {
    if (f.type !== 'sweeper' || f.motion !== 'cross') continue;
    const rb = track.ribbons[f.ribbon];
    const mark = marks[f.ribbon];
    if (!rb || !mark) continue;
    const reach = f.radius + 1.2;
    for (let i = Math.floor((f.s - reach) / rb.step); i <= Math.ceil((f.s + reach) / rb.step); i++) {
      if (!rb.closed && (i < 0 || i >= rb.n)) continue;
      const j = ((i % rb.n) + rb.n) % rb.n;
      const edge = rb.halfWidth[j]!;
      if (Math.min(f.from, f.to) < -edge) mark.lowL[j] = 1;
      if (Math.max(f.from, f.to) > edge) mark.lowR[j] = 1;
    }
  }
  return marks;
}

export function buildTrackGeometry(track: TrackRuntime, pal: ThemePalette): TrackGeometry {
  const road = new MeshBuilder();
  const roadBranch = new MeshBuilder();
  const body = new MeshBuilder();
  const neon = new MeshBuilder();
  const glass = new MeshBuilder();
  const decal = new MeshBuilder();
  const pads = new MeshBuilder();
  const marks = wallMarks(track);
  for (const rb of track.ribbons) {
    addRibbon(rb, pal, { road: rb.index === 0 ? road : roadBranch, body, neon, glass }, marks[rb.index] ?? null);
  }
  addTrackFeatures(track, pal, { body, neon, decal, pads });
  return {
    road: road.build(),
    roadBranch: roadBranch.build(),
    body: body.build(),
    neon: neon.build(),
    glass: glass.build(),
    decal: decal.build(),
    boostPads: pads.build(),
  };
}

export function triangleCount(g: TrackGeometry): number {
  let n = 0;
  for (const m of Object.values(g) as MeshData[]) n += m.indices.length / 3;
  return n;
}
