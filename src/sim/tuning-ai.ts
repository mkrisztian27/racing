/** Computer-driver numbers (design §6.3). Starting values: tune against the automated races. */
import type { CpuLevel } from '@/core/types';

export const CPU: Record<CpuLevel, { speed: number; mistakes: number; drift: boolean; itemSkill: number; reaction: number }> = {
  easy: { speed: 0.9, mistakes: 1, drift: false, itemSkill: 0.4, reaction: 0.35 },
  normal: { speed: 0.96, mistakes: 0.5, drift: true, itemSkill: 0.7, reaction: 0.2 },
  hard: { speed: 1, mistakes: 0.15, drift: true, itemSkill: 1, reaction: 0.1 },
};
/** Mild rubber band for computer drivers: top-speed change at most this far ahead of / behind the humans. */
export const CPU_RUBBER_BAND = 0.05;
