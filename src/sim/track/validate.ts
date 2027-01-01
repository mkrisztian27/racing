/**
 * Checks and measurements for track authors: `validateTrack` lists what is wrong with a built
 * track, `trackStats` measures it, `ribbonProfile` gives height, grade and bank along a ribbon.
 * Everything works in the local frame, so a track that runs round the inside of a ring is judged
 * the same way as a flat one. The parts live in ./validate/.
 */
import type { TrackRuntime } from '@/core/track';
import { checkBranches, checkFeatures, checkFinite, checkShape, checkStart } from './validate/checks';
import { TRACK_LIMITS, round, type Report, type TrackIssue } from './validate/limits';
import { trackStats } from './validate/measure';
import { checkOverlaps } from './validate/overlap';

export { TRACK_LIMITS, radiusClass } from './validate/limits';
export type {
  BranchStats,
  CornerStats,
  IssueLevel,
  RadiusClass,
  TrackIssue,
  TrackStats,
} from './validate/limits';
export { ribbonProfile, trackStats, type RibbonProfile } from './validate/measure';

/** Everything wrong with a track, errors first. An empty list (or warnings only) means it can be raced. */
export function validateTrack(track: TrackRuntime): TrackIssue[] {
  const issues: TrackIssue[] = [];
  const report: Report = (level, code, ribbon, s, message) =>
    issues.push({ level, code, message, ribbon, s: round(s, 1) });
  if (!checkFinite(track, report)) return issues;

  const L = TRACK_LIMITS;
  const stats = trackStats(track);
  const lap = stats.lapLength;
  if (lap < L.lapError[0] || lap > L.lapError[1])
    report(
      'error',
      'lap-length',
      0,
      0,
      `lap of ${Math.round(lap)} m: must be ${L.lapError[0]}–${L.lapError[1]} m (target ${L.lapWarn[0]}–${L.lapWarn[1]} m)`,
    );
  else if (lap < L.lapWarn[0] || lap > L.lapWarn[1])
    report(
      'warn',
      'lap-length',
      0,
      0,
      `lap of ${Math.round(lap)} m: the target is ${L.lapWarn[0]}–${L.lapWarn[1]} m`,
    );
  if (stats.corners.drift < L.minDriftCorners)
    report(
      'warn',
      'drift-corners',
      0,
      0,
      `${stats.corners.drift} drift corner(s) (radius ${L.brakeRadius}–${L.flatOutRadius} m): the target is at least ${L.minDriftCorners}`,
    );

  for (const rb of track.ribbons) checkShape(track, rb, report);
  checkOverlaps(track, report);
  checkBranches(track, report);
  checkFeatures(track, report);
  checkStart(track, stats, report);

  return issues.sort(
    (a, b) => Number(a.level === 'warn') - Number(b.level === 'warn') || a.ribbon - b.ribbon || a.s - b.s,
  );
}
