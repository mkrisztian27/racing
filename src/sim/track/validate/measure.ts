/**
 * Measurements of a built track: height, grade and bank along a ribbon, its corners, and the summary
 * that authors read. Everything is taken in the local frame.
 */
import { makeTrackPos, SURF_GAP, type RibbonDef, type RibbonRuntime, type TrackRuntime } from '@/core/track';
import { DEG, smoothstep, vec3, wrap } from '@/core/math';
import {
  TRACK_LIMITS,
  radiusClass,
  round,
  type BranchStats,
  type CornerStats,
  type TrackStats,
} from './limits';

function ribbonDef(track: TrackRuntime, ribbon: number): RibbonDef {
  return ribbon === 0 ? track.def.main : ((track.def.branches ?? [])[ribbon - 1] as RibbonDef);
}

/** Curvature averaged over three samples, so one noisy sample does not make a corner. */
export function smoothCurvature(rb: RibbonRuntime): Float32Array {
  const { n, closed, curvature: k } = rb;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = closed ? (i - 1 + n) % n : Math.max(i - 1, 0);
    const b = closed ? (i + 1) % n : Math.min(i + 1, n - 1);
    out[i] = (k[a]! + k[i]! + k[b]!) / 3;
  }
  return out;
}

/**
 * The authors' up hints at every sample. The runtime keeps only the finished frames, so this finds
 * each control point along the ribbon and blends the hints between them the way the builder does.
 */
function upHints(rb: RibbonRuntime, def: RibbonDef): Float32Array {
  const { n, pos } = rb;
  const out = new Float32Array(n * 3);
  const pts = def.points;
  if (!pts.some((p) => p.up !== undefined)) {
    for (let i = 0; i < n; i++) out[i * 3 + 1] = 1;
    return out;
  }
  const ups: number[][] = [];
  const at: number[] = [];
  let cur = [0, 1, 0];
  let from = 0;
  for (const cp of pts) {
    if (cp.up) {
      const l = Math.hypot(cp.up[0], cp.up[1], cp.up[2]) || 1;
      cur = [cp.up[0] / l, cp.up[1] / l, cp.up[2] / l];
    }
    ups.push(cur);
    let best = from;
    let bestD = Infinity;
    for (let i = from; i < n; i++) {
      const d = Math.hypot(pos[i * 3]! - cp.p[0], pos[i * 3 + 1]! - cp.p[1], pos[i * 3 + 2]! - cp.p[2]);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    at.push(best);
    from = best;
  }
  const count = pts.length;
  for (let k = 0; k < count; k++) {
    const last = k === count - 1;
    if (last && !rb.closed) break;
    const i0 = at[k] as number;
    const i1 = last ? n : (at[k + 1] as number);
    const a = ups[k] as number[];
    const b = ups[(k + 1) % count] as number[];
    for (let i = i0; i < i1; i++) {
      const e = smoothstep((i - i0) / Math.max(1, i1 - i0));
      for (let c = 0; c < 3; c++) out[i * 3 + c] = a[c]! + (b[c]! - a[c]!) * e;
    }
  }
  if (!rb.closed) {
    const tail = ups[count - 1] as number[];
    for (let i = at[count - 1] as number; i < n; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = tail[c]!;
  }
  return out;
}

export interface RibbonProfile {
  /** Height along the authors' up direction, metres. Equals world Y on a track with no up hints. */
  height: Float32Array;
  /** Rise over run, positive uphill. */
  grade: Float32Array;
  /** Degrees, positive = right edge lower. */
  bank: Float32Array;
}

/** True for a sample in the hole of a jump or on its rim: not road, so not counted as a grade. */
export function gapNear(rb: RibbonRuntime, i: number): boolean {
  const { n, closed, surface } = rb;
  for (let k = i - 1; k <= i + 1; k++) {
    const j = closed ? (k + n) % n : Math.max(0, Math.min(n - 1, k));
    if (surface[j]! & SURF_GAP) return true;
  }
  return false;
}

export function ribbonProfile(track: TrackRuntime, ribbon: number): RibbonProfile {
  const rb = track.ribbons[ribbon] as RibbonRuntime;
  const { n, pos, tan, up, step } = rb;
  const hints = upHints(rb, ribbonDef(track, ribbon));
  const height = new Float32Array(n);
  const grade = new Float32Array(n);
  const bank = new Float32Array(n);
  let prevSin = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const tx = tan[o]!;
    const ty = tan[o + 1]!;
    const tz = tan[o + 2]!;
    let hx = hints[o]!;
    let hy = hints[o + 1]!;
    let hz = hints[o + 2]!;
    const hl = Math.hypot(hx, hy, hz) || 1;
    hx /= hl;
    hy /= hl;
    hz /= hl;
    const sin = Math.max(-1, Math.min(1, hx * tx + hy * ty + hz * tz));
    grade[i] = sin / Math.sqrt(Math.max(1e-6, 1 - sin * sin));
    // n0 = the hint made perpendicular to the tangent; the bank is the roll of `up` away from it
    let nx = hx - tx * sin;
    let ny = hy - ty * sin;
    let nz = hz - tz * sin;
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 1e-3) {
      nx /= nl;
      ny /= nl;
      nz /= nl;
      const rx = ty * nz - tz * ny;
      const ry = tz * nx - tx * nz;
      const rz = tx * ny - ty * nx;
      const ux = up[o]!;
      const uy = up[o + 1]!;
      const uz = up[o + 2]!;
      bank[i] = Math.atan2(ux * rx + uy * ry + uz * rz, ux * nx + uy * ny + uz * nz) / DEG;
    }
    height[i] =
      i === 0 ? pos[0]! * hx + pos[1]! * hy + pos[2]! * hz : height[i - 1]! + (step * (prevSin + sin)) / 2;
    prevSin = sin;
  }
  return { height, grade, bank };
}

