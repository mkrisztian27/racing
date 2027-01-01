/**
 * Small hand-made layouts that exercise what the placeholder ovals lack: a crossover (flat or
 * bridged) and a shortcut branch (joined or dangling). The validator tests use them and the preview
 * shows them with ?track=fixture:<name>.
 */
import type { BranchDef, ControlPoint, TrackDef } from '@/core/track';
import { makeOvalDef } from '@/tracks/placeholder';

/**
 * A figure of eight, 150 m from the crossing to each tip. One pass goes over the crossing at
 * `bridgeHeight` metres: 0 gives a flat crossover (an unintended overlap), 6 or more a real bridge.
 */
export function makeEightDef(bridgeHeight: number): TrackDef {
  const a = 150;
  const count = 24;
  const points: ControlPoint[] = [];
  for (let k = 0; k < count; k++) {
    const t = (k / count) * Math.PI * 2;
    const y = t < Math.PI ? bridgeHeight * Math.sin(t) ** 2 : 0;
    points.push({ p: [a * Math.cos(t), y, a * Math.sin(t) * Math.cos(t)], w: 8, tag: `p${k}` });
  }
  return {
    ...makeOvalDef(
      'megacity',
      bridgeHeight > 0 ? 'Fixture: bridged eight' : 'Fixture: flat eight',
      'megacity',
    ),
    main: { points },
    features: [
      { type: 'itemRow', at: { tag: 'p2' } },
      { type: 'itemRow', at: { tag: 'p10' } },
      { type: 'itemRow', at: { tag: 'p20' } },
      { type: 'boostPad', at: { tag: 'p15' } },
    ],
    start: { tag: 'p16', m: 10 },
  };
}

/**
 * The flat placeholder oval with a shortcut across the inside of the north turn. `dangling` stops
 * the shortcut in the infield instead of rejoining the east straight.
 */
export function makeBranchOvalDef(dangling = false): TrackDef {
  const base = makeOvalDef(
    'megacity',
    dangling ? 'Fixture: dangling branch' : 'Fixture: oval with shortcut',
    'megacity',
    { rise: 0 },
  );
  const joined: ControlPoint[] = [
    { p: [0, 0, -20], w: 5 },
    { p: [1, 0, -35] },
    { p: [12, 0, -62] },
    { p: [45, 0, -80], tag: 'mid' },
    { p: [78, 0, -62] },
    { p: [89, 0, -35] },
    { p: [90, 0, -20] },
  ];
  const loose: ControlPoint[] = [
    { p: [0, 0, -20], w: 5 },
    { p: [1, 0, -35] },
    { p: [12, 0, -62] },
    { p: [40, 0, -70] },
    { p: [45, 0, -40] },
  ];
  const cut: BranchDef = {
    id: 'cut',
    from: { tag: 'boxes1', m: -6.7 },
    to: { tag: 'turn1out', m: 60 },
    points: dangling ? loose : joined,
    surfaces: dangling ? [] : [{ from: { tag: 'mid', m: -12 }, to: { tag: 'mid', m: 12 }, kind: 'rough' }],
  };
  return {
    ...base,
    branches: [cut],
    features: [
      ...base.features,
      { type: 'itemRow', at: { tag: 'turn2mid' } },
      ...(dangling ? [] : [{ type: 'boostPad' as const, at: 2.5, ribbon: 'cut' }]),
    ],
  };
}

/**
 * A lap round the inside of a ring of radius 120 m whose axis is world Z: every up hint points at
 * the axis, so "down" turns through a full circle while the road weaves from side to side.
 */
export function makeRingDef(): TrackDef {
  const radius = 120;
  const count = 36;
  const points: ControlPoint[] = [];
  for (let k = 0; k < count; k++) {
    const angle = (k / count) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    points.push({
      p: [radius * cos, radius * sin, 30 * Math.sin(3 * angle)],
      up: [-cos, -sin, 0],
      w: 8,
      tag: `p${k}`,
    });
  }
  return {
    ...makeOvalDef('orbital', 'Fixture: inside a ring', 'orbital'),
    main: { points },
    features: [
      { type: 'itemRow', at: { tag: 'p4' } },
      { type: 'itemRow', at: { tag: 'p16' } },
      { type: 'itemRow', at: { tag: 'p28' } },
    ],
    start: { tag: 'p0', m: -30 },
    minimap: { kind: 'ring', center: [0, 0, 0], axis: [0, 0, 1] },
  };
}

export const FIXTURES: Record<string, () => TrackDef> = {
  eight: () => makeEightDef(0),
  bridge: () => makeEightDef(8),
  branch: () => makeBranchOvalDef(false),
  dangling: () => makeBranchOvalDef(true),
  ring: makeRingDef,
};
