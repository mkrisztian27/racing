/** Builds a kart's KartMods from its pilot's weight class and its cup upgrades (design §6.5, §6.8). */
import { PILOTS } from '@/core/catalog';
import type { KartMods } from '@/core/sim';
import type { PilotId, UpgradeId } from '@/core/types';
import { CLASS_STATS } from './tuning';

export function baseMods(pilot: PilotId): KartMods {
  const stats = CLASS_STATS[PILOTS[pilot].weight];
  return {
    topSpeed: stats.topSpeed,
    accel: stats.accel,
    turn: stats.turn,
    weight: stats.weight,
    driftCharge: 1,
    boostDuration: 1,
    spinDuration: 1,
    slipCharge: 1,
    offroadPenalty: 1,
    boxRadius: 1,
    itemRankShift: 0,
    startBoost: false,
    startShield: false,
    recycle: 0,
  };
}

export function applyUpgrade(mods: KartMods, upgrade: UpgradeId): void {
  switch (upgrade) {
    case 'quickCharge':
      mods.driftCharge *= 1.3;
      break;
    case 'longBurn':
      mods.boostDuration *= 1.25;
      break;
    case 'overclock':
      mods.topSpeed *= 1.03;
      break;
    case 'gripTires':
      mods.turn *= 1.08;
      break;
    case 'launchControl':
      mods.startBoost = true;
      break;
    case 'spareShield':
      mods.startShield = true;
      break;
    case 'magnet':
      mods.boxRadius *= 2;
      break;
    case 'luckyDip':
      mods.itemRankShift += 2;
      break;
    case 'plating':
      mods.spinDuration *= 0.65;
      break;
    case 'slipstreamer':
      mods.slipCharge *= 2;
      break;
    case 'allTerrain':
      mods.offroadPenalty *= 0.5;
      break;
    case 'recycler':
      mods.recycle = 1 - (1 - mods.recycle) * 0.75;
      break;
  }
}

export function buildMods(pilot: PilotId, upgrades: readonly UpgradeId[]): KartMods {
  const mods = baseMods(pilot);
  for (const u of upgrades) applyUpgrade(mods, u);
  return mods;
}
