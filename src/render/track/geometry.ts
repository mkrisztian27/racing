/** Builds all static track geometry as plain arrays, one merged mesh per material. */
import type { TrackRuntime } from '@/core/track';
import type { ThemePalette } from '../core/palette';
import { addTrackFeatures } from './featureGeometry';
import { MeshBuilder, type MeshData } from './meshBuilder';
import { addRibbon } from './ribbonGeometry';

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

export function buildTrackGeometry(track: TrackRuntime, pal: ThemePalette): TrackGeometry {
  const road = new MeshBuilder();
  const roadBranch = new MeshBuilder();
  const body = new MeshBuilder();
  const neon = new MeshBuilder();
  const glass = new MeshBuilder();
  const decal = new MeshBuilder();
  const pads = new MeshBuilder();
  for (const rb of track.ribbons) {
    addRibbon(rb, pal, { road: rb.index === 0 ? road : roadBranch, body, neon, glass });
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
