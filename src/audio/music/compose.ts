/**
 * The arranger: (song, bar number, intensity, final lap) -> the notes of that bar. Pure, so the
 * structure of the score can be tested without any audio.
 *
 * Timeline: bars 0..INTRO_BARS-1 are the intro (the player loops them during the countdown), then
 * sections A and B of eight bars each alternate for ever. How many layers play depends on the
 * intensity (which the engine raises lap by lap); B always plays one level above A.
 */
import { clamp } from '@/core/math';
import type { Mood, SectionName, Song } from './song';
import { degreeToMidi } from './theory';

export const STEPS_PER_BAR = 16;
export const INTRO_BARS = 2;
export const SECTION_BARS = 8;
export const LOOP_BARS = SECTION_BARS * 2;
export const FINAL_TEMPO = 1.12;
/** Semitones the whole score rises by on the final lap. */
export const FINAL_LIFT = 2;
export const MAX_INTENSITY = 3;

export const DRUM_LAYERS = ['taiko', 'lowDrum', 'snare', 'hat', 'shaker', 'clack', 'impact', 'riser'] as const;
export const PITCHED_LAYERS = ['bass', 'ostinato', 'brass', 'pad', 'choir', 'lead'] as const;
export type DrumLayer = (typeof DRUM_LAYERS)[number];
export type PitchedLayer = (typeof PITCHED_LAYERS)[number];
export type Layer = DrumLayer | PitchedLayer;

export interface NoteEvent {
  layer: Layer;
  /** Sixteenth-note step inside the bar, 0..15. */
  step: number;
  /** Length in steps (may run past the end of the bar). */
  dur: number;
  /** MIDI note for pitched layers; 0 for drums. */
  midi: number;
  /** Loudness 0..1. */
  vel: number;
  /** Pitched chord layers: which voice of the layer (0..2). Drums: tuning in semitones. */
  voice: number;
}

export interface BarOptions {
  /** 0..3: how far the race has progressed (the engine uses lap - 1). */
  intensity: number;
  finalLap: boolean;
}

export interface BarPlan {
  section: 'intro' | SectionName;
  barInSection: number;
  /** Scale degree of the chord root. */
  chord: number;
  /** 0..3 after the section offset; 3 on the final lap. */
  level: number;
  layers: ReadonlySet<Layer>;
}

/** The level at which a layer joins, per mood. Layers not listed play from level 0. */
const ENTRY: Record<Mood, Partial<Record<Layer, number>>> = {
  city: { brass: 1, snare: 1, hat: 1, lead: 2, shaker: 2, choir: 3, clack: 9 },
  space: { brass: 1, snare: 1, choir: 2, lead: 2, shaker: 3, clack: 9 },
  jungle: { choir: 1, shaker: 1, snare: 1, brass: 2, lead: 2, hat: 3 },
  menu: { brass: 1, lead: 1, hat: 1, choir: 2, taiko: 2, snare: 9, shaker: 9, clack: 9 },
};

const INTRO_LAYERS: readonly Layer[] = ['pad', 'bass', 'lowDrum', 'hat', 'taiko', 'riser', 'brass', 'choir'];
const ALL_LAYERS: readonly Layer[] = [...DRUM_LAYERS, ...PITCHED_LAYERS];

export function stepSeconds(song: Song, finalLap: boolean): number {
  return 60 / (song.bpm * (finalLap ? FINAL_TEMPO : 1)) / 4;
}

/** The first bar of the section that contains `bar` (the intro counts as one section). */
export function sectionStart(bar: number): number {
  if (bar < INTRO_BARS) return 0;
  return INTRO_BARS + Math.floor((bar - INTRO_BARS) / SECTION_BARS) * SECTION_BARS;
}

