/**
 * Roadside scatter: giant mushrooms (three shapes), crystal clusters, ferns, tentacle plants and
 * boulders. Each kind is one InstancedMesh; hue varies per instance.
 */
import {
  Color,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  type BufferGeometry,
  type Material,
} from 'three';
import type { Rng } from '@/core/rng';
import { SURF_TUNNEL } from '@/core/track';
import { roadClearance, scatterAlongRoad, type RoadsidePlace } from '../common/placement';
import {
  MUSHROOM_SHAPES,
  bulbTreeGeometry,
  crystalGeometry,
  fernGeometry,
  flierGeometry,
  grazerGeometry,
  jellyGeometry,
  puffballGeometry,
  rockGeometry,
  tentacleGeometry,
  trumpetGeometry,
  tuftGeometry,
} from './floraShapes';
import type { ShaderKit } from './shaders';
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
  /** Per instance (mode, phase, amplitude, speed) for the creature material. */
  anim: number[];
}

function bucket(): Instances {
  return { matrices: [], colors: [], anim: [] };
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
  if (list.anim.length === list.matrices.length * 4)
    geo.setAttribute('aAnim', new InstancedBufferAttribute(Float32Array.from(list.anim), 4));
  mesh.matrixAutoUpdate = false;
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
  /** 0 Low, 1 Medium, 2 High: roundness of the unit shapes and how many kinds of thing there are. */
  detail: number;
  kit: ShaderKit;
  /** Spots the set pieces have taken: nothing is scattered within `r` metres of them. */
  keepOut?: ReadonlyArray<{ x: number; z: number; r: number }>;
  /** Added to every crystal cluster's list: set-piece crystals share the same instanced mesh. */
  extraCrystals?: Instances;
}

export interface Flora {
  meshes: InstancedMesh[];
  /** Where puffballs stand (world x, y, z of the chimney), for the spores that rise from them. */
  puffs: number[];
}

export function newInstances(): Instances {
  return bucket();
}
export type { Instances };

