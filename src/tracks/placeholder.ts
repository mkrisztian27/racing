/**
 * A simple stadium-shaped placeholder track with one of every feature, used until the real
 * layouts land and kept afterwards as a fixture for tests (`makeOvalDef`).
 * It runs clockwise seen from above, so both ends are right-hand turns.
 */
import type { ControlPoint, TrackDef } from '@/core/track';
import type { ThemeId, TrackId } from '@/core/types';

export interface OvalOptions {
  /** Length of each straight, metres. */
  straight?: number;
  /** Radius of the two end turns, metres. */
  radius?: number;
  halfWidth?: number;
  /** Bank in the turns, degrees. */
  bank?: number;
  /** Height difference between the two straights, metres. */
  rise?: number;
}

export function makeOvalDef(id: TrackId, name: string, theme: ThemeId, options: OvalOptions = {}): TrackDef {
  const L = options.straight ?? 160;
  const R = options.radius ?? 45;
  const w = options.halfWidth ?? 8;
  const bank = options.bank ?? 8;
  const rise = options.rise ?? 6;
  const h = L / 2;
  const points: ControlPoint[] = [];
  // west straight, heading -Z (north)
  points.push({ p: [0, 0, h], w, tag: 'start' });
  points.push({ p: [0, 0, h / 3], tag: 'pads' });
  points.push({ p: [0, 0, -h / 3], tag: 'boxes1' });
  points.push({ p: [0, 0, -h], tag: 'turn1in' });
  // north turn (right), centre (R, -h)
  for (const deg of [45, 90, 135]) {
    const a = (deg * Math.PI) / 180;
    points.push({ p: [R - R * Math.cos(a), (rise * deg) / 360, -h - R * Math.sin(a)], bank, tag: deg === 90 ? 'turn1mid' : undefined });
  }
  // east straight, heading +Z (south)
  points.push({ p: [2 * R, rise / 2, -h], tag: 'turn1out' });
  points.push({ p: [2 * R, rise / 2, -h / 3], tag: 'hazards', sl: 4, sr: 4 });
  points.push({ p: [2 * R, rise / 2, h / 3], tag: 'boxes2', sl: 0, sr: 0 });
  points.push({ p: [2 * R, rise / 2, h], tag: 'turn2in' });
  // south turn (right), centre (R, h)
  for (const deg of [45, 90, 135]) {
    const a = (deg * Math.PI) / 180;
    points.push({ p: [R + R * Math.cos(a), (rise * (180 - deg)) / 360, h + R * Math.sin(a)], bank, tag: deg === 90 ? 'turn2mid' : undefined });
  }

  return {
    id,
    name,
    theme,
    blurb: 'Placeholder oval.',
    difficulty: 1,
    laps: 3,
    main: {
      points,
      edges: [{ from: { tag: 'turn1out', m: 10 }, to: { tag: 'hazards', m: -10 }, side: 'L', edge: 'open' }],
      surfaces: [{ from: { tag: 'turn2in', m: -30 }, to: { tag: 'turn2in', m: -5 }, kind: 'lowgrav' }],
    },
    features: [
      { type: 'boostPad', at: { tag: 'pads' }, d: -3 },
      { type: 'boostPad', at: { tag: 'pads' }, d: 3 },
      { type: 'itemRow', at: { tag: 'boxes1' } },
      { type: 'itemRow', at: { tag: 'boxes2' }, count: 5 },
      { type: 'pillar', at: { tag: 'hazards', m: -20 }, d: -2, radius: 1.5 },
      { type: 'sweeper', at: { tag: 'hazards', m: 10 }, radius: 1.6, period: 5 },
      { type: 'gate', at: { tag: 'turn1in', m: -25 }, period: 6 },
      { type: 'geyser', at: { tag: 'boxes2', m: 25 }, d: 2.5, radius: 3, period: 5 },
    ],
    start: { tag: 'start', m: 30 },
    scenery: { seed: 1 },
    music: { bpm: 112, root: 38, scale: 'minor', mood: theme === 'orbital' ? 'space' : theme === 'alien' ? 'jungle' : 'city', seed: 1 },
  };
}
