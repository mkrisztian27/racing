/**
 * What the scenery needs to know about the road beyond the raw ribbons: which stretch of the lap
 * a place belongs to (zones, from the track's tags), which side of a corner is the inside, and
 * how much room there is beside the road before another road begins.
 */
import { EDGE_OPEN, SURF_TUNNEL, type RibbonRuntime, type TrackRuntime } from '@/core/track';
import { roadClearance } from '../common/placement';
import { smoothstep } from './kit';

export type ZoneId =
  'outpost' | 'slalom' | 'canyon' | 'geysers' | 'valley' | 'tail' | 'bridge' | 'climb' | 'wild';

export interface ZoneStyle {
  /** How high the land rises beside the road, metres. */
  wall: number;
  /** Height of the rock faces close to the road (0 = none). */
  cliff: number;
  /** Relative densities of the roadside scatter, 0..1. */
  mushrooms: number;
  crystals: number;
  ferns: number;
  rocks: number;
}

export const ZONES: Record<ZoneId, ZoneStyle> = {
  outpost: { wall: 3, cliff: 0, mushrooms: 0.3, crystals: 0.15, ferns: 0.6, rocks: 0.4 },
  slalom: { wall: 4, cliff: 0, mushrooms: 1, crystals: 0.1, ferns: 0.8, rocks: 0.2 },
  canyon: { wall: 20, cliff: 15, mushrooms: 0.12, crystals: 1, ferns: 0.25, rocks: 0.7 },
  geysers: { wall: 3, cliff: 0, mushrooms: 0.1, crystals: 0.3, ferns: 0.3, rocks: 0.6 },
  valley: { wall: 9, cliff: 0, mushrooms: 0.7, crystals: 0.3, ferns: 1, rocks: 0.4 },
  tail: { wall: 4, cliff: 0, mushrooms: 0.55, crystals: 0.3, ferns: 0.8, rocks: 0.3 },
  bridge: { wall: 0, cliff: 0, mushrooms: 0, crystals: 0, ferns: 0, rocks: 0 },
  climb: { wall: 9, cliff: 0, mushrooms: 0.9, crystals: 0.8, ferns: 0.9, rocks: 0.8 },
  wild: { wall: 6, cliff: 0, mushrooms: 0.6, crystals: 0.4, ferns: 0.8, rocks: 0.5 },
};

/** [from tag, metres, to tag, metres, zone]; stretches whose tags a layout lacks are skipped. */
const STRETCHES: ReadonlyArray<readonly [string, number, string, number, ZoneId]> = [
  ['finalTurn', -12, 'slalomIn', -12, 'outpost'],
  ['slalomIn', -12, 'turn1', 0, 'slalom'],
  ['turn1', 0, 'canyonOut', 10, 'canyon'],
  ['canyonOut', 10, 'waterfall', 0, 'geysers'],
  ['waterfall', 0, 'caveOut', 0, 'valley'],
  ['caveOut', 0, 'bridgeIn', -4, 'tail'],
  ['bridgeIn', -4, 'bridgeOut', 4, 'bridge'],
  ['bridgeOut', 4, 'finalTurn', -12, 'climb'],
];

export interface RoadInfo {
  readonly track: TrackRuntime;
  /** Zone of every main-ribbon sample. */
  readonly zoneOfSample: ZoneId[];
  /** Per ribbon, per sample: land height beside the road (zone walls, smoothed along the lap). */
  readonly wall: Float32Array[];
  /** Per ribbon, per sample: the strongest curvature within a short distance, signed (+ = right). */
  readonly bend: Float32Array[];
  /** Per ribbon, per sample: metres to sink the land below the road (chasms under open spans). */
  readonly chasm: Float32Array[];
  zoneAt(ribbon: number, s: number): ZoneId;
  /** 0..1: how much `side` (−1 left, +1 right) is the inside of a corner at this sample. */
  inside(ribbon: number, sample: number, side: number): number;
  /**
   * Room beside the road at a sample, metres beyond the shoulder, before another road (at any
   * height) comes within `margin`; capped at `max`.
   */
  freeWidth(ribbon: number, sample: number, side: number, max: number, margin?: number): number;
}

