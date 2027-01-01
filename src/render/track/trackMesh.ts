/** The track as Three.js objects: merged static meshes plus the moving features. */
import { BufferAttribute, BufferGeometry, Group, Mesh, type Material } from 'three';
import type { IWorld } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import type { Quality } from '@/core/types';
import type { ThemePalette } from '../core/palette';
import { createSurfaceItemBoxes, type SurfaceItemBoxes } from '../surface/itemBoxes';
import { createSurfaceKit, type SurfaceKit } from '../surface/kit';
import { createStartLine, type StartLine } from '../surface/startLine';
import { buildTrackGeometry, type TrackGeometry } from './geometry';
import { createHazardVisuals, type HazardVisuals } from './hazards';
import type { MeshData } from './meshBuilder';

export interface TrackVisual {
  readonly group: Group;
  /** Triangles in the static meshes (for budgets). */
  readonly triangles: number;
  update(world: IWorld, dt: number): void;
  dispose(): void;
}

/**
 * A merged mesh as a geometry with the attributes its material reads.
 *   road  aRoad, aSurf, normal, and aCtx / aCtx2 where the builder wrote them (see addRoad)
 *   lit   colour, normal, aQuad (the corner coordinates of each quad: u along, v up the face)
 *   flat  colour, aQuad
 */
export function toGeometry(data: MeshData, kind: 'road' | 'lit' | 'flat'): BufferGeometry {
  const g = new BufferGeometry();
  const vertices = data.positions.length / 3;
  g.setAttribute('position', new BufferAttribute(data.positions, 3));
  if (kind === 'road') {
    g.setAttribute('aRoad', new BufferAttribute(data.uvs, 4));
    g.setAttribute('aSurf', new BufferAttribute(data.extras, 4));
    g.setAttribute('normal', new BufferAttribute(data.normals, 3));
    if (vertices > 0 && data.ctx.length === vertices * 4 && data.ctx2.length === vertices * 4) {
      g.setAttribute('aCtx', new BufferAttribute(data.ctx, 4));
      g.setAttribute('aCtx2', new BufferAttribute(data.ctx2, 4));
    }
  } else {
    g.setAttribute('color', new BufferAttribute(data.colors, 3));
    g.setAttribute('aQuad', new BufferAttribute(data.uvs, 4));
    if (kind === 'lit') g.setAttribute('normal', new BufferAttribute(data.normals, 3));
  }
  g.setIndex(new BufferAttribute(data.indices, 1));
  g.computeBoundingSphere();
  return g;
}

/** What the track's materials may take from the race around them. */
export interface TrackVisualOptions {
  reducedMotion?: boolean;
  /** Sky colours for reflections on the road (sRGB hex). */
  sky?: { top: number; horizon: number };
}

/**
 * Builds the track for one race. The quality tier is compiled into the materials here and stays
 * for the whole race: a tier change while racing switches resolution and screen effects, never
 * these materials, so nothing has to be rebuilt.
 */
export function createTrackVisual(
  track: TrackRuntime,
  pal: ThemePalette,
  quality: Quality = 'medium',
  options: TrackVisualOptions = {},
): TrackVisual {
  const group = new Group();
  group.name = 'track';
  const data: TrackGeometry = buildTrackGeometry(track, pal);
  const kit: SurfaceKit = createSurfaceKit(track.def.theme, pal, quality, options);
  const geometries: BufferGeometry[] = [];
  let triangles = 0;

  const add = (mesh: MeshData, kind: 'road' | 'lit' | 'flat', material: Material, order = 0): void => {
    if (mesh.indices.length === 0) return;
    const geometry = toGeometry(mesh, kind);
    geometries.push(geometry);
    triangles += mesh.indices.length / 3;
    const object = new Mesh(geometry, material);
    object.matrixAutoUpdate = false;
    object.renderOrder = order;
    group.add(object);
  };
  add(data.road, 'road', kit.road);
  add(data.roadBranch, 'road', kit.roadBranch);
  add(data.body, 'lit', kit.body);
  add(data.neon, 'flat', kit.neon);
  add(data.decal, 'flat', kit.decal);
  add(data.boostPads, 'road', kit.pads);
  // glass last: it is transparent and must not hide what is inside the tube
  add(data.glass, 'flat', kit.glass, 5);

  // The projected grid of light lies over the painted start line and grid brackets. No banner:
  // the scenery of every world spans the start with its own arch.
  const start: StartLine = createStartLine(track, kit.ctx);
  const boxes: SurfaceItemBoxes = createSurfaceItemBoxes(track, kit.ctx);
  const hazards: HazardVisuals = createHazardVisuals(track, kit.ctx);
  group.add(start.group, boxes.group, hazards.group);

  return {
    group,
    triangles,
    update(world, dt) {
      kit.update(world.time, dt);
      boxes.update(world, dt);
      hazards.update(world.time, dt);
    },
    dispose() {
      for (const g of geometries) g.dispose();
      start.dispose();
      boxes.dispose();
      hazards.dispose();
      kit.dispose();
    },
  };
}