export function buildFlora(o: FloraOptions): Flora {
  const { info, terrain, rng, density, detail, kit } = o;
  const { track } = info;
  const keepOut = o.keepOut ?? [];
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
  const fits = (spot: RoadsidePlace, y: number, tall: number, reach: number): boolean => {
    for (const k of keepOut)
      if (Math.hypot(spot.pos.x - k.x, spot.pos.z - k.z) < k.r + Math.min(reach, 3)) return false;
    return roadClearance(track, spot.pos.x, y, spot.pos.z, 8, tall + 2) >= Math.min(spot.offset - 0.3, reach);
  };

  // ---- mushrooms ---------------------------------------------------------------------------
  const shrooms = MUSHROOM_SHAPES.map(() => bucket());
  const plant = (spot: RoadsidePlace, boost: number): void => {
    const zone = zoneOf(spot);
    if (!rng.chance(ZONES[zone].mushrooms * density * boost * [0.85, 0.85, 0.84][detail]!)) return;
    const k = rng.weighted([5, 3, 3]);
    const shape = MUSHROOM_SHAPES[k]!;
    // giants stand back from the road; near it the forest is human-sized
    let size = rng.range(0.55, 1.1) * (1 + spot.offset / 18);
    if (rng.chance(0.12)) size *= 1.6;
    // a few stand over the road like buildings, well back from it
    if (spot.offset > 24 && rng.chance(0.16)) size *= 2.4;
    size = Math.min(size, spot.offset > 24 ? 6.5 : 3.2);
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
    if (!rng.chance(ZONES[zone].crystals * density * (detail === 0 ? 0.4 : 0.95))) continue;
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
    if (!rng.chance(ZONES[zone].ferns * density * [0.6, 0.5, 0.42][detail]!)) continue;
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
  const maxTentacles = Math.round(30 * density);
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

  // ---- ground cover: tufts of glowing grass right up to the wall, so the ground is never bare ----
  const tufts = bucket();
  const maxTufts = [170, 330, 500][detail]!;
  for (const spot of scatterAlongRoad(track, rng, {
    spacing: detail === 0 ? 5.6 : detail === 1 ? 4.2 : 2.7,
    minOffset: 0.9,
    maxOffset: 20,
    margin: 0.8,
    filter: open,
  })) {
    if (tufts.matrices.length >= maxTufts) break;
    const zone = zoneOf(spot);
    if (zone === 'bridge') continue;
    const near = rng.chance(0.55);
    const off = near ? spot.offset * 0.3 + 0.9 : spot.offset;
    const moved = near
      ? {
          ...spot,
          offset: off,
          pos: {
            x: spot.pos.x - spot.right.x * spot.side * (spot.offset - off),
            y: spot.pos.y - spot.right.y * spot.side * (spot.offset - off),
            z: spot.pos.z - spot.right.z * spot.side * (spot.offset - off),
          },
        }
      : spot;
    const s = Math.min(rng.range(0.8, 1.9), 0.8 + moved.offset * 0.5);
    const y = ground(moved);
    if (roadClearance(track, moved.pos.x, y, moved.pos.z, 8, 4) < 0.8) continue;
    stand(
      tufts,
      moved,
      y - 0.05,
      rng,
      s,
      s * rng.range(0.8, 1.4),
      0.15,
      rng.chance(0.6) ? C.green : rng.pick(HUES[zone]),
      rng.range(0.6, 1),
    );
  }

  // ---- bulb trees: the mid ring, standing back from the road ---------------------------------
  const bulbs = bucket();
  for (const spot of scatterAlongRoad(track, rng, {
    spacing: 15,
    minOffset: 9,
    maxOffset: 46,
    margin: 7,
    filter: open,
  })) {
    const zone = zoneOf(spot);
    if (zone === 'bridge' || zone === 'canyon' || !rng.chance(0.12 + 0.3 * density)) continue;
    if (insideOf(spot) > 0.3 && spot.offset < 20) continue;
    const s = rng.range(1, 1.7) * (1 + spot.offset / 40);
    const y = ground(spot);
    if (!fits(spot, y, 9 * s, 3 * s + 2)) continue;
    stand(bulbs, spot, y - 0.4, rng, s, s * rng.range(0.9, 1.25), 0.08, rng.pick([C.amber, C.pink, C.cyan, C.amber]), rng.range(0.85, 1.05));
  }

  // ---- trumpet flowers: they open as the camera comes by -------------------------------------
  const trumpets = bucket();
  const puffballs = bucket();
  const puffs: number[] = [];
  for (const spot of scatterAlongRoad(track, rng, {
    spacing: 12,
    minOffset: 2.6,
    maxOffset: 9,
    margin: 2.4,
    ribbons: 'main',
    filter: open,
  })) {
    const zone = zoneOf(spot);
    if (zone === 'bridge' || zone === 'canyon' || insideOf(spot) > 0.3) continue;
    const y = ground(spot);
    if (rng.chance(detail === 0 ? 0.45 : 0.55)) {
      const s = Math.min(rng.range(0.9, 1.5), (spot.offset - 0.6) / 1.4);
      if (!fits(spot, y, 4.5 * s, 1.4 * s + 1)) continue;
      const n = detail === 2 ? 1 + rng.int(2) : 1;
      for (let j = 0; j < n; j++) {
        const q = { ...spot, pos: { x: spot.pos.x + rng.range(-1, 1) * j, y: spot.pos.y, z: spot.pos.z + rng.range(-1, 1) * j } };
        stand(trumpets, q, y - 0.1, rng, s * (1 - j * 0.2), s * (1 - j * 0.15), 0.3, rng.pick([C.pink, C.amber, C.violet]), 1);
        trumpets.anim.push(3, rng.range(0, 6.28), 0, 0);
      }
    } else if (detail > 0 || rng.chance(0.5)) {
      const s = Math.min(rng.range(0.7, 1.5), (spot.offset - 0.8) / 1.1);
      if (s < 0.5 || !fits(spot, y, 2 * s, 1.1 * s + 1)) continue;
      stand(puffballs, spot, y - 0.1, rng, s, s, 0.12, rng.pick([C.amber, C.green, C.cyan]), rng.range(0.8, 1));
      puffs.push(spot.pos.x, y + 1.5 * s, spot.pos.z);
    }
  }

  // ---- grazers: small round animals in little herds, which hop away when the karts come ------
  const grazers = bucket();
  for (const spot of scatterAlongRoad(track, rng, {
    spacing: 60,
    minOffset: 6,
    maxOffset: 13,
    margin: 5,
    ribbons: 'main',
    filter: open,
  })) {
    const zone = zoneOf(spot);
    if (zone === 'bridge' || zone === 'canyon' || zone === 'geysers' || insideOf(spot) > 0.3) continue;
    const herd = detail === 2 ? 3 + rng.int(2) : 2;
    for (let j = 0; j < herd; j++) {
      const a = rng.range(0, 6.28);
      const d = rng.range(0, 4.5);
      const x = spot.pos.x + Math.cos(a) * d;
      const z = spot.pos.z + Math.sin(a) * d;
      const y = terrain.heightAt(x, z);
      const q = { ...spot, pos: { x, y, z } };
      if (roadClearance(track, x, Math.max(y, spot.pos.y - 3), z, 12, 12) < 4) continue;
      if (Math.abs(y - spot.pos.y) > 5) continue;
      // local +X away from the road, so the shader knows which way to flee
      const m = placeMatrix({
        pos: q.pos,
        fwd: { x: spot.fwd.x * spot.side, y: 0, z: spot.fwd.z * spot.side },
        up: { x: 0, y: 1, z: 0 },
        right: { x: spot.right.x * spot.side, y: 0, z: spot.right.z * spot.side },
      });
      const s = rng.range(0.8, 1.5);
      m.multiply(scale.makeScale(s, s, s));
      grazers.matrices.push(m);
      grazers.colors.push(new Color(rng.pick([0xffffff, 0xffd8f0, 0xd8f0ff])).multiplyScalar(rng.range(0.85, 1.05)));
      grazers.anim.push(0, rng.range(0, 6.28), rng.range(0.5, 0.9), rng.range(2.2, 3.4));
    }
  }

  // ---- fliers in loose flocks, and jelly balloons rising out of the low places ---------------
  const fliers = bucket();
  const jellies = bucket();
  for (const spot of scatterAlongRoad(track, rng, {
    spacing: detail === 0 ? 130 : 75,
    minOffset: 10,
    maxOffset: 34,
    margin: 8,
    ribbons: 'main',
  })) {
    const zone = zoneOf(spot);
    const land = terrain.heightAt(spot.pos.x, spot.pos.z);
    if (zone === 'canyon' || zone === 'bridge' || zone === 'geysers' ? rng.chance(0.75) : rng.chance(0.25)) {
      // jellies: columns of them over the chasm, the canyon and the vents
      const n = detail === 2 ? 4 : detail === 1 ? 3 : 2;
      for (let j = 0; j < n; j++) {
        const s = rng.range(0.9, 2.2);
        const x = spot.pos.x + rng.range(-6, 6);
        const z = spot.pos.z + rng.range(-6, 6);
        const y = Math.min(land, spot.pos.y) - 2;
        // they climb a long way: no road at any height may be near their column
        if (roadClearance(track, x, y + 20, z, 80, 80) < 4.5) continue;
        const m = new Matrix4().makeTranslation(x, y, z);
        m.multiply(scale.makeScale(s, s, s));
        jellies.matrices.push(m);
        jellies.colors.push(new Color(rng.pick([C.cyan, C.pink, C.violet, C.amber])).multiplyScalar(0.9));
        jellies.anim.push(2, rng.range(0, 1), rng.range(34, 52), rng.range(0.02, 0.04));
      }
      continue;
    }
    const n = detail === 0 ? 4 : 7;
    const radius = rng.range(7, 13);
    const height = Math.max(land, spot.pos.y) + rng.range(9, 16);
    const speed = rng.range(0.5, 0.8) * (rng.chance(0.5) ? 1 : -1);
    const hue = rng.pick([C.cyan, C.amber, C.pink]);
    // the flock circles at this height: keep the whole circle clear of any road near that level
    if (roadClearance(track, spot.pos.x, height, spot.pos.z, 11, 8) < radius * 1.2 + 5) continue;
    for (let j = 0; j < n; j++) {
      const s = rng.range(0.7, 1.2);
      const m = new Matrix4().makeTranslation(
        spot.pos.x + rng.range(-3, 3),
        height + rng.range(-2.5, 2.5),
        spot.pos.z + rng.range(-3, 3),
      );
      m.multiply(scale.makeScale(s, s, s));
      fliers.matrices.push(m);
      fliers.colors.push(new Color(hue).multiplyScalar(rng.range(0.8, 1.05)));
      fliers.anim.push(1, rng.range(0, 6.28), radius * rng.range(0.8, 1.2), speed);
    }
  }

  const meshes: InstancedMesh[] = [];
  MUSHROOM_SHAPES.forEach((shape, k) => {
    const mesh = toMesh(shape.make(detail), kit.glow, shrooms[k]!, `mushrooms${k}`);
    if (mesh) meshes.push(mesh);
  });
  const put = (geo: BufferGeometry, material: Material, list: Instances, name: string): void => {
    const mesh = toMesh(geo, material, list, name);
    if (mesh) meshes.push(mesh);
  };
  put(crystalGeometry(detail), kit.crystal, crystals, 'crystals');
  // on Low the ferns and the tufts are one kind of thing: one draw call for all the ground cover
  if (detail === 0) {
    // a fern drawn as a tuft is a big tuft: keep every third, at one and a half times the size
    ferns.matrices.forEach((m, i) => {
      if (i % 3 !== 0) return;
      tufts.matrices.push(m.multiply(scale.makeScale(1.5, 1.5, 1.5)));
      tufts.colors.push(ferns.colors[i]!);
    });
    put(tuftGeometry(0), kit.glow, tufts, 'groundcover');
  } else {
    put(fernGeometry(detail), kit.glow, ferns, 'ferns');
    put(tuftGeometry(detail), kit.glow, tufts, 'groundcover');
  }
  // Low spends this draw call on the cave instead
  if (detail > 0) put(rockGeometry(detail), kit.solid, rocks, 'boulders');
  put(tentacleGeometry(detail), kit.glow, tentacles, 'tentacles');
  put(bulbTreeGeometry(detail), kit.glow, bulbs, 'bulbTrees');
  put(trumpetGeometry(detail), kit.creature, trumpets, 'trumpets');
  if (detail > 0) put(puffballGeometry(detail), kit.glow, puffballs, 'puffballs');
  put(grazerGeometry(detail), kit.creature, grazers, 'grazers');
  put(flierGeometry(), kit.creature, fliers, 'fliers');
  put(jellyGeometry(detail), kit.creature, jellies, 'jellies');
  return { meshes, puffs: detail > 0 ? puffs : [] };
}
