/**
 * Glowmoss Canyon — the alien-planet finale (design §6.7): a twilight jungle where everything glows.
 *
 * One clockwise lap of about 1.2 km. World axes: x east, z south, y up.
 *  - Research outpost: the grid and start line on the plateau (y 46), heading north.
 *  - Mushroom slalom: the road widens and sways gently downhill; five giant stems stand in it.
 *  - Turn 1 over the rim, then the crystal canyon: narrow, banked, five corners (four want a drift,
 *    the third wants the brake) and 24 m of descent.
 *  - Geyser field on the valley floor, heading south: four vents on staggered clocks.
 *  - The waterfall: the road loops wide over the shoulder of the crag (items, a hop off the crest,
 *    a pad) while the cave cuts straight through it.
 *  - The tail valley, then the vine bridge over the river: bowed, arched and without rails.
 *  - Two banked hairpins and a last right-hander climb 36 m back to the outpost.
 *
 * Corner radii were laid out as exact arcs (a point every 30° or less), so the numbers are not
 * round. Tags name the set pieces; scenery and audio hook onto them.
 */
import type { BranchDef, ControlPoint, FeatureDef, PropDef, TrackDef } from '@/core/track';

const mainPoints: ControlPoint[] = [
  // Research outpost: grid and start line on the plateau
  { p: [0, 46, 70], w: 7, tag: 'outpost' },
  { p: [0, 46, 46] },
  { p: [0, 46, 22], tag: 'startLine' },
  { p: [0, 46, 15] },
  // Mushroom slalom: wide road swaying downhill between giant stems
  { p: [0, 45, -20], w: 9.5, tag: 'slalomIn' },
  { p: [-0.4, 44.5, -31.2] },
  { p: [-1.6, 44, -42.3] },
  { p: [-3.1, 43, -64.5], tag: 'slalomMid' },
  { p: [-1.6, 42, -86.8] },
  { p: [-0.4, 41.5, -97.9] },
  { p: [0, 41, -109.1], tag: 'slalomOut' },
  // Turn 1: banked right-hander over the canyon rim
  { p: [0, 40, -139.1], w: 6, tag: 'turn1' },
  { p: [2.6, 39.5, -150.9], w: 5.88, bank: 10 },
  { p: [10, 39, -160.5], w: 5.75, bank: 10 },
  { p: [20.8, 38.5, -166.1], w: 5.63, bank: 10 },
  // Crystal canyon: narrow, winding, banked descent
  { p: [32.9, 38, -166.6], w: 5.5, tag: 'canyonIn' },
  { p: [46.6, 36.6, -164.2] },
  { p: [56, 35.6, -159.8], bank: 12 },
  { p: [62, 34.6, -151.4], bank: 12, tag: 'canyon1' },
  { p: [62.9, 33.6, -141] },
  { p: [61.1, 32.6, -131.2] },
  { p: [61.9, 31.7, -121.8], bank: -12 },
  { p: [67, 30.8, -113.9], bank: -12, tag: 'canyon2' },
  { p: [75.3, 29.9, -109.4], bank: -12 },
  { p: [84.8, 28.9, -109.5] },
  { p: [106, 26.8, -115.2] },
  { p: [112.3, 26.2, -115.5], w: 5.66, bank: 16 },
  { p: [118.1, 25.6, -112.9], w: 5.82, bank: 16 },
  { p: [122.1, 25, -108.1], w: 5.98, bank: 16, tag: 'canyonDrop' },
  { p: [123.6, 24.4, -102], w: 6.14, bank: 16 },
  { p: [122.3, 23.7, -95.8], w: 6.3 },
  { p: [118.1, 22.8, -86.7] },
  { p: [116.2, 21.9, -77.8], w: 6.1, bank: -12 },
  { p: [118.5, 21, -69], w: 5.9, bank: -12, tag: 'canyon4' },
  { p: [124.4, 20.1, -62.2], w: 5.7, bank: -12 },
  { p: [132.8, 19.2, -58.6], w: 5.5 },
  { p: [158.4, 16.7, -54.1] },
  { p: [166.8, 15.8, -50.4], bank: 12 },
  { p: [172.8, 14.9, -43.4], bank: 12, tag: 'canyon5' },
  // Geyser field: the canyon opens onto a wide vent plain
  { p: [174.9, 14, -34.4], tag: 'canyonOut' },
  { p: [174.9, 13.5, -9.4], w: 8.5, tag: 'geyserIn' },
  { p: [175.4, 13.3, 6] },
  { p: [177, 13, 21.2], tag: 'geysers' },
  { p: [178.6, 12.7, 36.5] },
  { p: [179.2, 12.4, 51.9] },
  { p: [179.2, 12.1, 69.2] },
  // Valley loop: the long way round the waterfall crag, over its shoulder
  { p: [179.2, 12, 75.2], tag: 'waterfall' },
  { p: [180.7, 12.3, 86.8], w: 7.75 },
  { p: [185.2, 12.6, 97.7], w: 7 },
  { p: [193.2, 15, 111.5], tag: 'valleyCrest' },
  { p: [198.7, 14, 129.6], bank: 6 },
  { p: [195.8, 13, 148.3], bank: 6 },
  { p: [184.9, 12, 163.8], bank: 6, tag: 'valley' },
  { p: [168.4, 11, 172.9], bank: 6 },
  { p: [149.5, 10, 173.9], tag: 'valleyOut' },
  // The tail: the colossus sweeps its tail across the valley floor
  { p: [97.3, 10, 164.7], w: 7.5, tag: 'caveOut' },
  { p: [77.6, 10, 161.2], sl: 2, sr: 2, tag: 'tail' },
  { p: [57.9, 10, 157.8], sl: 2, sr: 2 },
  // Vine bridge: a gently bowed span with no rails over the glowing river
  { p: [38.2, 10, 154.3], w: 6, sl: 0, sr: 0, tag: 'bridgeIn' },
  { p: [20.9, 11.3, 152] },
  { p: [3.5, 12.5, 151.2], tag: 'bridgeMid' },
  { p: [-13.9, 11.3, 152] },
  { p: [-31.2, 10, 154.3], tag: 'bridgeOut' },
  // Uphill banked hairpins back to the outpost
  { p: [-45, 10, 156.7], tag: 'climbIn' },
  { p: [-53.9, 11.3, 156.2], w: 6.07, bank: 14 },
  { p: [-61.6, 12.6, 151.6], w: 6.14, bank: 14 },
  { p: [-66.3, 13.9, 144.1], w: 6.21, bank: 14 },
  { p: [-67.1, 15.2, 135.2], w: 6.29, bank: 14, tag: 'hairpin1' },
  { p: [-63.7, 16.5, 126.9], w: 6.36, bank: 14 },
  { p: [-57, 17.8, 121.1], w: 6.43, bank: 14 },
  { p: [-48.3, 19.1, 119], w: 6.5 },
  { p: [-40.3, 20.3, 119] },
  { p: [-3.6, 25.5, 119], tag: 'climb' },
  { p: [33, 30.8, 119] },
  { p: [41, 32, 119] },
  { p: [48, 33.1, 117.1], w: 6.42, bank: -16 },
  { p: [53.1, 34.1, 112], w: 6.33, bank: -16 },
  { p: [55, 35.2, 105], w: 6.25, bank: -16, tag: 'hairpin2' },
  { p: [53.1, 36.2, 98], w: 6.17, bank: -16 },
  { p: [48, 37.3, 92.9], w: 6.08, bank: -16 },
  { p: [41, 38.3, 91], w: 6 },
  { p: [21, 41.2, 91] },
  { p: [10.5, 42.8, 88.2], w: 6.33, bank: 10 },
  { p: [2.8, 44.4, 80.5], w: 6.67, bank: 10, tag: 'finalTurn' },
];

