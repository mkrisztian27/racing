/** The checks on one ribbon's shape, on branches, on features and on the start. */
import {
  EDGE_OPEN,
  SURF_GAP,
  makeFrame,
  makeTrackPos,
  type RibbonRuntime,
  type TrackRuntime,
} from '@/core/track';
import { DEG, vec3, wrap, wrapDelta } from '@/core/math';
import { KART } from '../../tuning';
import { TRACK_LIMITS, radiusClass, round, type Report, type TrackStats } from './limits';
import { branchLinked, gapNear, ribbonProfile, runsOf, smoothCurvature, worst } from './measure';

/** One issue per stretch where `value` exceeds the warning level; an error if its peak passes the error level. */
function checkLevels(
  report: Report,
  rb: RibbonRuntime,
  code: string,
  value: (i: number) => number,
  warnAt: number,
  errorAt: number,
  describe: (peak: number) => string,
): void {
  for (const run of runsOf(rb, (i) => value(i) > warnAt)) {
    const i = worst(run, value);
    report(value(i) > errorAt ? 'error' : 'warn', code, rb.index, i * rb.step, describe(value(i)));
  }
}

export function checkShape(track: TrackRuntime, rb: RibbonRuntime, report: Report): void {
  const L = TRACK_LIMITS;
  const { n, closed, curvature, halfWidth, shoulderL, shoulderR, up, step } = rb;
  const next = (i: number): number => (closed ? (i + 1) % n : Math.min(i + 1, n - 1));
  const inside = (i: number): number => halfWidth[i]! + (curvature[i]! > 0 ? shoulderR[i]! : shoulderL[i]!);

  checkLevels(
    report,
    rb,
    'fold',
    (i) => Math.abs(curvature[i]!) * inside(i),
    L.fold,
    L.fold,
    (peak) =>
      `the inner edge folds: the corner is too tight for the road inside it (curvature × inner width = ${round(peak)}, limit ${L.fold})`,
  );
  const profile = ribbonProfile(track, rb.index);
  checkLevels(
    report,
    rb,
    'grade',
    // (the hole of a jump is not road: what the centre line does across it is nobody's grade)
    (i) => (gapNear(rb, i) ? 0 : Math.abs(profile.grade[i]!)),
    L.gradeWarn,
    L.gradeError,
    (peak) =>
      `grade of ${Math.round(peak * 100)}% (warn over ${L.gradeWarn * 100}%, error over ${L.gradeError * 100}%)`,
  );
  checkLevels(
    report,
    rb,
    'bank',
    (i) => Math.abs(profile.bank[i]!),
    L.bankWarnDeg,
    L.bankErrorDeg,
    (peak) => `bank of ${Math.round(peak)}° (warn over ${L.bankWarnDeg}°, error over ${L.bankErrorDeg}°)`,
  );
  checkLevels(
    report,
    rb,
    'width-step',
    (i) => Math.abs(halfWidth[next(i)]! - halfWidth[i]!) / step,
    L.widthRateWarn,
    L.widthRateError,
    (peak) => `the road width changes by ${round(peak)} m per metre: spread the change over a longer stretch`,
  );
  const [narrowWarn, narrowError] =
    rb.index === 0
      ? [L.mainHalfWidthWarn, L.mainHalfWidthError]
      : [L.branchHalfWidthWarn, L.branchHalfWidthError];
  checkLevels(
    report,
    rb,
    'narrow',
    (i) => -halfWidth[i]!,
    -narrowWarn,
    -narrowError,
    (peak) => `half-width of ${round(-peak)} m (warn under ${narrowWarn} m, error under ${narrowError} m)`,
  );
  // 20° between neighbouring samples is not a crest or a bank, it is a frame that flipped
  checkLevels(
    report,
    rb,
    'frame-flip',
    (i) => {
      const a = i * 3;
      const b = next(i) * 3;
      return 1 - (up[a]! * up[b]! + up[a + 1]! * up[b + 1]! + up[a + 2]! * up[b + 2]!);
    },
    0.06,
    0.06,
    () => 'the up direction jumps between neighbouring samples: check the up hints and bank here',
  );
  const k = smoothCurvature(rb);
  const openInside = (i: number): boolean =>
    radiusClass(k[i]!) !== 'straight' &&
    radiusClass(k[i]!) !== 'flatOut' &&
    (k[i]! > 0 ? rb.edgeR[i] : rb.edgeL[i]) === EDGE_OPEN;
  for (const run of runsOf(rb, openInside)) {
    const i = worst(run, (j) => Math.abs(k[j]!));
    report(
      'warn',
      'open-inside',
      rb.index,
      i * step,
      `open edge on the inside of a ${round(1 / Math.abs(k[i]!), 0)} m corner: karts that cut the corner fall off`,
    );
  }
}