export function planBar(song: Song, bar: number, options: BarOptions): BarPlan {
  if (bar < INTRO_BARS) {
    return { section: 'intro', barInSection: Math.max(0, bar), chord: 0, level: 0, layers: new Set(INTRO_LAYERS) };
  }
  const index = Math.floor((bar - INTRO_BARS) / SECTION_BARS);
  const section: SectionName = index % 2 === 0 ? 'A' : 'B';
  const barInSection = (bar - INTRO_BARS) % SECTION_BARS;
  const chord = song.prog[section][barInSection >> 1] as number;

  let level: number;
  if (options.finalLap) level = MAX_INTENSITY;
  // The menu theme has no laps: it simply builds up over its first three sections.
  else if (song.mood === 'menu') level = Math.min(2, index);
  else level = clamp(Math.floor(options.intensity) + (section === 'B' ? 1 : 0), 0, MAX_INTENSITY);

  const entry = ENTRY[song.mood];
  const layers = new Set<Layer>();
  for (const layer of ALL_LAYERS) {
    // "Every layer in" on the final lap, including the ones a mood normally leaves out.
    if (options.finalLap || (entry[layer] ?? 0) <= level) layers.add(layer);
  }
  return { section, barInSection, chord, level, layers };
}

/** Chord roots from the fifth degree up are played an octave lower so every register stays put. */
function fold(chord: number): number {
  return chord >= 5 ? chord - 7 : chord;
}

function note(layer: Layer, step: number, dur: number, midi: number, vel: number, voice = 0): NoteEvent {
  return { layer, step, dur, midi, vel, voice };
}

function composeIntro(song: Song, bar: number, lift: number): NoteEvent[] {
  const out: NoteEvent[] = [];
  const padRoot = song.root + 36 + lift;
  [0, 2, 4].forEach((degree, voice) => {
    out.push(note('pad', 0, 16, degreeToMidi(padRoot, song.scale, degree), 0.6, voice));
  });
  out.push(note('bass', 0, 16, song.root + lift, 0.7));
  out.push(note('lowDrum', 0, 4, 0, 0.6), note('lowDrum', 8, 4, 0, 0.45));
  out.push(note('hat', 4, 1, 0, 0.3), note('hat', 12, 1, 0, 0.3));
  if (song.mood === 'jungle') {
    [0, 4].forEach((degree, voice) => {
      out.push(note('choir', 0, 16, degreeToMidi(song.root + 24 + lift, song.scale, degree), 0.5, voice));
    });
  }
  if (bar % INTRO_BARS === INTRO_BARS - 1) {
    // The wind-up into GO.
    out.push(note('riser', 0, 16, 0, 0.8));
    [0, 4, 9].forEach((degree, voice) => {
      out.push(note('brass', 0, 15, degreeToMidi(song.root + 12 + lift, song.scale, degree), 0.6, voice));
    });
    out.push(note('taiko', 8, 2, 0, 0.6), note('taiko', 12, 2, 0, 0.75, 3), note('taiko', 14, 1, 0, 0.9, 5), note('taiko', 15, 1, 0, 1, 7));
  }
  return out;
}

