/**
 * What the menus print about each track. The UI may only import `core`, so it cannot read the
 * track files; this table mirrors the names and difficulty in design §6.7.
 */
import type { CpuLevel, SpeedClass, TrackId } from '@/core/types';
import type { Choice } from './controls';

export interface TrackCardInfo {
  id: TrackId;
  name: string;
  blurb: string;
  difficulty: 1 | 2 | 3;
  difficultyLabel: string;
}

export const TRACK_CARDS: Record<TrackId, TrackCardInfo> = {
  megacity: {
    id: 'megacity',
    name: 'Neon Heights',
    blurb: 'Rain-slick streets between the towers.',
    difficulty: 1,
    difficultyLabel: 'Easy',
  },
  orbital: {
    id: 'orbital',
    name: 'Halo Station',
    blurb: 'Race around the inside of the ring.',
    difficulty: 2,
    difficultyLabel: 'Medium',
  },
  alien: {
    id: 'alien',
    name: 'Glowmoss Canyon',
    blurb: 'Narrow, twisty and full of surprises.',
    difficulty: 3,
    difficultyLabel: 'Hard',
  },
};

export const MODE_CHOICES: readonly Choice<'single' | 'cup'>[] = [
  { value: 'single', label: 'Single race' },
  { value: 'cup', label: 'Nebula Cup' },
];
export const SPEED_CHOICES: readonly Choice<SpeedClass>[] = [
  { value: 'cruise', label: 'Cruise' },
  { value: 'race', label: 'Race' },
  { value: 'hyper', label: 'Hyper' },
];
export const CPU_CHOICES: readonly Choice<CpuLevel>[] = [
  { value: 'easy', label: 'Easy' },
  { value: 'normal', label: 'Normal' },
  { value: 'hard', label: 'Hard' },
];

export function labelOf<T extends string>(choices: readonly Choice<T>[], value: T): string {
  return choices.find((c) => c.value === value)?.label ?? value;
}