export function checkBranches(track: TrackRuntime, report: Report): void {
  const L = TRACK_LIMITS;
  const main = track.main;
  const F = makeFrame();
  const tp = makeTrackPos();
  const p = vec3();
  for (const branch of track.ribbons.slice(1)) {
    for (const atStart of [true, false]) {
      const endS = atStart ? 0 : branch.length;
      const where = atStart ? 'start' : 'end';
      if (!branchLinked(branch, atStart)) {
        report(
          'error',
          'branch-unlinked',
          branch.index,
          endS,
          `branch "${branch.id}" does not meet the main road at its ${where}: its ${atStart ? 'first' : 'last'} 15 m must lie on the main road surface at the same height`,
        );
        continue;
      }
      const hint = atStart ? branch.mainFrom : branch.mainTo;
      // height mismatch wherever the branch centre line is still on the main road
      let stepUp = 0;
      let endOnMain = 0;
      for (const link of branch.links) {
        if (link.from <= branch.step / 2 !== atStart) continue;
        for (
          let i = Math.ceil(link.from / branch.step - 1e-6);
          i <= Math.min(branch.n - 1, Math.floor(link.to / branch.step + 1e-6));
          i++
        ) {
          p.x = branch.pos[i * 3]!;
          p.y = branch.pos[i * 3 + 1]!;
          p.z = branch.pos[i * 3 + 2]!;
          track.locate(0, hint, p, tp, 40);
          if (i === (atStart ? 0 : branch.n - 1)) endOnMain = tp.s;
          if (Math.abs(tp.d) <= track.frameAt(0, tp.s, F).halfWidth)
            stepUp = Math.max(stepUp, Math.abs(tp.h));
        }
        break;
      }
      if (stepUp > L.junctionStepWarn) {
        report(
          stepUp > L.junctionStepError ? 'error' : 'warn',
          'junction-step',
          branch.index,
          endS,
          `branch "${branch.id}" sits ${round(stepUp)} m above or below the main road where they overlap at its ${where}`,
        );
      }
      const e = (atStart ? 0 : branch.n - 1) * 3;
      track.frameAt(0, endOnMain, F);
      const cos = branch.tan[e]! * F.t.x + branch.tan[e + 1]! * F.t.y + branch.tan[e + 2]! * F.t.z;
      const angle = Math.acos(Math.max(-1, Math.min(1, cos))) / DEG;
      if (angle > L.junctionAngleWarnDeg) {
        report(
          angle > L.junctionAngleErrorDeg ? 'error' : 'warn',
          'junction-angle',
          branch.index,
          endS,
          `branch "${branch.id}" meets the main road at ${Math.round(angle)}° at its ${where}: karts cannot flow through`,
        );
      }
      const tilt = branch.up[e]! * F.n.x + branch.up[e + 1]! * F.n.y + branch.up[e + 2]! * F.n.z;
      if (tilt < Math.cos(12 * DEG)) {
        report(
          'warn',
          'junction-tilt',
          branch.index,
          endS,
          `branch "${branch.id}" is tilted ${Math.round(Math.acos(tilt) / DEG)}° against the main road at its ${where}`,
        );
      }
      const off = Math.abs(wrapDelta(endOnMain - hint, main.length));
      if (off > L.branchAnchor) {
        report(
          'warn',
          'branch-anchor',
          branch.index,
          endS,
          `branch "${branch.id}" declares its ${atStart ? 'from' : 'to'} ${Math.round(off)} m away from where it meets the main road (s=${Math.round(endOnMain)}): lap progress will jump`,
        );
      }
    }
  }
}

