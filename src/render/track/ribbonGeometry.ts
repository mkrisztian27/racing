/**
 * Static track geometry generated from the ribbon samples: road, under-body, walls, neon strips,
 * kerbs, tunnels and glass tubes. Pure data (no Three.js) so it runs in Node tests.
 *
 * Every point is placed with the ribbon frame:  pos + right·d + up·h. Nothing here knows which
 * way world "up" is, so the same code builds a flat street and the inside of a ring.
 *
 * The simulation reads edge and surface codes from the NEAREST sample, so a gap, a wall opening
 * or a tunnel really begins half a step before its first flagged sample. The geometry is cut at
 * the same places: wherever two neighbouring samples differ, an extra cross-section is inserted
 * halfway between them, and every span takes its codes from the sample it is nearest to.
 */
import { EDGE_JUNCTION, EDGE_OPEN, EDGE_WALL, SURF_GAP, SURF_GLASS, SURF_LAUNCH, SURF_LOWGRAV, SURF_ROUGH, SURF_TUNNEL, type RibbonRuntime } from '@/core/track';
import { linear, neon, type ThemePalette } from '../core/palette';
import { cornerAhead } from '../surface/roadContext';
import { MeshBuilder, type V3 } from './meshBuilder';

export const WALL_HEIGHT = 1.1;
export const WALL_THICKNESS = 0.5;
/** Where traffic crosses the road the barrier drops to a striped kerb the hover-buses clear. */
export const LOW_WALL_HEIGHT = 0.4;
/** Thickness of the slab under the road: what you see of an elevated road from below. */
export const SLAB = 0.6;
export const TUNNEL_HEIGHT = 6.5;
/** The tunnel shell's vertex colour is the palette's tunnel colour times this (the wall shader recognises it). */
export const TUNNEL_SHADE = 1.5;
const GLASS_HEIGHT = 6.2;
/**
 * How far a tunnel portal stands out above and beside the opening, and how deep it is. The sides
 * stay within the footprint of the wall: a shortcut's mouth can be right beside the main road.
 */
const PORTAL_RIM = 1.5;
const PORTAL_SIDE = 0.7;
const PORTAL_DEPTH = 1.2;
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
 *
 * The quad's own coordinates always run u from p0 to p1 and v from p0 to p3, whichever way it
 * had to be wound. Walls, tunnel sides and strips pass (this station, next station, next station
 * higher, this station higher): u runs the way you race and v runs up the face, and the materials
 * rely on that (light that flows forward, glow at the top of a wall on the ring as on the flat).
 */
export function facing(b: MeshBuilder, p0: V3, p1: V3, p2: V3, p3: V3, n: V3, color: V3): void {
  if (dot3(cross3(sub3(p1, p0), sub3(p2, p0)), n) >= 0) b.quad(p0, p1, p2, p3, n, color);
  else b.quad(p3, p2, p1, p0, n, color, true);
}

/** Per-sample flags the track builder adds on top of the ribbon's own codes. */
export interface RibbonMarks {
  /** 1 where the left / right wall is lowered for crossing traffic. */
  lowL: Uint8Array;
  lowR: Uint8Array;
}

/**
 * Reads one ribbon as a list of cross-sections ("stations") and the spans between them.
 * Station k sits at row x(k): a whole number is a sample, x.5 is halfway to the next one.
 */
export class RibbonReader {
  /** Samples along the ribbon, counting the first one again at the end of a closed ribbon. */
  readonly rows: number;
  readonly stations: number[] = [];

  constructor(
    readonly rb: RibbonRuntime,
    readonly marks: RibbonMarks | null = null,
  ) {
    this.rows = rb.closed ? rb.n + 1 : rb.n;
    for (let row = 0; row < this.rows; row++) {
      this.stations.push(row);
      if (row < this.rows - 1 && this.signature(row) !== this.signature(row + 1)) this.stations.push(row + 0.5);
    }
  }

