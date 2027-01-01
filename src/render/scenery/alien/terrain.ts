/**
 * The land: a height field that always lies below the road, rises into canyon walls and hills
 * away from it, falls into a chasm under open spans, and ends in distant mountains. Plus the
 * verges that join the road's edge to the land.
 *
 * This world is a landscape, so the field is laid out across the track's average "up". Everything
 * that stands beside the road is still placed in the road's own frame.
 */
import { BufferAttribute, BufferGeometry } from 'three';
import { EDGE_WALL } from '@/core/track';
import { roadClearance } from '../common/placement';
import { C, gridGeometry, lerp, lin, makeNoise, painted, smoothstep } from './kit';
import { isTunnel, type RoadInfo } from './roadinfo';

/** A river channel cut into the land: a straight run from `from` metres along `dir`, onwards. */
export interface RiverCut {
  x: number;
  z: number;
  /** Water level. */
  y: number;
  dirX: number;
  dirZ: number;
  width: number;
  from: number;
}

export interface Terrain {
  readonly geometry: BufferGeometry;
  /** Height of the land at a world position. */
  heightAt(x: number, z: number): number;
}

/** Distance the verge reaches beyond the outer face of the road's wall, metres. */
export const VERGE_REACH = 9.5;
const VERGE_START = 0.55;

function axis(lo: number, hi: number, size: number): Float32Array {
  const out: number[] = [];
  for (let v = lo; v <= hi + 0.01; v += size) out.push(v);
  // beyond the track the cells grow: the far land is only a silhouette in the mist
  let step = size;
  for (let k = 0; k < 11; k++) {
    step *= 1.38;
    out.push(out[out.length - 1]! + step);
    out.unshift(out[0]! - step);
  }
  return Float32Array.from(out);
}