export function checkFeatures(track: TrackRuntime, report: Report): void {
  const F = makeFrame();
  const drivable = (d: number): number => F.halfWidth + (d < 0 ? F.shoulderL : F.shoulderR);
  for (const f of track.features) {
    track.frameAt(f.ribbon, f.s, F);
    let off = false;
    if (f.type === 'boostPad') off = Math.abs(f.d) + f.width / 2 > drivable(f.d) + 0.01;
    else if (f.type === 'pillar' || f.type === 'geyser') off = Math.abs(f.d) > drivable(f.d);
    else if (f.type === 'sweeper')
      off =
        Math.min(f.from, f.to) > drivable(1) + f.radius || Math.max(f.from, f.to) < -drivable(-1) - f.radius;
    if (off)
      report(
        'error',
        'feature-off-road',
        f.ribbon,
        f.s,
        `${f.type} #${f.id} lies off the road (half-width here is ${round(F.halfWidth)} m)`,
      );
    if (f.type !== 'sweeper' && (F.surface & SURF_GAP) !== 0)
      report(
        'warn',
        'feature-over-gap',
        f.ribbon,
        f.s,
        `${f.type} #${f.id} stands where the road has no floor`,
      );
  }

  const rows = new Map<string, { ribbon: number; s: number; reach: number }>();
  for (const box of track.itemBoxes) {
    const key = `${box.ribbon}:${box.s.toFixed(2)}`;
    const row = rows.get(key) ?? { ribbon: box.ribbon, s: box.s, reach: 0 };
    row.reach = Math.max(row.reach, Math.abs(box.d));
    rows.set(key, row);
  }
  for (const row of rows.values()) {
    track.frameAt(row.ribbon, row.s, F);
    if (row.reach > F.halfWidth - 0.5)
      report(
        'error',
        'item-off-road',
        row.ribbon,
        row.s,
        `item boxes reach ${round(row.reach)} m from the centre line but the half-width here is ${round(F.halfWidth)} m`,
      );
    if ((F.surface & SURF_GAP) !== 0)
      report('warn', 'feature-over-gap', row.ribbon, row.s, 'item boxes hang where the road has no floor');
  }
  if (rows.size < TRACK_LIMITS.minItemRows) {
    report(
      rows.size === 0 ? 'error' : 'warn',
      'item-rows',
      0,
      track.startS,
      `${rows.size} item row(s): a track wants at least ${TRACK_LIMITS.minItemRows}`,
    );
  }
}

export function checkStart(track: TrackRuntime, stats: TrackStats, report: Report): void {
  const L = TRACK_LIMITS;
  const main = track.main;
  if (stats.straightAfterStart < L.startStraight) {
    report(
      'error',
      'start-straight',
      0,
      track.startS,
      `only ${Math.round(stats.straightAfterStart)} m of straight road after the start line: the field needs ${L.startStraight} m`,
    );
  } else if (stats.straightAfterStart < L.firstCorner) {
    report(
      'warn',
      'first-corner',
      0,
      track.startS,
      `the first corner comes ${Math.round(stats.straightAfterStart)} m after the start; the target is ${L.firstCorner} m`,
    );
  }
  const F = makeFrame();
  const k = smoothCurvature(main);
  let curved = false;
  for (const [place, slot] of track.grid.entries()) {
    track.frameAt(0, slot.s, F);
    if (Math.abs(slot.d) + KART.radius > F.halfWidth)
      report(
        'error',
        'grid-off-road',
        0,
        slot.s,
        `grid place ${place + 1} does not fit on the road (half-width ${round(F.halfWidth)} m)`,
      );
    if ((F.surface & SURF_GAP) !== 0)
      report('error', 'grid-over-gap', 0, slot.s, `grid place ${place + 1} is over a gap`);
    curved ||= Math.abs(k[Math.round(slot.s / main.step) % main.n]!) > 1 / 40;
  }
  if (curved)
    report(
      'warn',
      'grid-curved',
      0,
      wrap(track.startS - 20, main.length),
      'the starting grid stands in a corner: move the start line further down the straight',
    );
}

export function checkFinite(track: TrackRuntime, report: Report): boolean {
  let ok = true;
  for (const rb of track.ribbons) {
    for (const arr of [rb.pos, rb.tan, rb.up, rb.right, rb.halfWidth, rb.curvature]) {
      const bad = arr.findIndex((v) => !Number.isFinite(v));
      if (bad < 0) continue;
      ok = false;
      report(
        'error',
        'not-finite',
        rb.index,
        0,
        `ribbon "${rb.id}" has a broken sample (two control points in the same place?)`,
      );
      break;
    }
  }
  return ok;
}