  get spans(): number {
    return this.stations.length - 1;
  }

  private signature(row: number): number {
    const i = row % this.rb.n;
    const { rb, marks } = this;
    return rb.surface[i]! | (rb.edgeL[i]! << 8) | (rb.edgeR[i]! << 12) | ((marks?.lowL[i] ?? 0) << 16) | ((marks?.lowR[i] ?? 0) << 17);
  }

  x(k: number): number {
    return this.stations[k]!;
  }

  /** Distance along the ribbon of station k, metres. */
  s(k: number): number {
    return this.stations[k]! * this.rb.step;
  }

  /** True when station k is a sample whose index is a multiple of `every` (for ribs, hoops, stripes). */
  onBeat(k: number, every: number): boolean {
    const x = this.stations[k]!;
    return Number.isInteger(x) && (x % this.rb.n) % every === 0;
  }

  private lerp(a: Float32Array, k: number, stride: number, offset: number): number {
    const x = this.stations[k]!;
    const i = Math.floor(x);
    const f = x - i;
    const v = a[(i % this.rb.n) * stride + offset]!;
    return f === 0 ? v : v + (a[((i + 1) % this.rb.n) * stride + offset]! - v) * f;
  }

  vec(a: Float32Array, k: number): [number, number, number] {
    return [this.lerp(a, k, 3, 0), this.lerp(a, k, 3, 1), this.lerp(a, k, 3, 2)];
  }

  /** pos + right·d + up·h + tan·along */
  point(k: number, d: number, h: number, along = 0): [number, number, number] {
    const { pos, right, up, tan } = this.rb;
    const p = this.vec(pos, k);
    const r = this.vec(right, k);
    const u = this.vec(up, k);
    const t = along === 0 ? ZERO : this.vec(tan, k);
    return [p[0] + r[0] * d + u[0] * h + t[0] * along, p[1] + r[1] * d + u[1] * h + t[1] * along, p[2] + r[2] * d + u[2] * h + t[2] * along];
  }

  halfWidth(k: number): number {
    return this.lerp(this.rb.halfWidth, k, 1, 0);
  }

  /** Distance from the centre line to the outer edge of the drivable surface; side -1 left, +1 right. */
  edge(k: number, side: -1 | 1): number {
    return this.halfWidth(k) + this.lerp(side < 0 ? this.rb.shoulderL : this.rb.shoulderR, k, 1, 0);
  }

  /** The sample that decides the codes of span k (station k to k+1): the one the span is nearest to. */
  sampleOf(k: number): number {
    const mid = (this.stations[k]! + this.stations[k + 1]!) / 2;
    return Math.floor(mid + 0.5 - 1e-6) % this.rb.n;
  }

  /** Span index with wrap-around on a closed ribbon; -1 past the end of an open one. */
  span(k: number): number {
    if (k >= 0 && k < this.spans) return k;
    if (!this.rb.closed) return -1;
    return (k + this.spans) % this.spans;
  }

  edgeKind(k: number, side: -1 | 1): number {
    const i = this.sampleOf(k);
    return side < 0 ? this.rb.edgeL[i]! : this.rb.edgeR[i]!;
  }

  surface(k: number): number {
    return this.rb.surface[this.sampleOf(k)]!;
  }

  /** No floor here: exactly where the simulation lets a kart fall. */
  isGap(k: number): boolean {
    return (this.surface(k) & SURF_GAP) !== 0;
  }

  /**
   * How strongly a corner is coming up at station k, -1 (left) .. 1 (right): the road shader
   * lights its chevrons with it. Blended between samples so it never steps.
   */
  cornerAhead(k: number): number {
    const x = this.stations[k]!;
    const i = Math.floor(x);
    const f = x - i;
    const a = cornerAhead(this.rb, i % this.rb.n);
    return f === 0 ? a : a + (cornerAhead(this.rb, (i + 1) % this.rb.n) - a) * f;
  }

