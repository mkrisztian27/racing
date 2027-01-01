/**
 * Two extra vertex attributes for the road mesh, computed from the ribbon: where the walls and the
 * open edges are, how wide the shoulders are, whether a corner is coming and whether there is a
 * roof. The road shader works without them (it then assumes walls on both sides and no corners).
 *
 * The layout follows the road mesh of track/ribbonGeometry.ts: two vertices per sample row (left
 * edge, right edge), closed ribbons repeating row 0 at the end. Pure data, runs in Node.
 */
import { EDGE_OPEN, EDGE_WALL, SURF_GLASS, SURF_TUNNEL, type RibbonRuntime } from '@/core/track';

export interface RoadContext {
  /** 4 floats per vertex: left shoulder, right shoulder, wall left, wall right. */
  ctx: Float32Array;
  /** 4 floats per vertex: corner ahead (-1..1, positive = right), roof (0, 0.5 glass, 1 tunnel), open left, open right. */
  ctx2: Float32Array;
  vertices: number;
}

/** The corner warning looks this far ahead, in metres. */
export const CORNER_LOOK_FROM = 6;
export const CORNER_LOOK_TO = 46;
/** Curvature (1/m) at which the warning is at full strength: a 25 m radius. */
export const CORNER_FULL = 0.04;

export function roadRows(rb: RibbonRuntime): number {
  return rb.closed ? rb.n + 1 : rb.n;
}

/** Mean signed curvature over the look-ahead window, scaled to -1..1. */
export function cornerAhead(rb: RibbonRuntime, sample: number): number {
  const i0 = Math.round(CORNER_LOOK_FROM / rb.step);
  const i1 = Math.max(i0, Math.round(CORNER_LOOK_TO / rb.step));
  let sum = 0;
  let count = 0;
  for (let k = i0; k <= i1; k++) {
    let j = sample + k;
    if (rb.closed) j %= rb.n;
    else if (j > rb.n - 1) break;
    sum += rb.curvature[j] ?? 0;
    count++;
  }
  if (count === 0) return 0;
  return Math.min(1, Math.max(-1, sum / count / CORNER_FULL));
}

export function buildRoadContext(ribbons: readonly RibbonRuntime[]): RoadContext {
  let vertices = 0;
  for (const rb of ribbons) vertices += roadRows(rb) * 2;
  const ctx = new Float32Array(vertices * 4);
  const ctx2 = new Float32Array(vertices * 4);
  let o = 0;
  for (const rb of ribbons) {
    const rows = roadRows(rb);
    for (let row = 0; row < rows; row++) {
      const i = row % rb.n;
      const surf = rb.surface[i]!;
      const roof = surf & SURF_TUNNEL ? 1 : surf & SURF_GLASS ? 0.5 : 0;
      const turn = cornerAhead(rb, i);
      for (let v = 0; v < 2; v++) {
        ctx[o] = rb.shoulderL[i]!;
        ctx[o + 1] = rb.shoulderR[i]!;
        ctx[o + 2] = rb.edgeL[i] === EDGE_WALL ? 1 : 0;
        ctx[o + 3] = rb.edgeR[i] === EDGE_WALL ? 1 : 0;
        ctx2[o] = turn;
        ctx2[o + 1] = roof;
        ctx2[o + 2] = rb.edgeL[i] === EDGE_OPEN ? 1 : 0;
        ctx2[o + 3] = rb.edgeR[i] === EDGE_OPEN ? 1 : 0;
        o += 4;
      }
    }
  }
  return { ctx, ctx2, vertices };
}
