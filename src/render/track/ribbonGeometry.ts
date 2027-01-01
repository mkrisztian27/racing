/**
 * Static track geometry generated from the ribbon samples: road, under-body, walls, neon strips,
 * kerbs, tunnels and glass tubes. Pure data (no Three.js) so it runs in Node tests.
 *
 * Every point is placed with the ribbon frame:  pos + right·d + up·h. Nothing here knows which
 * way world "up" is, so the same code builds a flat street and the inside of a ring.
 */
import { EDGE_OPEN, EDGE_WALL, SURF_GAP, SURF_GLASS, SURF_LAUNCH, SURF_LOWGRAV, SURF_ROUGH, SURF_TUNNEL, type RibbonRuntime } from '@/core/track';
import { linear, type ThemePalette } from '../core/palette';
import { MeshBuilder, type V3 } from './meshBuilder';

export const WALL_HEIGHT = 1.1;
export const WALL_THICKNESS = 0.5;
/** Thickness of the slab under the road: what you see of an elevated road from below. */
export const SLAB = 0.6;
export const TUNNEL_HEIGHT = 6.5;
const GLASS_HEIGHT = 6.2;
const GLASS_FACETS = 8;
/** Neon is drawn unlit and brighter than 1 so it clips to a saturated colour and feeds the bloom. */
export const NEON_GAIN = 1.7;

export interface RibbonBuilders {
  road: MeshBuilder;
  body: MeshBuilder;
  neon: MeshBuilder;
  glass: MeshBuilder;
}