/**
 * The cave behind the waterfall. It leaves from the right-hand lane at the end of the geyser field
 * and cuts about 50 m off the valley loop. The price: 52 m of scree from the mouth on that only a
 * boosting kart crosses at speed, in a dark tube half as wide as the road, and no items. Driven at
 * race class it is a wash without a boost and about 1.5 s quicker with one. The boost pad that
 * lines a kart up for it sits right behind the last geyser.
 */
const cave: BranchDef = {
  id: 'cave',
  from: { tag: 'waterfall', m: -6 },
  to: { tag: 'valleyOut', m: 45 },
  points: [
    // leaves the right-hand lane of the geyser field
    { p: [175.2, 12.1, 69.2], w: 4 },
    { p: [175.2, 12, 75.2] },
    // behind the waterfall: rough scree, then the dark
    { p: [175.2, 12.4, 87.2], tag: 'caveMouth' },
    { p: [174.6, 12.4, 92.8] },
    { p: [172.7, 12.5, 98.2] },
    { p: [160, 11.3, 125.5], tag: 'caveMid' },
    { p: [147.2, 10, 152.9] },
    { p: [140.9, 10, 161.1] },
    { p: [131.7, 10, 165.9] },
    // back into the light on the right-hand side of the valley road
    { p: [121.3, 10, 166.4], tag: 'caveExit' },
    { p: [105.5, 10, 163.6] },
  ],
  surfaces: [
    { from: { tag: 'caveMouth', m: -6 }, to: { tag: 'caveMouth', m: 46 }, kind: 'rough' },
    { from: { tag: 'caveMouth', m: 8 }, to: { tag: 'caveExit', m: -2 }, kind: 'tunnel' },
  ],
};

const STEM = 'mushroomStem';