  /** Height of the wall along span k: 0 where there is none (open edge, junction, gap, past the end). */
  wallHeight(k: number, side: -1 | 1): number {
    const j = this.span(k);
    if (j < 0 || this.isGap(j) || this.edgeKind(j, side) !== EDGE_WALL) return 0;
    const low = side < 0 ? this.marks?.lowL : this.marks?.lowR;
    return low?.[this.sampleOf(j)] ? LOW_WALL_HEIGHT : WALL_HEIGHT;
  }

  /** A roofed span: flagged as tunnel, with a floor, and with walls of its own on both sides. */
  isTunnel(k: number): boolean {
    const j = this.span(k);
    if (j < 0 || !(this.surface(j) & SURF_TUNNEL) || this.isGap(j)) return false;
    // where a shortcut is still merging with the main road a shell would stand across that road
    return this.edgeKind(j, -1) !== EDGE_JUNCTION && this.edgeKind(j, 1) !== EDGE_JUNCTION;
  }

  isGlass(k: number): boolean {
    const j = this.span(k);
    return j >= 0 && (this.surface(j) & SURF_GLASS) !== 0 && !this.isGap(j);
  }
}

const ZERO: V3 = [0, 0, 0];

/**
 * The road surface. Besides position and normal every vertex carries what the road shader draws
 * from, all of it read the way the rest of this file reads the ribbon, so paint, light and
 * warnings change exactly where walls, kerbs and roofs do:
 *
 *   uv    = (d: metres right of the centre line, s: metres along, half-width, edge line on the left 0/1)
 *   extra = (rough, low gravity, launch, edge line on the right 0/1)
 *   ctx   = (left shoulder width, right shoulder width, wall on the left 0/1, wall on the right 0/1)
 *   ctx2  = (corner ahead -1..1, roof: 0 none / 0.5 glass / 1 tunnel, open edge left 0/1, right 0/1)
 *
 * A wall lowered for cross-traffic counts as neither wall nor open edge: it has its own striped kerb.
 */
function addRoad(r: RibbonReader, out: MeshBuilder): void {
  const white: V3 = [1, 1, 1];
  for (let k = 0; k < r.spans; k++) {
    if (r.isGap(k)) continue;
    const surf = r.surface(k);
    // the glowing edge line stops where another road joins: nothing there to warn about
    const lineL = r.edgeKind(k, -1) === EDGE_JUNCTION ? 0 : 1;
    const lineR = r.edgeKind(k, 1) === EDGE_JUNCTION ? 0 : 1;
    const extra = [surf & SURF_ROUGH ? 1 : 0, surf & SURF_LOWGRAV ? 1 : 0, surf & SURF_LAUNCH ? 1 : 0, lineR];
    const wallL = r.wallHeight(k, -1) >= WALL_HEIGHT ? 1 : 0;
    const wallR = r.wallHeight(k, 1) >= WALL_HEIGHT ? 1 : 0;
    const openL = r.edgeKind(k, -1) === EDGE_OPEN ? 1 : 0;
    const openR = r.edgeKind(k, 1) === EDGE_OPEN ? 1 : 0;
    const roof = r.isTunnel(k) ? 1 : r.isGlass(k) ? 0.5 : 0;
    const first = out.vertexCount;
    // four vertices of its own per span, so surface codes change crisply instead of blending
    for (const q of [k, k + 1]) {
      const up = r.vec(r.rb.up, q);
      const hw = r.halfWidth(q);
      const dl = -r.edge(q, -1);
      const dr = r.edge(q, 1);
      const ctx = [-dl - hw, dr - hw, wallL, wallR];
      const ctx2 = [r.cornerAhead(q), roof, openL, openR];
      out.vertex(r.point(q, dl, 0), up, white, [dl, r.s(q), hw, lineL], extra);
      out.context(ctx, ctx2);
      out.vertex(r.point(q, dr, 0), up, white, [dr, r.s(q), hw, lineL], extra);
      out.context(ctx, ctx2);
    }
    // left, right, next-left, next-right: counter-clockwise seen from above (from +up)
    out.triangle(first, first + 1, first + 3);
    out.triangle(first, first + 3, first + 2);
  }
}