function sampleOf(rb: RibbonRuntime, s: number): number {
  const i = Math.round(s / rb.step);
  return rb.closed ? ((i % rb.n) + rb.n) % rb.n : Math.min(rb.n - 1, Math.max(0, i));
}

export function buildRoadInfo(track: TrackRuntime): RoadInfo {
  const main = track.main;
  const zoneOfSample: ZoneId[] = new Array<ZoneId>(main.n).fill('wild');
  for (const [fromTag, fromM, toTag, toM, zone] of STRETCHES) {
    const a = track.tags.get(fromTag);
    const b = track.tags.get(toTag);
    if (!a || !b || a.ribbon !== 0 || b.ribbon !== 0) continue;
    const i0 = sampleOf(main, a.s + fromM);
    const i1 = sampleOf(main, b.s + toM);
    for (let i = i0; i !== i1; i = (i + 1) % main.n) zoneOfSample[i] = zone;
  }

  const wall: Float32Array[] = [];
  const bend: Float32Array[] = [];
  const chasm: Float32Array[] = [];
  for (const rb of track.ribbons) {
    const raw = new Float32Array(rb.n);
    for (let i = 0; i < rb.n; i++) raw[i] = rb.index === 0 ? ZONES[zoneOfSample[i]!].wall : 7;
    const w = new Float32Array(rb.n);
    const b = new Float32Array(rb.n);
    const c = new Float32Array(rb.n);
    const blur = Math.round(24 / rb.step);
    const reach = Math.round(26 / rb.step);
    const at = (i: number): number =>
      rb.closed ? ((i % rb.n) + rb.n) % rb.n : Math.min(rb.n - 1, Math.max(0, i));
    for (let i = 0; i < rb.n; i++) {
      let sum = 0;
      for (let k = -blur; k <= blur; k++) sum += raw[at(i + k)]!;
      w[i] = sum / (blur * 2 + 1);
      // a corner matters from a little before it starts: that is when the driver looks into it
      let strongest = 0;
      for (let k = -reach; k <= reach; k++) {
        const cv = rb.curvature[at(i + k)]!;
        if (Math.abs(cv) > Math.abs(strongest)) strongest = cv;
      }
      b[i] = strongest;
      // open on both sides = a bridge: the land falls away, deepest in the middle of the span
      if (rb.edgeL[i] === EDGE_OPEN && rb.edgeR[i] === EDGE_OPEN) {
        let run = 0;
        while (run < 12 && rb.edgeL[at(i - run)] === EDGE_OPEN && rb.edgeL[at(i + run)] === EDGE_OPEN) run++;
        c[i] = 15 * smoothstep(0, 9, run);
      }
    }
    wall.push(w);
    bend.push(b);
    chasm.push(c);
  }

  return {
    track,
    zoneOfSample,
    wall,
    bend,
    chasm,
    zoneAt(ribbon, s) {
      const rb = track.ribbons[ribbon]!;
      return (
        zoneOfSample[sampleOf(main, ribbon === 0 ? s : track.mainS(ribbon, s))] ??
        (rb.index === 0 ? 'wild' : 'valley')
      );
    },
    inside(ribbon, sample, side) {
      return smoothstep(0.006, 0.02, bend[ribbon]![sample]! * side);
    },
    freeWidth(ribbon, sample, side, max, margin = 2) {
      const rb = track.ribbons[ribbon]!;
      const i3 = sample * 3;
      const edge = rb.halfWidth[sample]! + (side < 0 ? rb.shoulderL[sample]! : rb.shoulderR[sample]!);
      for (let k = 1; k <= max; k += 1.5) {
        const d = side * (edge + k);
        const c = roadClearance(
          track,
          rb.pos[i3]! + rb.right[i3]! * d,
          rb.pos[i3 + 1]! + rb.right[i3 + 1]! * d,
          rb.pos[i3 + 2]! + rb.right[i3 + 2]! * d,
          60,
          60,
        );
        if (c < Math.min(k, margin) - 0.3) return Math.max(0, k - margin);
      }
      return max;
    },
  };
}

export function isTunnel(rb: RibbonRuntime, sample: number): boolean {
  return (rb.surface[sample]! & SURF_TUNNEL) !== 0;
}
