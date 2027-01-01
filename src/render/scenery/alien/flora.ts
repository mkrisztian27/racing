/**
 * Roadside scatter: giant mushrooms (three shapes), crystal clusters, ferns, tentacle plants and
 * boulders. Each kind is one InstancedMesh; hue varies per instance.
 */
import { Color, InstancedMesh, Matrix4, type BufferGeometry, type Material } from 'three';
import type { Rng } from '@/core/rng';
import { SURF_TUNNEL } from '@/core/track';
import { roadClearance, scatterAlongRoad, type RoadsidePlace } from '../common/placement';
import {
  MUSHROOM_SHAPES,
  crystalGeometry,
  fernGeometry,
  rockGeometry,
  tentacleGeometry,
} from './floraShapes';
import { C, placeMatrix } from './kit';
import { ZONES, type RoadInfo, type ZoneId } from './roadinfo';
import { groundBeside, type Terrain } from './terrain';

const HUES: Record<ZoneId, readonly number[]> = {
  outpost: [C.cyan, C.green],
  slalom: [C.pink, C.cyan, C.green, C.pink],
  canyon: [C.violet, C.pink],
  geysers: [C.cyan, C.amber],
  valley: [C.green, C.cyan, C.violet],
  tail: [C.cyan, C.violet, C.pink],
  bridge: [C.cyan],
  climb: [C.pink, C.amber, C.green],
  wild: [C.pink, C.cyan, C.green, C.violet],
};
const CRYSTAL_HUES: Record<ZoneId, readonly number[]> = {
  ...HUES,
  slalom: [C.violet, C.cyan],
  canyon: [C.violet, C.violet, C.pink, C.cyan],
  geysers: [C.cyan, C.amber],
  climb: [C.violet, C.pink, C.cyan],
};

interface Instances {
  matrices: Matrix4[];
  colors: Color[];
}

function bucket(): Instances {
  return { matrices: [], colors: [] };
}

function toMesh(
  geo: BufferGeometry,
  material: Material,
  list: Instances,
  name: string,
): InstancedMesh | null {
  if (list.matrices.length === 0) {
    geo.dispose();
    return null;
  }
  const mesh = new InstancedMesh(geo, material, list.matrices.length);
  mesh.name = name;
  for (let i = 0; i < list.matrices.length; i++) {
    mesh.setMatrixAt(i, list.matrices[i]!);
    mesh.setColorAt(i, list.colors[i]!);
  }
  mesh.instanceMatrix.needsUpdate = true;
  // instances are spread around the whole lap: the bounds of the first one would cull them all
  mesh.frustumCulled = false;
  return mesh;
}

const yaw = new Matrix4();
const tilt = new Matrix4();
const scale = new Matrix4();

function stand(
  list: Instances,
  spot: RoadsidePlace,
  y: number,
  rng: Rng,
  sx: number,
  sy: number,
  lean: number,
  hue: number,
  bright = 1,
): void {
  const m = placeMatrix({
    pos: { x: spot.pos.x, y, z: spot.pos.z },
    fwd: spot.fwd,
    up: spot.up,
    right: spot.right,
  });
  m.multiply(yaw.makeRotationY(rng.range(0, Math.PI * 2)));
  m.multiply(tilt.makeRotationX(rng.range(-lean, lean)));
  m.multiply(scale.makeScale(sx, sy, sx));
  list.matrices.push(m);
  list.colors.push(new Color(hue).multiplyScalar(bright));
}

export interface FloraOptions {
  info: RoadInfo;
  terrain: Terrain;
  rng: Rng;
  /** 0.4 / 0.7 / 1 */
  density: number;
  glow: Material;
  lit: Material;
  /** One material per mushroom shape, so each shape can pulse on its own. */
  mushroomMaterials: Material[];
  /** Added to every crystal cluster's list: set-piece crystals share the same instanced mesh. */
  extraCrystals?: Instances;
}

export interface Flora {
  meshes: InstancedMesh[];
  /** Tentacle plants sway: their rest matrices, for update(). */
  tentacles: InstancedMesh | null;
  tentacleRest: Matrix4[];
}

export function newInstances(): Instances {
  return bucket();
}
export type { Instances };

