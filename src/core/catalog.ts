/** Display data shared by UI, HUD, rendering and rules: pilots, items, upgrades, colours. */
import { Item, type ItemId, type PilotId, type UpgradeId, type WeightClass } from './types';

export interface PilotInfo {
  id: PilotId;
  name: string;
  weight: WeightClass;
  /** Body colour, hex. */
  color: string;
  /** Secondary colour, hex. */
  trim: string;
  /** One line for the picker. */
  blurb: string;
}

export const PILOTS: Record<PilotId, PilotInfo> = {
  pix: { id: 'pix', name: 'Pix', weight: 'light', color: '#29d3ff', trim: '#e8f7ff', blurb: 'Boxy little robot. Quick off the line.' },
  blip: { id: 'blip', name: 'Blip', weight: 'light', color: '#8dff4a', trim: '#1c7a3a', blurb: 'Three-eyed jelly. Turns on a coin.' },
  sprocket: { id: 'sprocket', name: 'Sprocket', weight: 'light', color: '#ffd23f', trim: '#5a4a1a', blurb: 'One-eyed repair droid. Nimble.' },
  nova: { id: 'nova', name: 'Nova', weight: 'medium', color: '#ff8a3d', trim: '#fff1d6', blurb: 'Kid astronaut. Good at everything.' },
  zazz: { id: 'zazz', name: 'Zazz', weight: 'medium', color: '#ff4fd8', trim: '#3a1140', blurb: 'Goggled space cat. All-rounder.' },
  mimi: { id: 'mimi', name: 'Mimi', weight: 'medium', color: '#2ee6c5', trim: '#ff9ec7', blurb: 'Octopus in a bowl. Smooth and steady.' },
  rook: { id: 'rook', name: 'Rook', weight: 'heavy', color: '#9d6bff', trim: '#d9d2ff', blurb: 'Horned bruiser. Fast and hard to shove.' },
  boulder: { id: 'boulder', name: 'Boulder', weight: 'heavy', color: '#ffb020', trim: '#4a3a2a', blurb: 'Rock golem. Slow to start, unstoppable after.' },
};

/** Accent colour per lobby seat — tells two of the same pilot apart. Distinct for common colour blindness. */
export const SEAT_COLORS: readonly string[] = [
  '#ff4d6d',
  '#4dd2ff',
  '#ffd23f',
  '#7dff6b',
  '#c77dff',
  '#ff9f43',
  '#f4f4f8',
  '#4d7cff',
];

export interface ItemInfo {
  id: ItemId;
  name: string;
  blurb: string;
  /** Signature colour for the icon and effects, hex. */
  color: string;
}

export const ITEMS: Record<ItemId, ItemInfo> = {
  [Item.None]: { id: Item.None, name: '', blurb: '', color: '#ffffff' },
  [Item.Turbo]: { id: Item.Turbo, name: 'Turbo Cell', blurb: 'A burst of speed.', color: '#ffb020' },
  [Item.TripleTurbo]: { id: Item.TripleTurbo, name: 'Triple Turbo', blurb: 'Three bursts of speed.', color: '#ff7a1a' },
  [Item.Bolt]: { id: Item.Bolt, name: 'Zap Bolt', blurb: 'Fires ahead and bounces off walls.', color: '#7dff6b' },
  [Item.Seeker]: { id: Item.Seeker, name: 'Seeker', blurb: 'Homes in on the racer ahead.', color: '#ff4d6d' },
  [Item.Mine]: { id: Item.Mine, name: 'Grav Mine', blurb: 'Drops behind you.', color: '#c77dff' },
  [Item.Shield]: { id: Item.Shield, name: 'Bubble Shield', blurb: 'Blocks one hit.', color: '#4dd2ff' },
  [Item.Pulse]: { id: Item.Pulse, name: 'Shock Pulse', blurb: 'Spins out everyone near you.', color: '#ffe14d' },
  [Item.Comet]: { id: Item.Comet, name: 'Comet Strike', blurb: 'Calls a comet onto the leader.', color: '#5a8dff' },
  [Item.Warp]: { id: Item.Warp, name: 'Warp Drive', blurb: 'Unstoppable autopilot dash.', color: '#ff4fd8' },
};

export interface UpgradeInfo {
  id: UpgradeId;
  name: string;
  blurb: string;
}

export const UPGRADES: Record<UpgradeId, UpgradeInfo> = {
  quickCharge: { id: 'quickCharge', name: 'Quick Charge', blurb: 'Drifts charge 30% faster.' },
  longBurn: { id: 'longBurn', name: 'Long Burn', blurb: 'Every boost lasts 25% longer.' },
  overclock: { id: 'overclock', name: 'Overclock', blurb: '+3% top speed.' },
  gripTires: { id: 'gripTires', name: 'Grip Tires', blurb: '+8% turning.' },
  launchControl: { id: 'launchControl', name: 'Launch Control', blurb: 'A start boost every race, no timing needed.' },
  spareShield: { id: 'spareShield', name: 'Spare Shield', blurb: 'Start every race holding a Bubble Shield.' },
  magnet: { id: 'magnet', name: 'Magnet', blurb: 'Grab item boxes from twice as far.' },
  luckyDip: { id: 'luckyDip', name: 'Lucky Dip', blurb: 'Items roll as if you were two places further back.' },
  plating: { id: 'plating', name: 'Plating', blurb: 'Spin-outs are 35% shorter.' },
  // (a soft hyphen: on a phone's narrow cards the long word may break there)
  slipstreamer: { id: 'slipstreamer', name: 'Slip\u00adstreamer', blurb: 'Slipstream charges twice as fast.' },
  allTerrain: { id: 'allTerrain', name: 'All-Terrain', blurb: 'Off-road slowdown halved.' },
  recycler: { id: 'recycler', name: 'Recycler', blurb: '25% chance an item is not used up.' },
};

/** Names for players who have not typed one. */
export const RANDOM_NAMES: readonly string[] = [
  'Turbo Otter',
  'Captain Zoom',
  'Moon Noodle',
  'Rocket Sock',
  'Star Pickle',
  'Nebula Ned',
  'Cosmo Kiwi',
  'Laser Llama',
  'Warp Waffle',
  'Astro Bean',
  'Pixel Comet',
  'Gravy Train',
  'Sonic Sprout',
  'Orbit Olive',
  'Zippy Quark',
  'Photon Pug',
];

/** Names for computer drivers are the pilots' own names. */
export const CUP_POINTS: readonly number[] = [15, 12, 10, 8, 6, 4, 2, 1];

/** Longest name we accept anywhere (typed, stored, or received over the network). */
export const MAX_NAME_LENGTH = 14;

/**
 * Trims, strips control characters and markup characters, and clamps a player name. Empty input
 * gives ''. (The UI must still set names with textContent, never innerHTML.)
 */
export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const stripped = raw.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f\ufeff<>&"'`]/g, '');
  return Array.from(stripped.trim()).slice(0, MAX_NAME_LENGTH).join('');
}