function addEdges(r: RibbonReader, pal: ThemePalette, out: RibbonBuilders): void {
  const { rb } = r;
  const wall = linear(pal.wall);
  const body = linear(pal.body);
  const kerbA = linear(pal.kerb, NEON_GAIN);
  // just under the bloom threshold: the coloured stripes glow, the white ones only mark
  const kerbB = linear(pal.line, 0.95);
  for (let k = 0; k < r.spans; k++) {
    if (r.isGap(k)) continue;
    const next = k + 1;
    const up0 = r.vec(rb.up, k);
    const right0 = r.vec(rb.right, k);
    const stripe = Math.floor(r.x(k) / 2) % 2 === 0;
    const outer: [number, number] = [0, 0];
    for (const side of [-1, 1] as const) {
      const kind = r.edgeKind(k, side);
      const e0 = side * r.edge(k, side);
      const e1 = side * r.edge(next, side);
      const outward: V3 = side < 0 ? neg3(right0) : right0;
      const inward = neg3(outward);
      let o0 = e0;
      let o1 = e1;
      if (kind === EDGE_WALL) {
        o0 = e0 + side * WALL_THICKNESS;
        o1 = e1 + side * WALL_THICKNESS;
        const H = r.wallHeight(k, side);
        const low = H < WALL_HEIGHT;
        // a lowered wall wears the warning stripes of a kerb: something crosses here
        const glow = low ? (stripe ? kerbA : kerbB) : neon(side < 0 ? pal.glowL : pal.glowR);
        // The neon cap wraps a little way down both faces, so the glow shows from the low chase
        // camera and turns far-away stretches of track into bright ribbons.
        const lipIn = H - 0.22;
        const lipOut = H - (low ? 0.22 : 0.32);
        facing(out.body, r.point(k, e0, 0), r.point(next, e1, 0), r.point(next, e1, lipIn), r.point(k, e0, lipIn), inward, wall);
        facing(out.neon, r.point(k, e0, lipIn), r.point(next, e1, lipIn), r.point(next, e1, H), r.point(k, e0, H), inward, glow);
        facing(out.neon, r.point(k, e0, H), r.point(next, e1, H), r.point(next, o1, H), r.point(k, o0, H), up0, glow);
        facing(out.neon, r.point(k, o0, lipOut), r.point(next, o1, lipOut), r.point(next, o1, H), r.point(k, o0, H), outward, glow);
        facing(out.body, r.point(k, o0, -SLAB), r.point(next, o1, -SLAB), r.point(next, o1, lipOut), r.point(k, o0, lipOut), outward, wall);
        // close the wall where it starts, stops or steps down, so it never shows a hollow end
        if (r.wallHeight(k - 1, side) < H) facing(out.body, r.point(k, e0, 0), r.point(k, o0, 0), r.point(k, o0, H), r.point(k, e0, H), neg3(r.vec(rb.tan, k)), wall);
        if (r.wallHeight(next, side) < H) facing(out.body, r.point(next, e1, 0), r.point(next, o1, 0), r.point(next, o1, H), r.point(next, e1, H), r.vec(rb.tan, next), wall);
      } else if (kind === EDGE_OPEN) {
        // a raised, striped, glowing kerb: the edge you can fall off must be impossible to miss
        const c = stripe ? kerbA : kerbB;
        const k0 = e0 - side * 0.55;
        const k1 = e1 - side * 0.55;
        facing(out.neon, r.point(k, k0, 0.16), r.point(next, k1, 0.16), r.point(next, e1, 0.16), r.point(k, e0, 0.16), up0, c);
        facing(out.neon, r.point(k, k0 - side * 0.2, 0), r.point(next, k1 - side * 0.2, 0), r.point(next, k1, 0.16), r.point(k, k0, 0.16), up0, c);
        facing(out.body, r.point(k, e0, 0.16), r.point(next, e1, 0.16), r.point(next, e1, -SLAB), r.point(k, e0, -SLAB), outward, body);
      }
      // nothing at a junction: the other ribbon's surface carries on from here
      outer[side < 0 ? 0 : 1] = o0;
      if (side > 0) {
        // underside, spanning both outer edges
        const l0 = outer[0];
        const l1 = -r.edge(next, -1) - (r.edgeKind(k, -1) === EDGE_WALL ? WALL_THICKNESS : 0);
        facing(out.body, r.point(k, l0, -SLAB), r.point(next, l1, -SLAB), r.point(next, o1, -SLAB), r.point(k, o0, -SLAB), neg3(up0), body);
      }
    }
    // the cut ends of the slab at a gap: the lip you take off from and the face you land beyond
    for (const [q, other, sign] of [[k, k - 1, -1], [next, next, 1]] as const) {
      const j = r.span(other);
      if (j < 0 || !r.isGap(j)) continue;
      const t = r.vec(rb.tan, q);
      const l = -r.edge(q, -1) - (r.edgeKind(k, -1) === EDGE_WALL ? WALL_THICKNESS : 0);
      const rr = r.edge(q, 1) + (r.edgeKind(k, 1) === EDGE_WALL ? WALL_THICKNESS : 0);
      facing(out.body, r.point(q, l, -SLAB), r.point(q, rr, -SLAB), r.point(q, rr, 0), r.point(q, l, 0), sign < 0 ? neg3(t) : t, body);
      // a bright line across the very edge of the road
      facing(out.neon, r.point(q, l, 0.02, -sign * 0.45), r.point(q, rr, 0.02, -sign * 0.45), r.point(q, rr, 0.02), r.point(q, l, 0.02), up0, kerbA);
    }
  }
}