const features: FeatureDef[] = [
  // Mushroom slalom: five stems, alternating sides, with a pad for the brave line between two of them.
  { type: 'pillar', at: { tag: 'slalomIn', m: 12 }, d: -4.5, radius: 1.4, look: STEM },
  { type: 'pillar', at: { tag: 'slalomIn', m: 29 }, d: 3.5, radius: 1.6, look: STEM },
  { type: 'pillar', at: { tag: 'slalomIn', m: 46 }, d: -1.5, radius: 1.4, look: STEM },
  { type: 'pillar', at: { tag: 'slalomIn', m: 63 }, d: 5, radius: 1.6, look: STEM },
  { type: 'pillar', at: { tag: 'slalomIn', m: 80 }, d: -4, radius: 1.4, look: STEM },
  { type: 'boostPad', at: { tag: 'slalomIn', m: 55 }, d: 1.8, width: 3.5 },
  { type: 'itemRow', at: { tag: 'slalomOut', m: 6 }, count: 5 },

  // Geyser field: four vents with staggered clocks; the pad behind the last one lines up with the cave.
  { type: 'itemRow', at: { tag: 'geyserIn', m: 2 } },
  { type: 'geyser', at: { tag: 'geyserIn', m: 14 }, d: -4.5, radius: 2.6, period: 4.8, phase: 0 },
  { type: 'geyser', at: { tag: 'geyserIn', m: 32 }, d: 2, radius: 2.6, period: 4.8, phase: 0.25 },
  { type: 'geyser', at: { tag: 'geyserIn', m: 48 }, d: -1.5, radius: 2.6, period: 4.8, phase: 0.5 },
  { type: 'geyser', at: { tag: 'waterfall', m: -24 }, d: 4.5, radius: 2.6, period: 4.8, phase: 0.75 },
  { type: 'boostPad', at: { tag: 'waterfall', m: -13 }, d: 4.5, width: 3.5 },

  // Valley loop: the long way round pays in items and a pad.
  { type: 'itemRow', at: { tag: 'valley', m: -12 } },
  { type: 'boostPad', at: { tag: 'valleyOut', m: -6 }, d: -2 },

  // The tail: one huge, slow sweep across the whole road.
  { type: 'sweeper', at: { tag: 'tail' }, radius: 2.5, period: 8, look: 'colossusTail' },

  // Vine bridge: a pad in the middle of the deck, for those who trust their line.
  { type: 'boostPad', at: { tag: 'bridgeIn', m: 6 }, d: 0, width: 3 },

  // The climb: the long leg between the hairpins is the place to catch up.
  { type: 'itemRow', at: { tag: 'climb', m: -8 } },
  { type: 'boostPad', at: { tag: 'climb', m: 14 }, d: -2.5, width: 3.5 },
];

const props: PropDef[] = [
  { kind: 'outpostGantry', at: { tag: 'startLine' } },
  { kind: 'outpostDome', at: { tag: 'outpost', m: 20 }, d: -22, scale: 1.4 },
  { kind: 'outpostAntenna', at: { tag: 'outpost', m: 34 }, d: 18 },
  { kind: 'mushroomCanopy', at: { tag: 'slalomMid' }, h: 14, scale: 2 },
  { kind: 'crystalArch', at: { tag: 'canyonIn', m: 4 } },
  { kind: 'crystalSpire', at: { tag: 'canyonDrop' }, d: -16, scale: 1.8 },
  { kind: 'crystalArch', at: { tag: 'canyonOut', m: -4 } },
  { kind: 'waterfall', at: { tag: 'caveMouth', m: 6 }, ribbon: 'cave', params: { height: 26, width: 14 } },
  { kind: 'colossus', at: { tag: 'tail' }, params: { span: 90, height: 38 } },
  { kind: 'vineBridgeAnchor', at: { tag: 'bridgeIn' } },
  { kind: 'vineBridgeAnchor', at: { tag: 'bridgeOut' }, rot: 180 },
  { kind: 'glowRiver', at: { tag: 'bridgeMid' }, h: -12, rot: 90, params: { width: 30 } },
];

export const alien: TrackDef = {
  id: 'alien',
  name: 'Glowmoss Canyon',
  theme: 'alien',
  blurb: 'Dodge the stems, drift the crystal canyon, dare the cave behind the waterfall.',
  difficulty: 3,
  laps: 3,
  main: {
    points: mainPoints,
    edges: [{ from: { tag: 'bridgeIn' }, to: { tag: 'bridgeOut' }, side: 'LR', edge: 'open' }],
    // the crest of the crag's shoulder lets go of the karts: a small hop on the long way round
    surfaces: [{ from: { tag: 'valleyCrest', m: -3 }, to: { tag: 'valleyCrest', m: 6 }, kind: 'launch' }],
  },
  branches: [cave],
  features,
  start: { tag: 'startLine' },
  minimap: { kind: 'top' },
  scenery: {
    seed: 7331,
    props,
    params: { mossGlow: 0.8, crystalHue: 'violet', riverHue: 'teal', fireflies: true },
  },
  music: { bpm: 128, root: 40, scale: 'phrygian', mood: 'jungle', seed: 3303 },
};
