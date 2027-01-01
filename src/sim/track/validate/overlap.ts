/**
 * Finds stretches of road that touch without meaning to: the same ribbon doubling back on itself, or
 * two ribbons meeting anywhere but at a junction the builder linked. A real bridge is fine.
 */
import type { RibbonRuntime, TrackRuntime } from '@/core/track';
import { wrapDelta } from '@/core/math';
import { TRACK_LIMITS, round, type Report } from './limits';
import { branchLinked, runsOf, worst } from './measure';

/** How two road samples sit relative to each other, seen from the first one's frame. */
interface Gap {
  near: boolean;
  lateral: number;
  vertical: number;
}
const gap: Gap = { near: false, lateral: 0, vertical: 0 };

function measure(a: RibbonRuntime, i: number, b: RibbonRuntime, j: number): Gap {
  const o = i * 3;
  const q = j * 3;
  const dx = b.pos[q]! - a.pos[o]!;
  const dy = b.pos[q + 1]! - a.pos[o + 1]!;
  const dz = b.pos[q + 2]! - a.pos[o + 2]!;
  const vertical = Math.abs(dx * a.up[o]! + dy * a.up[o + 1]! + dz * a.up[o + 2]!);
  const lateral = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - vertical * vertical));
  const sideA =
    dx * a.right[o]! + dy * a.right[o + 1]! + dz * a.right[o + 2]! > 0 ? a.shoulderR[i]! : a.shoulderL[i]!;
  const sideB =
    dx * b.right[q]! + dy * b.right[q + 1]! + dz * b.right[q + 2]! < 0 ? b.shoulderR[j]! : b.shoulderL[j]!;
  const reach = a.halfWidth[i]! + sideA + b.halfWidth[j]! + sideB + TRACK_LIMITS.overlapMargin;
  gap.near = lateral < reach && vertical < TRACK_LIMITS.bridgeClearance;
  gap.lateral = lateral;
  gap.vertical = vertical;
  return gap;
}

/**
 * For each branch sample: 1 or 2 while the branch is still running alongside the main road after
 * leaving it (1) or before rejoining it (2), else 0. Those stretches touch the main road on purpose.
 */
function junctionZones(
  track: TrackRuntime,
  branch: RibbonRuntime,
): { zone: Uint8Array; allowed: (end: number, mainS: number) => boolean } {
  const main = track.main;
  const zone = new Uint8Array(branch.n);
  const windows: { centre: number; half: number }[] = [];
  const allowed = (end: number, mainS: number): boolean => {
    const w = windows[end];
    return w !== undefined && Math.abs(wrapDelta(mainS - w.centre, main.length)) <= w.half;
  };
  for (const atStart of [true, false]) {
    const end = atStart ? 1 : 2;
    if (!branchLinked(branch, atStart)) continue;
    const link = main.links.find((l) => l.other === branch.index && l.otherS < branch.length / 2 === atStart);
    if (!link) continue;
    windows[end] = { centre: (link.from + link.to) / 2, half: (link.to - link.from) / 2 + 40 };
    for (let q = 0; q < branch.n; q++) {
      const j = atStart ? q : branch.n - 1 - q;
      let touching = false;
      for (let i = 0; i < main.n && !touching; i++)
        touching = allowed(end, i * main.step) && measure(branch, j, main, i).near;
      if (!touching) break;
      zone[j] = end;
    }
  }
  return { zone, allowed };
}

export function checkOverlaps(track: TrackRuntime, report: Report): void {
  const ribbons = track.ribbons;
  const zones = ribbons.map((rb) => (rb.index === 0 ? null : junctionZones(track, rb)));
  /** Closest other stretch found for each flagged sample. */
  const hits = ribbons.map(
    () => new Map<number, { other: RibbonRuntime; s: number; lateral: number; vertical: number }>(),
  );
  const flag = (a: RibbonRuntime, i: number, b: RibbonRuntime, j: number): void => {
    const known = hits[a.index]!.get(i);
    if (!known || gap.lateral < known.lateral)
      hits[a.index]!.set(i, { other: b, s: j * b.step, lateral: gap.lateral, vertical: gap.vertical });
  };

  for (const a of ribbons) {
    // the same ribbon: skip the continuous stretch of road either side of sample i
    for (let i = 0; i < a.n; i++) {
      const others: number[] = [];
      if (a.closed) for (let q = 1; q < a.n; q++) others.push((i + q) % a.n);
      else for (let j = i + 1; j < a.n; j++) others.push(j);
      let head = 0;
      while (head < others.length && measure(a, i, a, others[head]!).near) head++;
      let tail = others.length;
      if (a.closed) while (tail > head && measure(a, i, a, others[tail - 1]!).near) tail--;
      for (let x = head; x < tail; x++) {
        const j = others[x]!;
        if (!measure(a, i, a, j).near) continue;
        flag(a, i, a, j);
        if (!a.closed) {
          measure(a, j, a, i);
          flag(a, j, a, i);
        }
      }
    }
    for (const b of ribbons) {
      if (b === a) continue;
      const za = zones[a.index];
      const zb = zones[b.index];
      for (let i = 0; i < a.n; i++) {
        for (let j = 0; j < b.n; j++) {
          if (!measure(a, i, b, j).near) continue;
          const intended =
            (za && b.index === 0 && za.zone[i] !== 0 && za.allowed(za.zone[i]!, j * b.step)) ||
            (zb && a.index === 0 && zb.zone[j] !== 0 && zb.allowed(zb.zone[j]!, i * a.step)) ||
            (za && zb && za.zone[i] !== 0 && zb.zone[j] !== 0);
          if (!intended) flag(a, i, b, j);
        }
      }
    }
  }

  ribbons.forEach((rb, index) => {
    const found = hits[index]!;
    for (const run of runsOf(rb, (i) => found.has(i))) {
      const i = worst(run, (j) => -found.get(j)!.lateral);
      const hit = found.get(i)!;
      report(
        'error',
        'overlap',
        index,
        i * rb.step,
        `this road runs into "${hit.other.id}" at s=${Math.round(hit.s)}: centre lines ${round(hit.lateral, 1)} m apart with ${round(hit.vertical, 1)} m of height between them ` +
          `(move them apart, declare a junction, or give a bridge ${TRACK_LIMITS.bridgeClearance} m of clearance)`,
      );
    }
  });
}