export function buildFlora(o: FloraOptions): Flora {
  const { info, terrain, rng, density } = o;
  const { track } = info;
  const open = (_r: number, _s: number, _side: -1 | 1, surface: number): boolean =>
    (surface & SURF_TUNNEL) === 0;
  const sampleOf = (spot: RoadsidePlace): number =>
    Math.min(
      track.ribbons[spot.ribbon]!.n - 1,
      Math.round(spot.s / track.ribbons[spot.ribbon]!.step) % track.ribbons[spot.ribbon]!.n,
    );
  const ground = (spot: RoadsidePlace): number =>
    groundBeside(
      terrain,
      spot.pos.y - spot.right.y * spot.side * spot.offset,
      spot.pos.x,
      spot.pos.z,
      spot.offset,
    );
  const zoneOf = (spot: RoadsidePlace): ZoneId => info.zoneAt(spot.ribbon, spot.s);
  const insideOf = (spot: RoadsidePlace): number => info.inside(spot.ribbon, sampleOf(spot), spot.side);
  /**
   * The scatter only knows the road a spot was measured from. Once the spot is moved down onto
   * the land it may stand under another road (a higher leg of the climb): check the whole height
   * of the thing against every road.
   */
  const fits = (spot: RoadsidePlace, y: number, tall: number, reach: number): boolean =>
    roadClearance(track, spot.pos.x, y, spot.pos.z, 8, tall + 2) >= Math.min(spot.offset - 0.3, reach);

  // ---- mushrooms ---------------------------------------------------------------------------
  const shrooms = MUSHROOM_SHAPES.map(() => bucket());
  const plant = (spot: RoadsidePlace, boost: number): void => {
    const zone = zoneOf(spot);
    if (!rng.chance(ZONES[zone].mushrooms * density * boost)) return;
    const k = rng.weighted([5, 3, 3]);
    const shape = MUSHROOM_SHAPES[k]!;
    // giants stand back from the road; near it the forest is human-sized
    let size = rng.range(0.55, 1.1) * (1 + spot.offset / 18);
    if (rng.chance(0.12)) size *= 1.6;
    size = Math.min(size, 3.2);
    const inside = insideOf(spot);
    if (inside > 0.3 && spot.offset < 18) size = Math.min(size, 0.5);
    // a cap below the clear height must not reach over the road
    const y = ground(spot);
    if (shape.capHeight * size + (y - spot.pos.y) < 8.5 && shape.capRadius * size + 1 > spot.offset)
      size = Math.max(0.35, (spot.offset - 1) / shape.capRadius);
    const stretch = rng.range(0.85, 1.25);
    const hue = rng.pick(HUES[zone]);
    const bright = rng.range(0.8, 1.1);
    if (!fits(spot, y, shape.height * size * 1.25, (shape.capRadius + 1 + shape.height * 0.13) * size + 1.5))
      return;
    stand(shrooms[k]!, spot, y - 0.5 * size, rng, size, size * stretch, 0.1, hue, bright);
  };
  for (const spot of scatterAlongRoad(track, rng, {
    spacing: 7,
    minOffset: 5,
    maxOffset: 40,
    margin: 4.5,
    filter: open,
  }))
    plant(spot, 0.75);
  // the forest either side of the slalom (and wherever else a layout asks for dense growth)
  for (const spot of scatterAlongRoad(track, rng, {
    spacing: 4.5,
    minOffset: 5,
    maxOffset: 55,
    margin: 4.5,
    ribbons: 'main',
    filter: open,
  })) {
    if (zoneOf(spot) === 'slalom') plant(spot, 0.8);
  }

  // tall lanterns round the outside of corners: the banked road hides everything low there, so
  // these are what the driver sees over the wall, and they trace the bend ahead
  for (const spot of scatterAlongRoad(track, rng, {
    spacing: 11,
    minOffset: 5.5,
    maxOffset: 13,
    margin: 5,
    ribbons: 'main',
    filter: open,
  })) {
    const zone = zoneOf(spot);
    const outside = info.inside(spot.ribbon, sampleOf(spot), -spot.side);
    const keep = rng.chance(0.45 + 0.4 * density);
    const base = rng.range(1.5, 2.3);
    const hue = rng.pick(HUES[zone]);
    if (outside < 0.6 || !keep || ZONES[zone].mushrooms === 0 || ZONES[zone].cliff > 0) continue;
    const y = ground(spot);
    const shape = MUSHROOM_SHAPES[1]!;
    // where the land falls away outside the corner they grow taller, so the bell still clears the wall
    const size = Math.min(3.2, Math.max(base, (spot.pos.y - y + 7) / shape.capHeight));
    if (!fits(spot, y, shape.height * size * 1.25, (shape.capRadius + 1 + shape.height * 0.13) * size + 1.5))
      continue;
    stand(shrooms[1]!, spot, y - 0.5 * size, rng, size, size * rng.range(0.9, 1.15), 0.06, hue, 1);
  }

  // ---- crystals ----------------------------------------------------------------------------
  const crystals = o.extraCrystals ?? bucket();
  for (const spot of scatterAlongRoad(track, rng, {
    spacing: 9,
    minOffset: 4.5,
    maxOffset: 30,
    margin: 4,
    filter: open,
  })) {
    const zone = zoneOf(spot);
    if (!rng.chance(ZONES[zone].crystals * density)) continue;
    const inside = insideOf(spot);
    // side shards lean out of the cluster: keep even their tips well short of the road
    const big = Math.min(
      inside > 0.3 && spot.offset < 16 ? 0.35 : rng.range(0.6, 1.5) * (1 + spot.offset / 30),
      (spot.offset - 1.5) / 2.8,
    );
    const hue = rng.pick(CRYSTAL_HUES[zone]);
    const y = ground(spot);
    if (!fits(spot, y, big * 5, big * 2.8 + 1.5)) continue;
    const n = 2 + rng.int(3);
    for (let j = 0; j < n; j++) {
      const s = big * (j === 0 ? 1 : rng.range(0.35, 0.7));
      const shifted = {
        ...spot,
        pos: {
          x: spot.pos.x + (j === 0 ? 0 : rng.range(-1, 1) * big),
          y: spot.pos.y,
          z: spot.pos.z + (j === 0 ? 0 : rng.range(-1, 1) * big),
        },
      };
      stand(
        crystals,
        shifted,
        y - 0.5 * s,
        rng,
        s,
        s * rng.range(0.9, 1.5),
        j === 0 ? 0.15 : 0.55,
        hue,
        rng.range(0.75, 1.05),
      );
    }
  }

  // ---- ferns: low, so they may grow anywhere, even on the inside of corners --------------------
  const ferns = bucket();
  for (const spot of scatterAlongRoad(track, rng, {
    spacing: 4.2,
    minOffset: 2.3,
    maxOffset: 16,
    margin: 2,
    filter: open,
  })) {
    const zone = zoneOf(spot);
    if (!rng.chance(ZONES[zone].ferns * density * 0.8)) continue;
    // fronds spread about 1.8 m per unit of size: they stop short of the wall
    const s = Math.min(rng.range(0.7, 1.5), (spot.offset - 1.3) / 1.8);
    if (s < 0.5 || !fits(spot, ground(spot), 3, 1.8 * s + 1.2)) continue;
    stand(
      ferns,
      spot,
      ground(spot) - 0.1,
      rng,
      s,
      s,
      0.12,
      rng.chance(0.75) ? C.green : rng.pick(HUES[zone]),
      rng.range(0.7, 1),
    );
  }

  // ---- tentacle plants (they sway, so only a few) --------------------------------------------
  const tentacles = bucket();
  const maxTentacles = Math.round(36 * density);
  for (const spot of scatterAlongRoad(track, rng, {
    spacing: 16,
    minOffset: 3.5,
    maxOffset: 13,
    margin: 3,
    ribbons: 'main',
    filter: open,
  })) {
    const zone = zoneOf(spot);
    if (
      tentacles.matrices.length >= maxTentacles ||
      zone === 'bridge' ||
      zone === 'outpost' ||
      zone === 'geysers'
    )
      continue;
    if (!rng.chance(0.5) || (insideOf(spot) > 0.3 && spot.offset < 12)) continue;
    const s = rng.range(0.8, 1.35);
    if (!fits(spot, ground(spot), 6, 3)) continue;
    stand(tentacles, spot, ground(spot) - 0.2, rng, s, s, 0.05, rng.pick([C.pink, C.violet, C.cyan]), 1);
  }

  // ---- boulders ------------------------------------------------------------------------------
  const rocks = bucket();
  for (const spot of scatterAlongRoad(track, rng, {
    spacing: 9,
    minOffset: 3,
    maxOffset: 34,
    margin: 2.5,
    filter: open,
  })) {
    const zone = zoneOf(spot);
    if (!rng.chance(ZONES[zone].rocks * density * 0.8)) continue;
    const near = insideOf(spot) > 0.3 && spot.offset < 14;
    const s = near ? rng.range(0.5, 0.9) : rng.range(0.7, 1.6) * (1 + spot.offset / 22);
    if (!fits(spot, ground(spot), s * 1.5, s * 1.3 + 1)) continue;
    stand(
      rocks,
      spot,
      ground(spot) - 0.25 * s,
      rng,
      s,
      s * rng.range(0.6, 1.1),
      0.5,
      0xffffff,
      rng.range(0.75, 1.15),
    );
  }

  const meshes: InstancedMesh[] = [];
  MUSHROOM_SHAPES.forEach((shape, k) => {
    const mesh = toMesh(shape.make(), o.mushroomMaterials[k]!, shrooms[k]!, `mushrooms${k}`);
    if (mesh) meshes.push(mesh);
  });
  const crystalMesh = toMesh(crystalGeometry(), o.glow, crystals, 'crystals');
  if (crystalMesh) meshes.push(crystalMesh);
  const fernMesh = toMesh(fernGeometry(), o.glow, ferns, 'ferns');
  if (fernMesh) meshes.push(fernMesh);
  const rockMesh = toMesh(rockGeometry(), o.lit, rocks, 'boulders');
  if (rockMesh) meshes.push(rockMesh);
  const tentacleMesh = toMesh(tentacleGeometry(), o.glow, tentacles, 'tentacles');
  if (tentacleMesh) meshes.push(tentacleMesh);
  return { meshes, tentacles: tentacleMesh, tentacleRest: tentacles.matrices };
}
