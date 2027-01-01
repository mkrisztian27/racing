/**
 * A track that exists only to exercise the renderer: one of every surface and edge code, a
 * shortcut, and a vertical loop where the road runs upside-down (the local-frame rule).
 * Not a game track: it is never shipped and makes no attempt to be fair or fun.
 */
import type { ControlPoint, TrackDef } from '@/core/track';
import type { ThemeId } from '@/core/types';

function arc(cx: number, cz: number, radius: number, startDeg: number, degs: number[], bank: number, point: (a: number) => [number, number]): ControlPoint[] {
  return degs.map((deg) => {
    const [x, z] = point(((startDeg + deg) * Math.PI) / 180);
    return { p: [cx + x * radius, 0, cz + z * radius], bank };
  });
}

export function makeTestTrack(theme: ThemeId): TrackDef {
  const points: ControlPoint[] = [
    // west straight, heading -Z
    { p: [0, 0, 170], w: 8, tag: 'southOut' },
    { p: [0, 0, 140] },
    { p: [0, 0, 108], tag: 'branchIn' },
    { p: [0, 0, 85] },
    { p: [0, 0, 50], tag: 'start' },
    { p: [0, 0, 25], tag: 'pads' },
    // a hill
    { p: [0, 2.5, 5] },
    { p: [0, 8, -18], tag: 'crest' },
    { p: [0, 2.5, -42] },
    { p: [0, 0, -64], w: 6.5, tag: 'loopIn' },
  ];
  // vertical loop: up-hints point at the loop's axis, so the road is upside-down at the top
  const R = 20;
  for (let deg = 0; deg <= 360; deg += 45) {
    const a = (deg * Math.PI) / 180;
    points.push({
      p: [(18 * deg) / 360, R * (1 - Math.cos(a)), -90 - R * Math.sin(a)],
      up: deg === 360 ? [0, 1, 0] : [0, Math.cos(a), Math.sin(a)],
      tag: deg === 180 ? 'loopTop' : deg === 360 ? 'loopOut' : undefined,
    });
  }
  points.push({ p: [18, 0, -115], w: 8 }, { p: [18, 0, -140], tag: 'northIn' });
  // banked right turn
  points.push(...arc(57, -140, 39, 0, [45, 90, 135], 14, (a) => [-Math.cos(a), -Math.sin(a)]));
  points.push(
    // east straight, heading +Z
    { p: [96, 0, -140], tag: 'northOut' },
    { p: [96, 0, -115], tag: 'ramp' },
    { p: [96, 3.2, -92], tag: 'lip' },
    { p: [96, 1.5, -68], tag: 'land' },
    { p: [96, 0, -45] },
    { p: [96, 0, -25], tag: 'tunnelIn' },
    { p: [96, 0, 35], tag: 'tunnelOut' },
    { p: [96, 0, 45], tag: 'glassIn' },
    { p: [96, 0, 88], tag: 'glassOut' },
    { p: [96, 0, 100], tag: 'branchOut' },
    { p: [96, 0, 125], tag: 'lowgrav', sl: 3, sr: 3 },
    { p: [96, 0, 170], tag: 'southIn', sl: 0, sr: 0 },
  );
  points.push(...arc(48, 170, 48, 0, [45, 90, 135], 10, (a) => [Math.cos(a), Math.sin(a)]));

  const cut: ControlPoint[] = [{ p: [96, 0, 92], w: 4.5 }, { p: [96, 0, 104] }];
  for (const deg of [20, 55, 90, 125, 160]) {
    const a = (deg * Math.PI) / 180;
    cut.push({ p: [48 + 48 * Math.cos(a), 0, 110 + 48 * Math.sin(a)], tag: deg === 55 ? 'roughIn' : deg === 125 ? 'roughOut' : undefined });
  }
  cut.push({ p: [0, 0, 112] }, { p: [0, 0, 96] });

  return {
    id: 'megacity',
    name: 'Renderer Test Loop',
    theme,
    blurb: 'Every surface and edge type, for the render preview only.',
    difficulty: 1,
    laps: 3,
    main: {
      points,
      edges: [
        { from: { tag: 'crest', m: -14 }, to: { tag: 'crest', m: 14 }, side: 'L', edge: 'open' },
        { from: { tag: 'lowgrav', m: -6 }, to: { tag: 'southIn', m: 45 }, side: 'LR', edge: 'open' },
      ],
      surfaces: [
        { from: { tag: 'ramp', m: 4 }, to: { tag: 'lip' }, kind: 'launch' },
        { from: { tag: 'lip', m: 2 }, to: { tag: 'land', m: -3 }, kind: 'gap' },
        { from: { tag: 'tunnelIn' }, to: { tag: 'tunnelOut' }, kind: 'tunnel' },
        { from: { tag: 'glassIn' }, to: { tag: 'glassOut' }, kind: 'glass' },
        { from: { tag: 'lowgrav', m: -10 }, to: { tag: 'southIn' }, kind: 'lowgrav' },
      ],
    },
    branches: [
      {
        id: 'cut',
        from: { tag: 'branchOut' },
        to: { tag: 'branchIn' },
        points: cut,
        surfaces: [{ from: { tag: 'roughIn' }, to: { tag: 'roughOut' }, kind: 'rough' }],
      },
    ],
    features: [
      { type: 'boostPad', at: { tag: 'pads' }, d: -3.5 },
      { type: 'boostPad', at: { tag: 'pads' }, d: 3.5 },
      { type: 'boostPad', at: { tag: 'ramp', m: 8 }, width: 8, length: 8 },
      { type: 'itemRow', at: { tag: 'pads', m: 14 } },
      { type: 'itemRow', at: { tag: 'tunnelOut', m: -12 }, count: 5 },
      { type: 'itemRow', at: { tag: 'roughIn', m: -10 }, ribbon: 'cut', count: 2 },
      { type: 'pillar', at: { tag: 'northOut', m: 6 }, d: -3.5, radius: 1.4 },
      { type: 'pillar', at: { tag: 'northOut', m: 14 }, d: 3.5, radius: 1.4 },
      { type: 'sweeper', at: { tag: 'land', m: 14 }, radius: 1.6, period: 6, motion: 'cross' },
      { type: 'gate', at: { tag: 'tunnelIn', m: -8 }, period: 6 },
      { type: 'sweeper', at: { tag: 'tunnelIn', m: 28 }, radius: 1.5, period: 4 },
      { type: 'geyser', at: { tag: 'lowgrav', m: 2 }, d: -3, radius: 2.5, period: 4 },
      { type: 'geyser', at: { tag: 'lowgrav', m: 16 }, d: 3, radius: 2.5, period: 4, phase: 0.5 },
    ],
    start: { tag: 'start' },
    scenery: { seed: 1 },
    music: { bpm: 120, root: 38, scale: 'minor', mood: 'city', seed: 1 },
  };
}
