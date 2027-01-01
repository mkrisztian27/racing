/** The sound of each mood: levels, filters and wave shapes for the score's instruments. */
import type { Layer } from './compose';
import type { Mood } from './song';

export interface Formant {
  freq: number;
  q: number;
  gain: number;
}

export interface Palette {
  /** Loudness of each layer on the music bus. */
  level: Record<Layer, number>;
  /** How much of each layer goes to the hall. */
  verb: Partial<Record<Layer, number>>;
  /** Harmonic amplitudes of the pad's wave (first entry = fundamental). */
  padWave: readonly number[];
  padCutoff: number;
  /** The vowel of the voices. */
  formants: readonly Formant[];
  /** Ostinato filter: resting cutoff and how far an accent opens it. */
  stringsCutoff: number;
  stringsBite: number;
  /** Brass filter at the top of a swell. */
  brassOpen: number;
  leadCutoff: number;
  /** Playback-rate multiplier for the tuned drums (lower = bigger). */
  drumTune: number;
}

const AH: readonly Formant[] = [
  { freq: 700, q: 7, gain: 1 },
  { freq: 1150, q: 8, gain: 0.5 },
  { freq: 2800, q: 9, gain: 0.18 },
];
/** A hollow, closed vowel: the eerie voices of the canyon. */
const OO: readonly Formant[] = [
  { freq: 340, q: 8, gain: 1 },
  { freq: 820, q: 10, gain: 0.45 },
  { freq: 2500, q: 10, gain: 0.1 },
];

/**
 * Balanced by measurement (e2e/audio-measure.cjs): as merged, four fifths of the energy sat below
 * 150 Hz and the string figure carried under 5%, so the drums were all anyone heard. The drums
 * still lead, but brass and strings now each hold a real share.
 */
const BASE_LEVEL: Record<Layer, number> = {
  taiko: 0.56,
  lowDrum: 0.32,
  snare: 0.36,
  hat: 0.3,
  shaker: 0.24,
  clack: 0.22,
  impact: 0.6,
  sub: 0.42,
  riser: 0.22,
  bass: 0.14,
  ostinato: 0.36,
  brass: 0.33,
  pad: 0.04,
  choir: 0.32,
  lead: 0.2,
};

const BASE_VERB: Partial<Record<Layer, number>> = {
  taiko: 0.5,
  lowDrum: 0.3,
  snare: 0.6,
  hat: 0.1,
  shaker: 0.1,
  clack: 0.5,
  impact: 0.7,
  riser: 0.5,
  bass: 0.05,
  ostinato: 0.3,
  brass: 0.5,
  pad: 0.8,
  choir: 0.9,
  lead: 0.55,
};

const BRIGHT_SAW = [1, 0.5, 0.33, 0.25, 0.2, 0.16, 0.14, 0.12, 0.1, 0.09];
/** Drawbar-like: strong octaves and a fifth, like a pipe organ. */
const ORGAN = [1, 0.9, 0.55, 0.7, 0, 0.35, 0, 0.45, 0, 0, 0, 0.2];

export const PALETTES: Record<Mood, Palette> = {
  city: {
    level: { ...BASE_LEVEL, ostinato: 0.4, hat: 0.32 },
    verb: BASE_VERB,
    padWave: BRIGHT_SAW,
    padCutoff: 5200,
    formants: AH,
    stringsCutoff: 1600,
    stringsBite: 4600,
    brassOpen: 3200,
    leadCutoff: 3400,
    drumTune: 1,
  },
  space: {
    level: { ...BASE_LEVEL, pad: 0.08, taiko: 0.62, lowDrum: 0.4, snare: 0.4, ostinato: 0.3, brass: 0.35 },
    verb: { ...BASE_VERB, taiko: 0.8, snare: 0.9, lowDrum: 0.5, ostinato: 0.5 },
    padWave: ORGAN,
    padCutoff: 3800,
    formants: AH,
    stringsCutoff: 1000,
    stringsBite: 2400,
    brassOpen: 2300,
    leadCutoff: 2400,
    drumTune: 0.84,
  },
  jungle: {
    level: { ...BASE_LEVEL, taiko: 0.56, clack: 0.26, choir: 0.42, pad: 0.035 },
    verb: { ...BASE_VERB, taiko: 0.6, choir: 1 },
    padWave: BRIGHT_SAW,
    padCutoff: 3200,
    formants: OO,
    stringsCutoff: 1300,
    stringsBite: 3600,
    brassOpen: 2600,
    leadCutoff: 2800,
    drumTune: 1.12,
  },
  menu: {
    level: { ...BASE_LEVEL, taiko: 0.32, lowDrum: 0.3, hat: 0.24, ostinato: 0.2, brass: 0.22, pad: 0.06, lead: 0.17, impact: 0.3, sub: 0.2, riser: 0.1 },
    verb: { ...BASE_VERB, ostinato: 0.5 },
    padWave: BRIGHT_SAW,
    padCutoff: 3600,
    formants: AH,
    stringsCutoff: 800,
    stringsBite: 1500,
    brassOpen: 1500,
    leadCutoff: 1900,
    drumTune: 0.94,
  },
};
