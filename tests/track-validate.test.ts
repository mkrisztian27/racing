import { describe, expect, it } from 'vitest';
import type { TrackDef } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { ribbonProfile, trackStats, validateTrack, type TrackIssue } from '@/sim/track/validate';
import { TRACK_DEFS } from '@/tracks';
import { makeOvalDef } from '@/tracks/placeholder';
import { makeBranchOvalDef, makeEightDef, makeRingDef } from '../tools/track-preview/fixtures';

const check = (def: TrackDef): TrackIssue[] => validateTrack(buildTrack(def));
const errors = (issues: TrackIssue[]): TrackIssue[] => issues.filter((i) => i.level === 'error');
const codes = (issues: TrackIssue[]): string[] => errors(issues).map((i) => i.code);
const oval = (options = {}): TrackDef => makeOvalDef('megacity', 'Test Oval', 'megacity', options);

describe('validateTrack', () => {
  it('finds no errors in the placeholder oval', () => {
    expect(errors(check(oval()))).toEqual([]);
  });

  it('finds no errors in any registered placeholder track', () => {
    for (const def of Object.values(TRACK_DEFS)) {
      if (!def.blurb.startsWith('Placeholder')) continue;
      // a placeholder may be shorter than a real lap; nothing else may be wrong with it
      expect(
        errors(check(def)).filter((i) => i.code !== 'lap-length'),
        def.id,
      ).toEqual([]);
    }
  });

  it('gives every issue a level, a code, a message and a place', () => {
    for (const issue of check(oval())) {
      expect(['error', 'warn']).toContain(issue.level);
      expect(issue.code).toMatch(/^[a-z-]+$/);
      expect(issue.message.length).toBeGreaterThan(10);
      expect(issue.ribbon).toBe(0);
      expect(Number.isFinite(issue.s)).toBe(true);
    }
  });

  it('warns about the short lap and the two item rows of the placeholder', () => {
    const warned = check(oval()).map((i) => i.code);
    expect(warned).toContain('lap-length');
    expect(warned).toContain('item-rows');
  });

  it('rejects a corner whose inner edge folds', () => {
    const issues = check(oval({ radius: 7, halfWidth: 8 }));
    expect(codes(issues)).toContain('fold');
    const fold = issues.find((i) => i.code === 'fold') as TrackIssue;
    expect(fold.ribbon).toBe(0);
  });

  it('rejects a crossover at the same height', () => {
    const issues = check(makeEightDef(0)).filter((i) => i.code === 'overlap');
    expect(issues.length).toBeGreaterThanOrEqual(2);
    expect(issues.every((i) => i.level === 'error')).toBe(true);
  });

  it('rejects a crossover with too little clearance', () => {
    expect(codes(check(makeEightDef(4)))).toContain('overlap');
  });

  it('accepts a real bridge', () => {
    expect(errors(check(makeEightDef(8)))).toEqual([]);
  });

  it('rejects hairpin legs that run into each other', () => {
    // two straights with centre lines 10 m apart and 5 m of road either side of each
    const def = oval({ radius: 5, halfWidth: 5 });
    expect(codes(check(def))).toContain('overlap');
  });

  it('accepts a shortcut that joins the main road at both ends', () => {
    const track = buildTrack(makeBranchOvalDef());
    expect(errors(validateTrack(track))).toEqual([]);
    const [cut] = trackStats(track).branches;
    expect(cut?.id).toBe('cut');
    expect(cut?.linkedStart && cut.linkedEnd).toBe(true);
    expect(cut?.saves).toBeGreaterThan(50);
    expect(cut?.saves).toBeLessThan(150);
  });

  it('rejects a branch that does not rejoin', () => {
    const issues = errors(check(makeBranchOvalDef(true)));
    const dangling = issues.filter((i) => i.code === 'branch-unlinked');
    expect(dangling).toHaveLength(1);
    expect(dangling[0]?.ribbon).toBe(1);
    expect(dangling[0]?.s).toBeGreaterThan(50);
  });

  it('rejects a branch that meets the main road at the wrong height', () => {
    const def = makeBranchOvalDef();
    const cut = def.branches?.[0];
    if (!cut) throw new Error('fixture has no branch');
    cut.points = cut.points.map((cp) => ({ ...cp, p: [cp.p[0], 1.2, cp.p[2]] as const }));
    expect(codes(check(def))).toContain('junction-step');
  });

  it('rejects a feature and an item row off the road', () => {
    const def = oval();
    def.features.push({ type: 'pillar', at: { tag: 'boxes1' }, d: 20, radius: 1.5 });
    def.features.push({ type: 'itemRow', at: { tag: 'turn1mid' }, spread: 12 });
    const found = codes(check(def));
    expect(found).toContain('feature-off-road');
    expect(found).toContain('item-off-road');
  });

  it('rejects a start line just before a corner', () => {
    const def = oval();
    def.start = { tag: 'turn1in', m: -20 };
    expect(codes(check(def))).toContain('start-straight');
  });

  it('warns about an open edge on the inside of a tight corner', () => {
    const def = oval({ radius: 18, halfWidth: 6 });
    def.main.edges = [{ from: { tag: 'turn1in' }, to: { tag: 'turn1out' }, side: 'R', edge: 'open' }];
    const issues = check(def);
    expect(issues.some((i) => i.code === 'open-inside' && i.level === 'warn')).toBe(true);
  });

  it('reports limits on grade and bank', () => {
    expect(check(oval({ bank: 50 })).some((i) => i.code === 'bank' && i.level === 'error')).toBe(true);
    expect(check(oval({ rise: 90 })).some((i) => i.code === 'grade')).toBe(true);
  });
});