export function composeBar(song: Song, bar: number, options: BarOptions): NoteEvent[] {
  const lift = options.finalLap ? FINAL_LIFT : 0;
  const plan = planBar(song, bar, options);
  if (plan.section === 'intro') return sortByStep(composeIntro(song, plan.barInSection, lift));

  const out: NoteEvent[] = [];
  const has = (layer: Layer) => plan.layers.has(layer);
  const chord = fold(plan.chord);
  const lastBar = plan.barInSection === SECTION_BARS - 1;
  const fillFrom = 8;

  if (plan.barInSection === 0 && has('impact')) out.push(note('impact', 0, 16, 0, 0.6 + 0.12 * plan.level));
  if (lastBar && has('riser')) out.push(note('riser', 0, 16, 0, 0.5 + 0.15 * plan.level));

  // --- drums ---
  const drums = song.drums;
  for (let step = 0; step < STEPS_PER_BAR; step++) {
    const inFill = lastBar && step >= fillFrom;
    if (has('taiko')) {
      if (inFill && song.mood !== 'menu') {
        // The fill: a run of rising, swelling hits into the next section.
        const t = (step - fillFrom) / (STEPS_PER_BAR - 1 - fillFrom);
        if (song.mood !== 'space' || step % 2 === 0 || step >= 13) {
          out.push(note('taiko', step, 1, 0, 0.5 + 0.5 * t, Math.round(t * 7)));
        }
      } else if ((drums.taiko[step] as number) > 0) {
        out.push(note('taiko', step, 2, 0, drums.taiko[step] as number, song.taikoTune[step] as number));
      } else if (options.finalLap && (song.finalTaiko[step] as number) > 0) {
        out.push(note('taiko', step, 1, 0, song.finalTaiko[step] as number, 5));
      }
    }
    if (has('lowDrum') && (drums.lowDrum[step] as number) > 0) out.push(note('lowDrum', step, 4, 0, drums.lowDrum[step] as number));
    if (has('snare')) {
      if (options.finalLap && lastBar && step >= 12) out.push(note('snare', step, 1, 0, 0.5 + 0.12 * (step - 12)));
      else if ((drums.snare[step] as number) > 0) out.push(note('snare', step, 2, 0, drums.snare[step] as number));
    }
    if (has('hat') && (drums.hat[step] as number) > 0) out.push(note('hat', step, 1, 0, drums.hat[step] as number));
    if (has('clack') && (drums.clack[step] as number) > 0) out.push(note('clack', step, 1, 0, drums.clack[step] as number));
    if (has('shaker')) {
      // Final lap: straight sixteenths whatever the pattern says.
      const vel = options.finalLap ? Math.max(drums.shaker[step] as number, step % 2 === 1 ? 0.6 : 0.4) : (drums.shaker[step] as number);
      if (vel > 0) out.push(note('shaker', step, 1, 0, vel));
    }
  }

  // --- bass: each note lasts until the next one ---
  if (has('bass')) {
    const bassMidi = degreeToMidi(song.root + lift, song.scale, chord);
    for (let step = 0; step < STEPS_PER_BAR; step++) {
      const vel = song.bass[step] as number;
      if (vel <= 0) continue;
      let end = step + 1;
      while (end < STEPS_PER_BAR && (song.bass[end] as number) <= 0) end++;
      out.push(note('bass', step, end - step, bassMidi, vel));
    }
  }

  // --- string ostinato ---
  if (has('ostinato')) {
    const base = song.root + 12 + lift;
    const tones = [chord, chord + 2, chord + 4, chord + 7];
    const dur = song.mood === 'city' || song.mood === 'jungle' ? 1 : 2;
    for (let step = 0; step < STEPS_PER_BAR; step++) {
      const o = song.ostinato[step];
      if (!o || o.vel <= 0) continue;
      out.push(note('ostinato', step, dur, degreeToMidi(base, song.scale, tones[o.tone] as number), o.vel));
    }
  }

  // --- sustained chords: brass (root, fifth, tenth), pad and choir (close triads) ---
  const secondBarOfChord = plan.barInSection % 2 === 1;
  if (has('brass')) {
    [chord, chord + 4, chord + 9].forEach((degree, voice) => {
      out.push(note('brass', 0, 15, degreeToMidi(song.root + 12 + lift, song.scale, degree), secondBarOfChord ? 1 : 0.75, voice));
    });
  }
  if (has('pad')) {
    [chord, chord + 2, chord + 4].forEach((degree, voice) => {
      out.push(note('pad', 0, 16, degreeToMidi(song.root + 36 + lift, song.scale, degree), 0.8, voice));
    });
  }
  if (has('choir')) {
    [chord, chord + 2, chord + 4].forEach((degree, voice) => {
      out.push(note('choir', 0, 16, degreeToMidi(song.root + 24 + lift, song.scale, degree), options.finalLap ? 1 : 0.8, voice));
    });
  }

  // --- lead theme ---
  if (has('lead')) {
    const first = plan.barInSection * STEPS_PER_BAR;
    for (const n of song.lead[plan.section]) {
      if (n.step < first || n.step >= first + STEPS_PER_BAR) continue;
      out.push(note('lead', n.step - first, n.dur, degreeToMidi(song.root + 24 + lift, song.scale, n.degree), 0.9));
    }
  }

  return sortByStep(out);
}

function sortByStep(events: NoteEvent[]): NoteEvent[] {
  return events.sort((a, b) => a.step - b.step);
}

export function isPitched(layer: Layer): layer is PitchedLayer {
  return (PITCHED_LAYERS as readonly string[]).includes(layer);
}
