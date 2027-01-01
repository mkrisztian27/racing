/** Identifiers and small enumerations shared by every module. No logic here. */

export const MAX_KARTS = 8;

export const TRACK_IDS = ['megacity', 'orbital', 'alien'] as const;
export type TrackId = (typeof TRACK_IDS)[number];

export type ThemeId = 'megacity' | 'orbital' | 'alien';

export const PILOT_IDS = ['pix', 'blip', 'sprocket', 'nova', 'zazz', 'mimi', 'rook', 'boulder'] as const;
export type PilotId = (typeof PILOT_IDS)[number];

export type WeightClass = 'light' | 'medium' | 'heavy';

export const SPEED_CLASSES = ['cruise', 'race', 'hyper'] as const;
export type SpeedClass = (typeof SPEED_CLASSES)[number];

export const CPU_LEVELS = ['easy', 'normal', 'hard'] as const;
export type CpuLevel = (typeof CPU_LEVELS)[number];

/** Items. Numeric so they fit in one byte on the wire. 0 means "no item". */
export const Item = {
  None: 0,
  Turbo: 1,
  TripleTurbo: 2,
  Bolt: 3,
  Seeker: 4,
  Mine: 5,
  Shield: 6,
  Pulse: 7,
  Comet: 8,
  Warp: 9,
} as const;
export type ItemId = (typeof Item)[keyof typeof Item];
/** Items that can come out of a box, in the column order of the odds table in sim/tuning.ts. */
export const ROLLABLE_ITEMS: readonly ItemId[] = [
  Item.Turbo,
  Item.TripleTurbo,
  Item.Bolt,
  Item.Seeker,
  Item.Mine,
  Item.Shield,
  Item.Pulse,
  Item.Comet,
  Item.Warp,
];

export const UPGRADE_IDS = [
  'quickCharge',
  'longBurn',
  'overclock',
  'gripTires',
  'launchControl',
  'spareShield',
  'magnet',
  'luckyDip',
  'plating',
  'slipstreamer',
  'allTerrain',
  'recycler',
] as const;
export type UpgradeId = (typeof UPGRADE_IDS)[number];

/** Who drives a kart on THIS device. 'remote' karts are moved by network snapshots. */
export type KartControl = 'local' | 'ai' | 'remote';

export type Quality = 'low' | 'medium' | 'high';

/** What can hit a kart. */
export type HitKind = 'bolt' | 'seeker' | 'mine' | 'pulse' | 'comet' | 'warp' | 'hazard';