describe('a track that is not flat', () => {
  const track = buildTrack(makeRingDef());

  it('is judged in its own frame: a lap round the inside of a ring has no grade, no bank and no overlap', () => {
    expect(errors(validateTrack(track))).toEqual([]);
    const stats = trackStats(track);
    // the blend of up hints between control points leaves a couple of percent
    expect(stats.steepestGrade).toBeLessThan(0.05);
    expect(stats.largestBankDeg).toBeLessThan(1);
    expect(stats.corners.flatOut + stats.corners.drift + stats.corners.brake).toBe(6);
  });

  it('has a flat height profile although the road goes through every world height', () => {
    const { height } = ribbonProfile(track, 0);
    expect(Math.max(...height) - Math.min(...height)).toBeLessThan(2);
  });

  it('still catches a bank that the author asked for', () => {
    const def = makeRingDef();
    def.main.points = def.main.points.map((cp, k) => (k === 9 ? { ...cp, bank: 40 } : cp));
    const stats = trackStats(buildTrack(def));
    expect(stats.largestBankDeg).toBeGreaterThan(36);
    expect(stats.largestBankDeg).toBeLessThan(41);
  });
});

describe('trackStats', () => {
  const track = buildTrack(oval());
  const stats = trackStats(track);

  it('measures the lap and the corners of the oval', () => {
    expect(stats.lapLength).toBeCloseTo(track.length, 1);
    expect(stats.lapLength).toBeGreaterThan(590);
    expect(stats.lapLength).toBeLessThan(620);
    // the spline through a 45 m arc tightens where it leaves the straights: the stats report what was baked
    expect(stats.minRadius).toBeGreaterThan(25);
    expect(stats.minRadius).toBeLessThan(45);
    expect(stats.cornerList.map((c) => c.dir)).toEqual(['R', 'R']);
    expect(stats.corners).toEqual({ flatOut: 2, drift: 0, brake: 0 });
    expect(stats.narrowest).toBeCloseTo(8, 3);
    expect(stats.widest).toBeCloseTo(8, 3);
    expect(stats.itemRows).toBe(2);
    expect(stats.branches).toEqual([]);
  });

  it('sorts corners into flat-out, drift and brake by radius', () => {
    expect(trackStats(buildTrack(oval({ radius: 25, halfWidth: 6 }))).corners).toEqual({
      flatOut: 0,
      drift: 2,
      brake: 0,
    });
    expect(trackStats(buildTrack(oval({ radius: 13, halfWidth: 5 }))).corners).toEqual({
      flatOut: 0,
      drift: 0,
      brake: 2,
    });
  });

  it('recovers bank and grade from the frames', () => {
    expect(stats.largestBankDeg).toBeGreaterThan(7);
    expect(stats.largestBankDeg).toBeLessThan(9);
    expect(stats.steepestGrade).toBeGreaterThan(0.01);
    expect(stats.steepestGrade).toBeLessThan(0.1);
    const profile = ribbonProfile(track, 0);
    // the east straight sits half the rise above the west one
    const east = Math.round(track.length / 2 / track.main.step);
    expect(profile.height[east]).toBeCloseTo(3, 0);
    expect(profile.height[0]).toBeCloseTo(0, 0);
  });
});

describe('the hole of a jump', () => {
  it('is not measured as road: no grade warning inside the gaps of the real tracks, and the cliff is not the steepest grade', async () => {
    const { megacity } = await import('@/tracks/megacity');
    const { orbital } = await import('@/tracks/orbital');
    for (const def of [megacity, orbital]) {
      const built = buildTrack(def);
      expect(validateTrack(built).filter((i) => i.code === 'grade'), def.id).toEqual([]);
      expect(trackStats(built).steepestGrade, def.id).toBeLessThan(0.3);
    }
  });
});