export function buildTerrain(info: RoadInfo, seed: number, river: RiverCut | null, CELL = 6): Terrain {
  const { track } = info;
  const noise = makeNoise(seed);

  // every road sample, flattened: the field is a blend of these
  const sx: number[] = [];
  const sy: number[] = [];
  const sz: number[] = [];
  const sReach: number[] = [];
  const sCap: number[] = [];
  const sRib: number[] = [];
  const sIdx: number[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const rb of track.ribbons) {
    for (let i = 0; i < rb.n; i++) {
      const i3 = i * 3;
      const x = rb.pos[i3]!;
      const y = rb.pos[i3 + 1]!;
      const z = rb.pos[i3 + 2]!;
      const reach = rb.halfWidth[i]! + Math.max(rb.shoulderL[i]!, rb.shoulderR[i]!);
      // the lowest point of the banked slab here, less the slab itself and a margin
      const tilt = Math.abs(rb.right[i3 + 1]!) * (reach + 1);
      sx.push(x);
      sy.push(y - info.chasm[rb.index]![i]!);
      sz.push(z);
      sReach.push(reach);
      sCap.push(y - tilt - 1.7 - info.chasm[rb.index]![i]!);
      sRib.push(rb.index);
      sIdx.push(i);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
  }
  const count = sx.length;
  const xs = axis(minX - 42, maxX + 42, CELL);
  const zs = axis(minZ - 42, maxZ + 42, CELL);
  const nx = xs.length;
  const nz = zs.length;
  const heights = new Float32Array(nx * nz);

  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const x = xs[ix]!;
      const z = zs[iz]!;
      const cell = Math.max(
        ix > 0 ? x - xs[ix - 1]! : CELL,
        ix < nx - 1 ? xs[ix + 1]! - x : CELL,
        iz > 0 ? z - zs[iz - 1]! : CELL,
        iz < nz - 1 ? zs[iz + 1]! - z : CELL,
      );
      let sumW = 0;
      let sumY = 0;
      let edge = Infinity;
      let near = 0;
      let cap = Infinity;
      for (let k = 0; k < count; k++) {
        const dx = x - sx[k]!;
        const dz = z - sz[k]!;
        const d2 = dx * dx + dz * dz;
        const w = 1 / ((d2 + 40) * (d2 + 40));
        sumW += w;
        sumY += w * sy[k]!;
        const d = Math.sqrt(d2);
        const e = d - sReach[k]!;
        if (e < edge) {
          edge = e;
          near = k;
        }
        // every corner of a cell that touches the road must stay under it: lowest road wins
        if (e < cell * 1.45 + 1 && sCap[k]! < cap) cap = sCap[k]!;
      }
      const rb = track.ribbons[sRib[near]!]!;
      const ni = sIdx[near]!;
      const lat = (x - sx[near]!) * rb.right[ni * 3]! + (z - sz[near]!) * rb.right[ni * 3 + 2]!;
      const inside = info.inside(rb.index, ni, lat < 0 ? -1 : 1);
      const zone = rb.index === 0 ? info.zoneOfSample[ni]! : 'valley';
      const amp = info.wall[rb.index]![ni]!;
      const rough = noise(x / 46 + 9, z / 46);
      // the inside of a corner stays low for longer, so the road beyond it stays in view
      const ramp = lerp(smoothstep(8, 32, edge), smoothstep(16, 46, edge), inside);
      let h = sumY / sumW - 2 + amp * ramp * (0.55 + 0.9 * rough);
      const far = smoothstep(70, 300, edge);
      h += far * (18 + 120 * Math.pow(noise(x / 210 + 3, z / 210 + 7), 1.6));
      h += (noise(x / 13, z / 13 + 40) - 0.5) * 2.6 * smoothstep(5, 18, edge);
      if (zone === 'climb' || zone === 'geysers') {
        // terraces: the hill climbs in steps (rock on the climb, mineral pans on the vent plain)
        const size = zone === 'climb' ? 3.4 : 1.6;
        const t = h / size;
        const f = t - Math.floor(t);
        h = lerp(h, (Math.floor(t) + smoothstep(0.6, 0.95, f)) * size, smoothstep(6, 16, edge) * (1 - far));
      }
      if (river) {
        const rx = x - river.x;
        const rz = z - river.z;
        const along = rx * river.dirX + rz * river.dirZ;
        const across = Math.abs(rx * river.dirZ - rz * river.dirX);
        const open = smoothstep(river.from - 14, river.from, along);
        const bed = river.y - 2.4 + 46 * smoothstep(river.width * 0.5 - 2, river.width * 0.5 + 26, across);
        if (bed < h) h = lerp(h, bed, open);
      }
      h = Math.min(h, cap);
      heights[iz * nx + ix] = h;
    }
  }

  const find = (a: Float32Array, v: number): number => {
    let lo = 0;
    let hi = a.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (a[mid]! <= v) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const heightAt = (x: number, z: number): number => {
    const ix = find(xs, x);
    const iz = find(zs, z);
    const u = Math.min(1, Math.max(0, (x - xs[ix]!) / (xs[ix + 1]! - xs[ix]!)));
    const v = Math.min(1, Math.max(0, (z - zs[iz]!) / (zs[iz + 1]! - zs[iz]!)));
    const a = heights[iz * nx + ix]!;
    const b = heights[iz * nx + ix + 1]!;
    const c = heights[(iz + 1) * nx + ix]!;
    const d = heights[(iz + 1) * nx + ix + 1]!;
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };

  const rows: Float32Array[] = [];
  for (let iz = 0; iz < nz; iz++) {
    const row = new Float32Array(nx * 3);
    for (let ix = 0; ix < nx; ix++) {
      row[ix * 3] = xs[ix]!;
      row[ix * 3 + 1] = heights[iz * nx + ix]!;
      row[ix * 3 + 2] = zs[iz]!;
    }
    rows.push(row);
  }
  const geometry = gridGeometry(rows);

  // colour by slope and place: dark rock on the steep, moss on the flat, glowing patches, and
  // violet haze on the far ranges
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const rockA = lin(C.rockDark);
  const rockB = lin(C.rockViolet, 1, [0, 0, 0]);
  const mossA = lin(C.moss, 1, [0, 0, 0]);
  const mossB = lin(C.mossBright, 1, [0, 0, 0]);
  const glow = lin(C.mossGlow, 0.85, [0, 0, 0]);
  const water = lin(0x1a8a80, 1, [0, 0, 0]);
  const haze = lin(0x2c2468, 1, [0, 0, 0]);
  for (let i = 0; i < pos.count; i += 3) {
    // one colour per triangle, chosen at its centre: crisp facets, no smeared gradients
    const x = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const y = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const z = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const flat = smoothstep(0.8, 0.96, Math.abs(nor.getY(i)));
    const n1 = noise(x / 38 + 17, z / 38 + 5);
    const n2 = noise(x / 22 + 50, z / 22 + 11);
    const grain = 0.88 + 0.24 * noise(x / 4.1 + 7, z / 4.1 + 3);
    let r = lerp(rockA[0], rockB[0], n1) * grain;
    let g = lerp(rockA[1], rockB[1], n1) * grain;
    let b = lerp(rockA[2], rockB[2], n1) * grain;
    const moss = flat * smoothstep(0.3, 0.55, n1 * 0.45 + n2 * 0.65);
    r = lerp(r, lerp(mossA[0], mossB[0], n2) * grain, moss);
    g = lerp(g, lerp(mossA[1], mossB[1], n2) * grain, moss);
    b = lerp(b, lerp(mossA[2], mossB[2], n2) * grain, moss);
    // glowmoss: a few bright patches, each a handful of triangles, not a sprinkle
    const spark =
      flat *
      smoothstep(0.8, 0.84, noise(x / 15 + 80, z / 15 + 33)) *
      smoothstep(0.35, 0.6, noise(x / 5 + 3, z / 5 + 90));
    r = lerp(r, glow[0], spark);
    g = lerp(g, glow[1], spark);
    b = lerp(b, glow[2], spark);
    const far = smoothstep(
      120,
      320,
      Math.min(Math.max(minX - x, x - maxX, 0) + Math.max(minZ - z, z - maxZ, 0), 400),
    );
    r = lerp(r, haze[0], far * 0.8);
    g = lerp(g, haze[1], far * 0.8);
    b = lerp(b, haze[2], far * 0.8);
    if (river) {
      const wet = smoothstep(river.y + 5, river.y - 1, y);
      r = lerp(r, water[0], wet * 0.7);
      g = lerp(g, water[1], wet * 0.7);
      b = lerp(b, water[2], wet * 0.7);
    }
    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = r;
      colors[(i + k) * 3 + 1] = g;
      colors[(i + k) * 3 + 2] = b;
    }
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  return { geometry, heightAt };
}