/** Groups of consecutive flagged samples, in driving order. A group may run through s = 0 on a closed ribbon. */
export function runsOf(rb: RibbonRuntime, flagged: (i: number) => boolean): number[][] {
  const { n, closed } = rb;
  let start = 0;
  if (closed) {
    while (start < n && flagged(start)) start++;
    if (start === n) return [Array.from({ length: n }, (_, i) => i)];
  }
  const out: number[][] = [];
  let cur: number[] | null = null;
  for (let q = 0; q < n; q++) {
    const i = closed ? (start + q) % n : q;
    if (flagged(i)) (cur ??= []).push(i);
    else if (cur) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function worst(run: number[], score: (i: number) => number): number {
  let best = run[0] as number;
  for (const i of run) if (score(i) > score(best)) best = i;
  return best;
}

function findCorners(rb: RibbonRuntime): CornerStats[] {
  const k = smoothCurvature(rb);
  const out: CornerStats[] = [];
  for (const run of runsOf(rb, (i) => radiusClass(k[i]!) !== 'straight')) {
    const apex = worst(run, (i) => Math.abs(k[i]!));
    let turn = 0;
    for (const i of run) turn += Math.abs(k[i]!) * rb.step;
    if (turn < TRACK_LIMITS.cornerMinTurnDeg * DEG) continue;
    out.push({
      s: round(apex * rb.step, 1),
      from: round((run[0] as number) * rb.step, 1),
      to: round((run[run.length - 1] as number) * rb.step, 1),
      minRadius: round(1 / Math.abs(k[apex]!), 1),
      turnDeg: round(turn / DEG, 0),
      dir: k[apex]! > 0 ? 'R' : 'L',
      kind: radiusClass(k[apex]!) as CornerStats['kind'],
    });
  }
  return out;
}

/** Did the builder find a junction at this end of the branch? */
export function branchLinked(branch: RibbonRuntime, atStart: boolean): boolean {
  return branch.links.some(
    (l) => l.other === 0 && (atStart ? l.from <= branch.step / 2 : l.to >= branch.length - branch.step / 2),
  );
}

/** Distance along the main ribbon of the place nearest to one end of a branch. */
function branchEndOnMain(track: TrackRuntime, branch: RibbonRuntime, atStart: boolean): number {
  const i = atStart ? 0 : branch.n - 1;
  const p = vec3(branch.pos[i * 3], branch.pos[i * 3 + 1], branch.pos[i * 3 + 2]);
  return track.locate(0, atStart ? branch.mainFrom : branch.mainTo, p, makeTrackPos(), 40).s;
}

function countItemRows(track: TrackRuntime): number {
  return new Set(track.itemBoxes.map((b) => `${b.ribbon}:${b.s.toFixed(2)}`)).size;
}

function straightAfterStart(track: TrackRuntime): number {
  const main = track.main;
  const k = smoothCurvature(main);
  const first = Math.ceil(track.startS / main.step);
  for (let q = 0; q < main.n; q++) {
    if (radiusClass(k[(first + q) % main.n]!) !== 'straight') return q * main.step;
  }
  return main.length;
}

export function trackStats(track: TrackRuntime): TrackStats {
  const main = track.main;
  const k = smoothCurvature(main);
  const tightest = worst([...k.keys()], (i) => Math.abs(k[i]!));
  const cornerList = findCorners(main);
  const corners = { flatOut: 0, drift: 0, brake: 0 };
  for (const c of cornerList) corners[c.kind]++;

  let steepestGrade = 0;
  let steepestGradeS = 0;
  let largestBankDeg = 0;
  let largestBankS = 0;
  track.ribbons.forEach((rb, index) => {
    const profile = ribbonProfile(track, index);
    for (let i = 0; i < rb.n; i++) {
      // only the main ribbon sets the reported place, so `s` is always a lap distance
      if (!gapNear(rb, i) && Math.abs(profile.grade[i]!) > steepestGrade) {
        steepestGrade = Math.abs(profile.grade[i]!);
        steepestGradeS = track.mainS(index, i * rb.step);
      }
      if (Math.abs(profile.bank[i]!) > largestBankDeg) {
        largestBankDeg = Math.abs(profile.bank[i]!);
        largestBankS = track.mainS(index, i * rb.step);
      }
    }
  });

  const narrowI = worst([...main.halfWidth.keys()], (i) => -main.halfWidth[i]!);
  const branches = track.ribbons.slice(1).map((rb): BranchStats => {
    const linkedStart = branchLinked(rb, true);
    const linkedEnd = branchLinked(rb, false);
    const sA = linkedStart ? branchEndOnMain(track, rb, true) : rb.mainFrom;
    const sB = linkedEnd ? branchEndOnMain(track, rb, false) : rb.mainTo;
    const mainLength = wrap(sB - sA, main.length);
    const bk = smoothCurvature(rb);
    return {
      id: rb.id,
      ribbon: rb.index,
      length: round(rb.length, 1),
      linkedStart,
      linkedEnd,
      mainLength: round(mainLength, 1),
      saves: round(mainLength - rb.length, 1),
      minRadius: round(1 / Math.max(1e-6, Math.max(...bk.map(Math.abs))), 1),
      narrowest: round(Math.min(...rb.halfWidth)),
    };
  });

  return {
    lapLength: round(main.length, 1),
    minRadius: round(1 / Math.max(1e-6, Math.abs(k[tightest]!)), 1),
    minRadiusS: round(tightest * main.step, 1),
    corners,
    cornerList,
    steepestGrade: round(steepestGrade, 3),
    steepestGradeS: round(steepestGradeS, 1),
    largestBankDeg: round(largestBankDeg, 1),
    largestBankS: round(largestBankS, 1),
    narrowest: round(main.halfWidth[narrowI]!),
    narrowestS: round(narrowI * main.step, 1),
    widest: round(Math.max(...main.halfWidth)),
    itemRows: countItemRows(track),
    straightAfterStart: round(straightAfterStart(track), 1),
    branches,
  };
}