export function sub3(a: V3, b: V3): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function cross3(a: V3, b: V3): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function dot3(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function neg3(a: V3): [number, number, number] {
  return [-a[0], -a[1], -a[2]];
}

/**
 * A quad facing `n`, whatever order the corners come in: double-sided lit materials flip the
 * normal on back faces, so the winding has to agree with the normal we store.
 */
export function facing(b: MeshBuilder, p0: V3, p1: V3, p2: V3, p3: V3, n: V3, color: V3): void {
  if (dot3(cross3(sub3(p1, p0), sub3(p2, p0)), n) >= 0) b.quad(p0, p1, p2, p3, n, color);
  else b.quad(p3, p2, p1, p0, n, color);
}

/** Reads one ribbon's frame arrays. Rows past n wrap (closed ribbons repeat row 0 at the end). */
export class RibbonReader {
  readonly rows: number;

  constructor(readonly rb: RibbonRuntime) {
    this.rows = rb.closed ? rb.n + 1 : rb.n;
  }

  sample(row: number): number {
    return row % this.rb.n;
  }

  vec(a: Float32Array, row: number): [number, number, number] {
    const i = this.sample(row) * 3;
    return [a[i]!, a[i + 1]!, a[i + 2]!];
  }

  /** pos + right·d + up·h + tan·along */
  point(row: number, d: number, h: number, along = 0): [number, number, number] {
    const i = this.sample(row) * 3;
    const { pos, right, up, tan } = this.rb;
    return [
      pos[i]! + right[i]! * d + up[i]! * h + tan[i]! * along,
      pos[i + 1]! + right[i + 1]! * d + up[i + 1]! * h + tan[i + 1]! * along,
      pos[i + 2]! + right[i + 2]! * d + up[i + 2]! * h + tan[i + 2]! * along,
    ];
  }

  /** Distance from the centre line to the outer edge of the drivable surface; side -1 left, +1 right. */
  edge(row: number, side: -1 | 1): number {
    const i = this.sample(row);
    return this.rb.halfWidth[i]! + (side < 0 ? this.rb.shoulderL[i]! : this.rb.shoulderR[i]!);
  }

  edgeKind(row: number, side: -1 | 1): number {
    const i = this.sample(row);
    return side < 0 ? this.rb.edgeL[i]! : this.rb.edgeR[i]!;
  }

  surface(row: number): number {
    return this.rb.surface[this.sample(row)]!;
  }

  /** A segment has no floor when both of its ends are flagged as gap. */
  isGap(row: number): boolean {
    return (this.surface(row) & SURF_GAP) !== 0 && (this.surface(row + 1) & SURF_GAP) !== 0;
  }
}

function addRoad(r: RibbonReader, out: MeshBuilder): void {
  const { rb } = r;
  const first = out.vertexCount;
  for (let row = 0; row < r.rows; row++) {
    const i = r.sample(row);
    const hw = rb.halfWidth[i]!;
    const s = row * rb.step;
    const surf = rb.surface[i]!;
    const extra = [surf & SURF_ROUGH ? 1 : 0, surf & SURF_LOWGRAV ? 1 : 0, surf & SURF_LAUNCH ? 1 : 0, 0];
    const up = r.vec(rb.up, row);
    const dl = -r.edge(row, -1);
    const dr = r.edge(row, 1);
    out.vertex(r.point(row, dl, 0), up, [1, 1, 1], [dl, s, hw, 0], extra);
    out.vertex(r.point(row, dr, 0), up, [1, 1, 1], [dr, s, hw, 0], extra);
  }
  for (let row = 0; row < r.rows - 1; row++) {
    if (r.isGap(row)) continue;
    const a = first + row * 2;
    // left, right, next-left, next-right: counter-clockwise seen from above (from +up)
    out.triangle(a, a + 1, a + 3);
    out.triangle(a, a + 3, a + 2);
  }
}

function addEdges(r: RibbonReader, pal: ThemePalette, out: RibbonBuilders): void {
  const { rb } = r;
  const wall = linear(pal.wall);
  const body = linear(pal.body);
  const kerbA = linear(pal.kerb, NEON_GAIN);
  const kerbB = linear(pal.line, 1.1);
  for (let row = 0; row < r.rows - 1; row++) {
    if (r.isGap(row)) continue;
    const next = row + 1;
    const up0 = r.vec(rb.up, row);
    const right0 = r.vec(rb.right, row);
    const outer: [number, number] = [0, 0];
    for (const side of [-1, 1] as const) {
      const kind = r.edgeKind(row, side);
      const e0 = side * r.edge(row, side);
      const e1 = side * r.edge(next, side);
      const outward: V3 = side < 0 ? neg3(right0) : right0;
      const inward = neg3(outward);
      let o0 = e0;
      let o1 = e1;
      if (kind === EDGE_WALL) {
        o0 = e0 + side * WALL_THICKNESS;
        o1 = e1 + side * WALL_THICKNESS;
        const glow = linear(side < 0 ? pal.glowL : pal.glowR, NEON_GAIN);
        // The neon cap wraps a little way down both faces, so the glow shows from the low chase
        // camera and turns far-away stretches of track into bright ribbons.
        const lipIn = WALL_HEIGHT - 0.22;
        const lipOut = WALL_HEIGHT - 0.32;
        facing(out.body, r.point(row, e0, 0), r.point(next, e1, 0), r.point(next, e1, lipIn), r.point(row, e0, lipIn), inward, wall);
        facing(out.neon, r.point(row, e0, lipIn), r.point(next, e1, lipIn), r.point(next, e1, WALL_HEIGHT), r.point(row, e0, WALL_HEIGHT), inward, glow);
        facing(out.neon, r.point(row, e0, WALL_HEIGHT), r.point(next, e1, WALL_HEIGHT), r.point(next, o1, WALL_HEIGHT), r.point(row, o0, WALL_HEIGHT), up0, glow);
        facing(out.neon, r.point(row, o0, WALL_HEIGHT), r.point(next, o1, WALL_HEIGHT), r.point(next, o1, lipOut), r.point(row, o0, lipOut), outward, glow);
        facing(out.body, r.point(row, o0, lipOut), r.point(next, o1, lipOut), r.point(next, o1, -SLAB), r.point(row, o0, -SLAB), outward, wall);
        // close the wall where it starts or stops, so it never shows a hollow end
        const tan0 = r.vec(rb.tan, row);
        const prevIsWall = rb.closed || row > 0 ? r.edgeKind((row - 1 + rb.n) % rb.n, side) === EDGE_WALL && !r.isGap((row - 1 + rb.n) % rb.n) : false;
        const nextIsWall = rb.closed || next < r.rows - 1 ? r.edgeKind(next, side) === EDGE_WALL && !r.isGap(next) : false;
        if (!prevIsWall) facing(out.body, r.point(row, e0, 0), r.point(row, o0, 0), r.point(row, o0, WALL_HEIGHT), r.point(row, e0, WALL_HEIGHT), neg3(tan0), wall);
        if (!nextIsWall) facing(out.body, r.point(next, e1, 0), r.point(next, o1, 0), r.point(next, o1, WALL_HEIGHT), r.point(next, e1, WALL_HEIGHT), r.vec(rb.tan, next), wall);
      } else {
        if (kind === EDGE_OPEN) {
          // a raised, striped, glowing kerb: the edge you can fall off must be impossible to miss
          const c = Math.floor(row / 2) % 2 === 0 ? kerbA : kerbB;
          const k0 = e0 - side * 0.55;
          const k1 = e1 - side * 0.55;
          facing(out.neon, r.point(row, k0, 0.16), r.point(next, k1, 0.16), r.point(next, e1, 0.16), r.point(row, e0, 0.16), up0, c);
          facing(out.neon, r.point(row, k0 - side * 0.2, 0), r.point(next, k1 - side * 0.2, 0), r.point(next, k1, 0.16), r.point(row, k0, 0.16), up0, c);
        }
        // nothing at a junction: the other ribbon's surface carries on from here
        if (kind === EDGE_OPEN) facing(out.body, r.point(row, e0, 0.16), r.point(next, e1, 0.16), r.point(next, e1, -SLAB), r.point(row, e0, -SLAB), outward, body);
      }
      outer[side < 0 ? 0 : 1] = o0;
      if (side > 0) {
        // underside, spanning both outer edges
        const l0 = outer[0];
        const l1 = -r.edge(next, -1) - (r.edgeKind(row, -1) === EDGE_WALL ? WALL_THICKNESS : 0);
        facing(out.body, r.point(row, l0, -SLAB), r.point(next, l1, -SLAB), r.point(next, o1, -SLAB), r.point(row, o0, -SLAB), neg3(up0), body);
      }
    }
  }
}

function addTunnel(r: RibbonReader, pal: ThemePalette, out: RibbonBuilders): void {
  const { rb } = r;
  const shell = linear(pal.tunnel);
  const rib = linear(pal.line, 1.2);
  for (let row = 0; row < r.rows - 1; row++) {
    if (!(r.surface(row) & SURF_TUNNEL)) continue;
    const next = row + 1;
    const up0 = r.vec(rb.up, row);
    const right0 = r.vec(rb.right, row);
    const down = neg3(up0);
    const l0 = -r.edge(row, -1);
    const l1 = -r.edge(next, -1);
    const r0 = r.edge(row, 1);
    const r1 = r.edge(next, 1);
    const H = TUNNEL_HEIGHT;
    const baseL = r.edgeKind(row, -1) === EDGE_WALL ? WALL_HEIGHT : 0;
    const baseR = r.edgeKind(row, 1) === EDGE_WALL ? WALL_HEIGHT : 0;
    facing(out.body, r.point(row, l0, baseL), r.point(next, l1, baseL), r.point(next, l1, H), r.point(row, l0, H), right0, shell);
    facing(out.body, r.point(row, r0, baseR), r.point(next, r1, baseR), r.point(next, r1, H), r.point(row, r0, H), neg3(right0), shell);
    facing(out.body, r.point(row, l0, H), r.point(next, l1, H), r.point(next, r1, H), r.point(row, r0, H), down, shell);
    // two light strips along the ceiling
    const hw0 = rb.halfWidth[r.sample(row)]! * 0.5;
    const hw1 = rb.halfWidth[r.sample(next)]! * 0.5;
    for (const side of [-1, 1] as const) {
      const c = linear(side < 0 ? pal.glowL : pal.glowR, NEON_GAIN);
      facing(out.neon, r.point(row, side * hw0 - 0.3, H - 0.06), r.point(next, side * hw1 - 0.3, H - 0.06), r.point(next, side * hw1 + 0.3, H - 0.06), r.point(row, side * hw0 + 0.3, H - 0.06), down, c);
    }
    // a glowing rib every 8 m
    if (r.sample(row) % 4 === 0) {
      const w = 0.4;
      const inset = 0.08;
      facing(out.neon, r.point(row, l0 + inset, 0), r.point(row, l0 + inset, 0, w), r.point(row, l0 + inset, H - inset, w), r.point(row, l0 + inset, H - inset), right0, rib);
      facing(out.neon, r.point(row, r0 - inset, 0), r.point(row, r0 - inset, 0, w), r.point(row, r0 - inset, H - inset, w), r.point(row, r0 - inset, H - inset), neg3(right0), rib);
      facing(out.neon, r.point(row, l0 + inset, H - inset), r.point(row, l0 + inset, H - inset, w), r.point(row, r0 - inset, H - inset, w), r.point(row, r0 - inset, H - inset), down, rib);
    }
  }
}

function addGlass(r: RibbonReader, pal: ThemePalette, out: RibbonBuilders): void {
  const { rb } = r;
  const tint = linear(pal.glass);
  const hoop = linear(pal.glass, NEON_GAIN);
  const arch = (row: number, k: number, scale: number, along = 0): [number, number, number] => {
    const phi = (k / GLASS_FACETS) * Math.PI;
    const l = -(r.edge(row, -1) + WALL_THICKNESS);
    const rr = r.edge(row, 1) + WALL_THICKNESS;
    const centre = (l + rr) / 2;
    const half = ((rr - l) / 2) * scale;
    return r.point(row, centre - Math.cos(phi) * half, Math.sin(phi) * GLASS_HEIGHT * scale + WALL_HEIGHT * 0.5, along);
  };
  for (let row = 0; row < r.rows - 1; row++) {
    if (!(r.surface(row) & SURF_GLASS)) continue;
    const next = row + 1;
    const up0 = r.vec(rb.up, row);
    const right0 = r.vec(rb.right, row);
    for (let k = 0; k < GLASS_FACETS; k++) {
      const phi = ((k + 0.5) / GLASS_FACETS) * Math.PI;
      const c = -Math.cos(phi);
      const s = Math.sin(phi);
      const n: V3 = [right0[0] * c + up0[0] * s, right0[1] * c + up0[1] * s, right0[2] * c + up0[2] * s];
      facing(out.glass, arch(row, k, 1), arch(next, k, 1), arch(next, k + 1, 1), arch(row, k + 1, 1), n, tint);
      if (r.sample(row) % 5 === 0) facing(out.neon, arch(row, k, 0.985), arch(row, k, 0.985, 0.3), arch(row, k + 1, 0.985, 0.3), arch(row, k + 1, 0.985), neg3(n), hoop);
    }
  }
}

/** Adds everything that follows one ribbon to the builders. */
export function addRibbon(rb: RibbonRuntime, pal: ThemePalette, out: RibbonBuilders): void {
  const reader = new RibbonReader(rb);
  addRoad(reader, out.road);
  addEdges(reader, pal, out);
  addTunnel(reader, pal, out);
  addGlass(reader, pal, out);
}