/** A box in the cross-section frame of station k: d across, h up, metres along the track. */
function stationBox(b: MeshBuilder, r: RibbonReader, k: number, d0: number, d1: number, h0: number, h1: number, a0: number, a1: number, color: V3): void {
  const right = r.vec(r.rb.right, k);
  const up = r.vec(r.rb.up, k);
  const tan = r.vec(r.rb.tan, k);
  const P = (d: number, h: number, a: number) => r.point(k, d, h, a);
  facing(b, P(d0, h0, a0), P(d0, h0, a1), P(d0, h1, a1), P(d0, h1, a0), d0 < d1 ? neg3(right) : right, color);
  facing(b, P(d1, h0, a0), P(d1, h0, a1), P(d1, h1, a1), P(d1, h1, a0), d0 < d1 ? right : neg3(right), color);
  facing(b, P(d0, h0, a0), P(d1, h0, a0), P(d1, h0, a1), P(d0, h0, a1), neg3(up), color);
  facing(b, P(d0, h1, a0), P(d1, h1, a0), P(d1, h1, a1), P(d0, h1, a1), up, color);
  facing(b, P(d0, h0, a0), P(d1, h0, a0), P(d1, h1, a0), P(d0, h1, a0), a0 < a1 ? neg3(tan) : tan, color);
  facing(b, P(d0, h0, a1), P(d1, h0, a1), P(d1, h1, a1), P(d0, h1, a1), a0 < a1 ? tan : neg3(tan), color);
}

/**
 * A portal around a tunnel mouth at station k: two pylons and a lintel with a neon outline, so a
 * tunnel reads as a doorway from far off instead of a box whose walls simply begin.
 * `into` is +1 when the tunnel lies ahead of the station, -1 when it lies behind.
 */
