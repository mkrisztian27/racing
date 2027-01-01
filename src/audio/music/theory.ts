/** Scales and pitch helpers for the generated score. Pure. */
import type { MusicDef } from '@/core/track';

export type ScaleName = MusicDef['scale'];

/** Semitones above the root for each of the seven scale degrees. */
export const SCALES: Record<ScaleName, readonly number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
};

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** MIDI note of a scale degree; degrees below 0 and above 6 wrap into other octaves. */
export function degreeToMidi(root: number, scale: readonly number[], degree: number): number {
  const octave = Math.floor(degree / 7);
  const index = degree - octave * 7;
  return root + 12 * octave + (scale[index] as number);
}

/** Semitones between the root and the fifth of the triad built on a scale degree. */
function fifthOf(scale: readonly number[], degree: number): number {
  return degreeToMidi(0, scale, degree + 4) - degreeToMidi(0, scale, degree);
}

/** Diminished triads sound weak under a heroic theme, so progressions skip them. */
export function isDiminished(scale: readonly number[], degree: number): boolean {
  return fifthOf(scale, ((degree % 7) + 7) % 7) === 6;
}

/**
 * The scale degree nearest to `degree` that belongs to the triad on `chord` (root, third or fifth,
 * in any octave). Ties go downwards, which keeps melodies from drifting up.
 */
export function snapToChord(degree: number, chord: number): number {
  for (let off = 0; off < 4; off++) {
    for (const candidate of [degree - off, degree + off]) {
      const rel = (((candidate - chord) % 7) + 7) % 7;
      if (rel === 0 || rel === 2 || rel === 4) return candidate;
    }
  }
  return degree;
}
