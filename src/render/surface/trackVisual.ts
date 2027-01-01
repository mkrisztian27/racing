/**
 * The whole track drawn with the surface kit: a drop-in replacement for createTrackVisual of
 * track/trackMesh.ts. Same merged meshes from the same geometry builders, the kit's materials on
 * them, plus the holographic item boxes, the hazards and the start line.
 */
import { BufferAttribute, BufferGeometry, Group, Mesh, type Material } from 'three';
import type { RibbonRuntime, TrackRuntime } from '@/core/track';
import type { Quality } from '@/core/types';
import type { ThemePalette } from '../core/palette';
import { buildTrackGeometry } from '../track/geometry';
import type { MeshData } from '../track/meshBuilder';
import type { SurfaceOptions } from './context';
import { createSurfaceHazards, type SurfaceHazards } from './hazards';
import { createSurfaceItemBoxes, type BoxWorld, type SurfaceItemBoxes } from './itemBoxes';
import { createSurfaceKit, type SurfaceKit } from './kit';
import { buildRoadContext } from './roadContext';
import { createStartLine, type StartLine } from './startLine';

export interface SurfaceTrackVisual {
  readonly group: Group;
  /** Triangles in the static meshes (for budgets). */
  readonly triangles: number;
  /** Draw calls of the static track (merged meshes, start line, item boxes), hazards excluded. */
  readonly staticDrawCalls: number;
  readonly kit: SurfaceKit;
  update(world: BoxWorld, dt: number): void;
  dispose(): void;
}

export type SurfaceMeshKind = 'road' | 'lit' | 'flat';

/**
 * A merged track mesh as a geometry with everything the surface materials read: on top of what
 * track/trackMesh.ts binds, the road gets its normals and the context attributes, and the other
 * meshes get aQuad (the quad corner coordinates the builder already stores).
 */
export function toSurfaceGeometry(data: MeshData, kind: SurfaceMeshKind, ribbons: readonly RibbonRuntime[] = []): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(data.positions, 3));
  if (kind === 'road') {
    g.setAttribute('aRoad', new BufferAttribute(data.uvs, 4));
    g.setAttribute('aSurf', new BufferAttribute(data.extras, 4));
    g.setAttribute('normal', new BufferAttribute(data.normals, 3));
    const context = buildRoadContext(ribbons);
    // only when the layout is the one we expect; otherwise the shader's defaults apply
    if (context.vertices > 0 && context.vertices === data.positions.length / 3) {
      g.setAttribute('aCtx', new BufferAttribute(context.ctx, 4));
      g.setAttribute('aCtx2', new BufferAttribute(context.ctx2, 4));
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

export function createSurfaceTrackVisual(track: TrackRuntime, pal: ThemePalette, quality: Quality, options: SurfaceOptions = {}): SurfaceTrackVisual {
  const group = new Group();
  group.name = 'track';
  const data = buildTrackGeometry(track, pal);
  const kit = createSurfaceKit(track.def.theme, pal, quality, options);
  const geometries: BufferGeometry[] = [];
  let triangles = 0;
  let staticDrawCalls = 0;

  const add = (mesh: MeshData, kind: SurfaceMeshKind, material: Material, order = 0, ribbons: readonly RibbonRuntime[] = []): void => {
    if (mesh.indices.length === 0) return;
    const geometry = toSurfaceGeometry(mesh, kind, ribbons);
    geometries.push(geometry);
    triangles += mesh.indices.length / 3;
    staticDrawCalls++;
    const object = new Mesh(geometry, material);
    object.matrixAutoUpdate = false;
    object.renderOrder = order;
    group.add(object);
  };
  add(data.road, 'road', kit.road, 0, track.ribbons.filter((rb) => rb.index === 0));
  add(data.roadBranch, 'road', kit.roadBranch, 0, track.ribbons.filter((rb) => rb.index !== 0));
  add(data.body, 'lit', kit.body);
  add(data.neon, 'flat', kit.neon);
  add(data.decal, 'flat', kit.decal);
  add(data.boostPads, 'road', kit.pads);
  // glass last: it is transparent and must not hide what is inside the tube
  add(data.glass, 'flat', kit.glass, 5);

  const boxes: SurfaceItemBoxes = createSurfaceItemBoxes(track, kit.ctx);
  const hazards: SurfaceHazards = createSurfaceHazards(track, kit.ctx);
  const start: StartLine = createStartLine(track, kit.ctx);
  staticDrawCalls += 2 + (boxes.mesh ? 1 : 0);
  group.add(start.group, boxes.group, hazards.group);

  return {
    group,
    triangles,
    staticDrawCalls,
    kit,
    update(world, dt) {
      kit.update(world.time, dt);
      boxes.update(world, dt);
      hazards.update(world.time, dt);
    },
    dispose() {
      for (const g of geometries) g.dispose();
      boxes.dispose();
      hazards.dispose();
      start.dispose();
      kit.dispose();
    },
  };
}