function addPortal(r: RibbonReader, k: number, into: 1 | -1, pal: ThemePalette, out: RibbonBuilders): void {
  const frame = linear(pal.body, 1.7);
  const eL = r.edge(k, -1);
  const eR = r.edge(k, 1);
  const H = TUNNEL_HEIGHT;
  const a0 = -0.15 * into;
  const a1 = PORTAL_DEPTH * into;
  stationBox(out.body, r, k, -eL - PORTAL_SIDE, -eL, -SLAB, H + PORTAL_RIM, a0, a1, frame);
  stationBox(out.body, r, k, eR, eR + PORTAL_SIDE, -SLAB, H + PORTAL_RIM, a0, a1, frame);
  stationBox(out.body, r, k, -eL, eR, H, H + PORTAL_RIM, a0, a1, frame);
  // the outline sits just proud of the face that looks at oncoming traffic
  const face = a0 - 0.05 * into;
  const n = r.vec(r.rb.tan, k);
  const normal = into > 0 ? neg3(n) : n;
  const strip = (d0: number, d1: number, h0: number, h1: number, color: V3): void => facing(out.neon, r.point(k, d0, h0, face), r.point(k, d1, h0, face), r.point(k, d1, h1, face), r.point(k, d0, h1, face), normal, color);
  const glowL = neon(pal.glowL);
  const glowR = neon(pal.glowR);
  strip(-eL - 0.45, -eL, 0, H + 0.45, glowL);
  strip(eR, eR + 0.45, 0, H + 0.45, glowR);
  strip(-eL, 0, H, H + 0.45, glowL);
  strip(0, eR, H, H + 0.45, glowR);
}

function addTunnel(r: RibbonReader, pal: ThemePalette, out: RibbonBuilders): void {
  const { rb } = r;
  const shell = linear(pal.tunnel, TUNNEL_SHADE);
  const rib = linear(pal.line, 1.2);
  for (let k = 0; k < r.spans; k++) {
    if (!r.isTunnel(k)) continue;
    const next = k + 1;
    const up0 = r.vec(rb.up, k);
    const right0 = r.vec(rb.right, k);
    const down = neg3(up0);
    const l0 = -r.edge(k, -1);
    const l1 = -r.edge(next, -1);
    const r0 = r.edge(k, 1);
    const r1 = r.edge(next, 1);
    const H = TUNNEL_HEIGHT;
    const baseL = r.wallHeight(k, -1);
    const baseR = r.wallHeight(k, 1);
    facing(out.body, r.point(k, l0, baseL), r.point(next, l1, baseL), r.point(next, l1, H), r.point(k, l0, H), right0, shell);
    facing(out.body, r.point(k, r0, baseR), r.point(next, r1, baseR), r.point(next, r1, H), r.point(k, r0, H), neg3(right0), shell);
    facing(out.body, r.point(k, l0, H), r.point(next, l1, H), r.point(next, r1, H), r.point(k, r0, H), down, shell);
    // two light strips along the ceiling
    const hw0 = r.halfWidth(k) * 0.5;
    const hw1 = r.halfWidth(next) * 0.5;
    for (const side of [-1, 1] as const) {
      const c = neon(side < 0 ? pal.glowL : pal.glowR);
      facing(out.neon, r.point(k, side * hw0 - 0.3, H - 0.06), r.point(next, side * hw1 - 0.3, H - 0.06), r.point(next, side * hw1 + 0.3, H - 0.06), r.point(k, side * hw0 + 0.3, H - 0.06), down, c);
    }
    // a glowing rib every 8 m
    if (r.onBeat(k, 4)) {
      const w = 0.4;
      const inset = 0.08;
      facing(out.neon, r.point(k, l0 + inset, 0), r.point(k, l0 + inset, 0, w), r.point(k, l0 + inset, H - inset, w), r.point(k, l0 + inset, H - inset), right0, rib);
      facing(out.neon, r.point(k, r0 - inset, 0), r.point(k, r0 - inset, 0, w), r.point(k, r0 - inset, H - inset, w), r.point(k, r0 - inset, H - inset), neg3(right0), rib);
      facing(out.neon, r.point(k, l0 + inset, H - inset), r.point(k, l0 + inset, H - inset, w), r.point(k, r0 - inset, H - inset, w), r.point(k, r0 - inset, H - inset), down, rib);
    }
    if (!r.isTunnel(k - 1)) addPortal(r, k, 1, pal, out);
    if (!r.isTunnel(next)) addPortal(r, next, -1, pal, out);
  }
}