/**
 * Verges: a bank from the outer foot of the road's wall down (or up) to the land, so the road
 * sits in the ground instead of standing over a trench. Skipped at open edges, junctions and
 * tunnels, and wherever another road is in the way.
 */
export function buildVerges(info: RoadInfo, terrain: Terrain, every = 2): BufferGeometry[] {
  const { track } = info;
  const out: BufferGeometry[] = [];
  for (const rb of track.ribbons) {
    for (const side of [-1, 1] as const) {
      const edges = side < 0 ? rb.edgeL : rb.edgeR;
      let rows: Float32Array[] = [];
      const flush = (): void => {
        if (rows.length > 1)
          out.push(painted(gridGeometry(rows), { c: C.moss, c2: C.mossBright, mottle: 0.12 }));
        rows = [];
      };
      const last = rb.closed ? rb.n : rb.n - 1;
      for (let row = 0; row <= last; row += every) {
        const i = row % rb.n;
        const i3 = i * 3;
        const e = rb.halfWidth[i]! + (side < 0 ? rb.shoulderL[i]! : rb.shoulderR[i]!) + VERGE_START;
        const at = (off: number, drop: number): [number, number, number] => {
          const d = side * (e + off);
          return [
            rb.pos[i3]! + rb.right[i3]! * d + rb.up[i3]! * drop,
            rb.pos[i3 + 1]! + rb.right[i3 + 1]! * d + rb.up[i3 + 1]! * drop,
            rb.pos[i3 + 2]! + rb.right[i3 + 2]! * d + rb.up[i3 + 2]! * drop,
          ];
        };
        const a = at(0, -0.08);
        const b = at(VERGE_REACH, 0);
        const blocked =
          edges[i] !== EDGE_WALL ||
          isTunnel(rb, i) ||
          roadClearance(track, b[0], b[1], b[2], 30, 30) < VERGE_REACH * 0.7 ||
          roadClearance(track, a[0], a[1], a[2], 30, 30) < 0.3;
        if (blocked) {
          flush();
          continue;
        }
        b[1] = terrain.heightAt(b[0], b[2]) - 0.3;
        // a low shoulder of earth a third of the way out keeps the bank from looking like a ramp
        const m: [number, number, number] = [
          lerp(a[0], b[0], 0.35),
          lerp(a[1], b[1], 0.2),
          lerp(a[2], b[2], 0.35),
        ];
        rows.push(Float32Array.from(side < 0 ? [...b, ...m, ...a] : [...a, ...m, ...b]));
      }
      flush();
    }
  }
  return out;
}

/** Height of the ground `offset` metres beyond the shoulder at a road place (verge, then land). */
export function groundBeside(terrain: Terrain, roadY: number, x: number, z: number, offset: number): number {
  const land = terrain.heightAt(x, z);
  const t = Math.min(1, Math.max(0, (offset - VERGE_START) / VERGE_REACH));
  // matches the verge's two slopes closely enough for plants that are sunk a little
  const bank =
    t < 0.35
      ? lerp(roadY - 0.08, lerp(roadY, land, 0.2), t / 0.35)
      : lerp(lerp(roadY, land, 0.2), land, (t - 0.35) / 0.65);
  return t >= 1 ? land : Math.max(bank, land);
}