function addGlass(r: RibbonReader, pal: ThemePalette, out: RibbonBuilders): void {
  const { rb } = r;
  const tint = linear(pal.glass);
  const hoop = linear(pal.glass, NEON_GAIN);
  const collar = linear(pal.body, 1.7);
  const arch = (k: number, f: number, scale: number, along = 0): [number, number, number] => {
    const phi = (f / GLASS_FACETS) * Math.PI;
    const l = -(r.edge(k, -1) + WALL_THICKNESS);
    const rr = r.edge(k, 1) + WALL_THICKNESS;
    const centre = (l + rr) / 2;
    const half = ((rr - l) / 2) * scale;
    return r.point(k, centre - Math.cos(phi) * half, Math.sin(phi) * GLASS_HEIGHT * scale + WALL_HEIGHT * 0.5, along);
  };
  /** A band around the tube at station k, `length` metres along (negative = backwards). */
  const band = (b: MeshBuilder, k: number, scale: number, length: number, color: V3): void => {
    const up = r.vec(rb.up, k);
    const right = r.vec(rb.right, k);
    for (let f = 0; f < GLASS_FACETS; f++) {
      const phi = ((f + 0.5) / GLASS_FACETS) * Math.PI;
      const c = -Math.cos(phi);
      const s = Math.sin(phi);
      const n: V3 = [right[0] * c + up[0] * s, right[1] * c + up[1] * s, right[2] * c + up[2] * s];
      facing(b, arch(k, f, scale), arch(k, f, scale, length), arch(k, f + 1, scale, length), arch(k, f + 1, scale), n, color);
    }
  };
  for (let k = 0; k < r.spans; k++) {
    if (!r.isGlass(k)) continue;
    const next = k + 1;
    const up0 = r.vec(rb.up, k);
    const right0 = r.vec(rb.right, k);
    for (let f = 0; f < GLASS_FACETS; f++) {
      const phi = ((f + 0.5) / GLASS_FACETS) * Math.PI;
      const c = -Math.cos(phi);
      const s = Math.sin(phi);
      const n: V3 = [right0[0] * c + up0[0] * s, right0[1] * c + up0[1] * s, right0[2] * c + up0[2] * s];
      facing(out.glass, arch(k, f, 1), arch(next, f, 1), arch(next, f + 1, 1), arch(k, f + 1, 1), n, tint);
    }
    if (r.onBeat(k, 5)) band(out.neon, k, 0.985, 0.3, hoop);
    // end collars: a solid ring with a bright rim where the tube begins and ends
    for (const [q, into, open] of [[k, 1, !r.isGlass(k - 1)], [next, -1, !r.isGlass(next)]] as const) {
      if (!open) continue;
      band(out.body, q, 1.03, 1.0 * into, collar);
      band(out.neon, q, 1.045, 0.35 * into, hoop);
      band(out.neon, q, 0.97, 0.35 * into, hoop);
    }
  }
}

/** Adds everything that follows one ribbon to the builders. */
export function addRibbon(rb: RibbonRuntime, pal: ThemePalette, out: RibbonBuilders, marks: RibbonMarks | null = null): void {
  const reader = new RibbonReader(rb, marks);
  addRoad(reader, out.road);
  addEdges(reader, pal, out);
  addTunnel(reader, pal, out);
  addGlass(reader, pal, out);
}
