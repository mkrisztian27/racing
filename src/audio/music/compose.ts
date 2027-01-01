/**
 * The arranger: (song, bar number, intensity, final lap) -> the notes of that bar. Pure, so the
 * structure of the score can be tested without any audio.
 *
 * Timeline: bars 0..INTRO_BARS-1 are the intro (the player loops them during the countdown), then
 * eight-bar sections for ever. Two themes, A and B, alternate, but no two neighbouring sections are
 * arranged alike: each takes its drum feel, brass part, lead part, string register and key from
 * FORM, a cycle of eight sections (64 bars, about two minutes), so a three-minute race never hears
 * the same sixteen bars twice in a row. How many layers play depends on the intensity (which the
 * engine raises lap by lap); B always plays one level above A.
 */
import { clamp } from '@/core/math';
import type { Mood, SectionName, Song } from './song';
import { degreeToMidi } from './theory';

export const STEPS_PER_BAR = 16;
export const INTRO_BARS = 2;
export const SECTION_BARS = 8;
/** The two themes come round every sixteen bars; their arrangement only every FORM_BARS. */
export const LOOP_BARS = SECTION_BARS * 2;
export const FINAL_TEMPO = 1.12;
/** Semitones the whole score rises by on the final lap. */
export const FINAL_LIFT = 2;
export const MAX_INTENSITY = 3;

export const DRUM_LAYERS = ['taiko', 'lowDrum', 'snare', 'hat', 'shaker', 'clack', 'impact', 'sub', 'riser'] as const;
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

/** How the drums treat a section. */
export type DrumFeel =
  /** The song's pattern as written. */
  | 'full'
  /** The pattern with doubles squeezed in between. */
  | 'drive'
  /** A breakdown: one hit a bar, no snare, sticks or shakers. */
  | 'half'
  /** Starts as a breakdown, then quarters, eighths and sixteenths climb into the next section. */
  | 'build';
/** Slow two-bar swells, short accents with the drums, or silence that grows into one long swell. */
export type BrassPart = 'swell' | 'stabs' | 'pedal';
/** The theme as written, an octave down in the horns, only its answering phrases, or not at all. */
export type LeadPart = 'plain' | 'low' | 'answer' | 'rest';

export interface Arrangement {
  theme: SectionName;
  drums: DrumFeel;
  brass: BrassPart;
  lead: LeadPart;
  /** The string figure an octave higher. */
  stringsUp: boolean;
  /** Semitones the whole section is moved by (the bridge sits a minor third above home). */
  shift: number;
}

const arrange = (theme: SectionName, drums: DrumFeel, brass: BrassPart, lead: LeadPart, stringsUp = false, shift = 0): Arrangement => ({
  theme,
  drums,
  brass,
  lead,
  stringsUp,
  shift,
});

/** The race themes: statement, drive, restatement, breakdown, a bridge in a higher key, and a build home. */
export const FORM: readonly Arrangement[] = [
  arrange('A', 'full', 'swell', 'plain'),
  arrange('B', 'drive', 'stabs', 'plain', true),
  arrange('A', 'drive', 'stabs', 'low', true),
  arrange('B', 'half', 'pedal', 'rest'),
  arrange('A', 'drive', 'swell', 'plain', true, 3),
  arrange('B', 'full', 'swell', 'low', false, 3),
  arrange('A', 'build', 'pedal', 'answer'),
  arrange('B', 'full', 'stabs', 'answer'),
];
/** The final lap never lets up: no breakdowns, the drums always driving. */
export const FINAL_FORM: readonly Arrangement[] = [
  arrange('A', 'drive', 'swell', 'plain', true),
  arrange('B', 'drive', 'stabs', 'plain', true),
  arrange('A', 'drive', 'stabs', 'low'),
  arrange('B', 'drive', 'swell', 'plain'),
];
/** The menus stay calm: no driving drums, no accents, but still a different section every time. */
export const MENU_FORM: readonly Arrangement[] = [
  arrange('A', 'full', 'swell', 'plain'),
  arrange('B', 'full', 'swell', 'plain', true),
  arrange('A', 'half', 'pedal', 'low'),
  arrange('B', 'full', 'swell', 'answer'),
  arrange('A', 'full', 'pedal', 'plain', true),
  arrange('B', 'half', 'swell', 'rest'),
];
export const FORM_BARS = FORM.length * SECTION_BARS;

export function formFor(mood: Mood, finalLap: boolean): readonly Arrangement[] {
  if (mood === 'menu') return MENU_FORM;
  return finalLap ? FINAL_FORM : FORM;
}

export interface BarPlan {
  section: 'intro' | SectionName;
  /** How this section is arranged; null in the intro. */
  arrangement: Arrangement | null;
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
    return { section: 'intro', arrangement: null, barInSection: Math.max(0, bar), chord: 0, level: 0, layers: new Set(INTRO_LAYERS) };
  }
  const index = Math.floor((bar - INTRO_BARS) / SECTION_BARS);
  const form = formFor(song.mood, options.finalLap);
  const arrangement = form[index % form.length] as Arrangement;
  const section = arrangement.theme;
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
  return { section, arrangement, barInSection, chord, level, layers };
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

/** Velocity of the climb in a 'build' section: nothing, then quarters, eighths and sixteenths. */
function buildHit(barInSection: number, step: number): number {
  if (barInSection < 4) return 0;
  const every = barInSection < 6 ? 4 : barInSection === 6 ? 2 : 1;
  if (step % every !== 0) return 0;
  const t = ((barInSection - 4) * STEPS_PER_BAR + step) / (4 * STEPS_PER_BAR);
  return 0.35 + 0.65 * t;
}

export function composeBar(song: Song, bar: number, options: BarOptions): NoteEvent[] {
  const plan = planBar(song, bar, options);
  const arr = plan.arrangement;
  if (plan.section === 'intro' || !arr) return sortByStep(composeIntro(song, plan.barInSection, options.finalLap ? FINAL_LIFT : 0));

  const lift = (options.finalLap ? FINAL_LIFT : 0) + arr.shift;
  const out: NoteEvent[] = [];
  const has = (layer: Layer) => plan.layers.has(layer);
  const chord = fold(plan.chord);
  const inBar = plan.barInSection;
  const lastBar = inBar === SECTION_BARS - 1;
  const fillFrom = 8;
  const sparse = arr.drums === 'half' || (arr.drums === 'build' && inBar < 4);
  const building = arr.drums === 'build' && inBar >= 4;
  const driving = arr.drums === 'drive';
  const index = Math.floor((bar - INTRO_BARS) / SECTION_BARS);

  // Every section opens with a hit and the floor dropping away, and is announced by a riser:
  // a long one over two bars out of a breakdown, one bar otherwise.
  if (inBar === 0 && has('impact')) out.push(note('impact', 0, 16, 0, Math.min(1, 0.6 + 0.12 * plan.level)));
  if (inBar === 0 && has('sub')) out.push(note('sub', 0, 16, 0, Math.min(1, 0.7 + 0.1 * plan.level)));
  const longRiser = arr.drums === 'half' || arr.drums === 'build';
  if (has('riser')) {
    if (longRiser && inBar === SECTION_BARS - 2) out.push(note('riser', 0, 32, 0, Math.min(1, 0.6 + 0.15 * plan.level)));
    else if (!longRiser && lastBar) out.push(note('riser', 0, 16, 0, Math.min(1, 0.5 + 0.15 * plan.level)));
  }

  // --- drums ---
  const drums = song.drums;
  // A shorter fill half-way through every other section keeps four-bar phrases apart.
  const midFill = inBar === 3 && index % 2 === 1 && !sparse && !building && song.mood !== 'menu';
  for (let step = 0; step < STEPS_PER_BAR; step++) {
    const inFill = lastBar && step >= fillFrom;
    if (has('taiko')) {
      const written = drums.taiko[step] as number;
      if (inFill && song.mood !== 'menu' && !building) {
        // The fill: a run of rising, swelling hits into the next section.
        const t = (step - fillFrom) / (STEPS_PER_BAR - 1 - fillFrom);
        if (song.mood !== 'space' || step % 2 === 0 || step >= 13) {
          out.push(note('taiko', step, 1, 0, 0.5 + 0.5 * t, Math.round(t * 7)));
        }
      } else if (building) {
        const vel = buildHit(inBar, step);
        if (vel > 0) out.push(note('taiko', step, 1, 0, vel, Math.round(vel * 5)));
      } else if (midFill && step >= 12) {
        out.push(note('taiko', step, 1, 0, 0.55 + 0.1 * (step - 12), (step - 12) * 2));
      } else if (sparse) {
        if (step === 0) out.push(note('taiko', 0, 2, 0, 0.9, 0));
      } else if (written > 0) {
        out.push(note('taiko', step, 2, 0, written, song.taikoTune[step] as number));
      } else if ((driving || options.finalLap) && (song.finalTaiko[step] as number) > 0) {
        out.push(note('taiko', step, 1, 0, (song.finalTaiko[step] as number) * (options.finalLap ? 1 : 0.8), 5));
      }
    }
    if (has('lowDrum')) {
      const written = sparse || building ? (step === 0 ? 1 : 0) : (drums.lowDrum[step] as number);
      if (written > 0) out.push(note('lowDrum', step, 4, 0, written));
      // Final lap: the low drum on every beat, whatever the pattern says.
      else if (options.finalLap && step % 4 === 0) out.push(note('lowDrum', step, 4, 0, 0.6));
    }
    if (has('snare') && !sparse) {
      if (building) {
        if (lastBar && step >= 8) out.push(note('snare', step, 1, 0, 0.4 + 0.07 * (step - 8)));
      } else if (options.finalLap && lastBar && step >= 12) out.push(note('snare', step, 1, 0, 0.5 + 0.12 * (step - 12)));
      else if ((drums.snare[step] as number) > 0) out.push(note('snare', step, 2, 0, drums.snare[step] as number));
    }
    if (has('hat') && !sparse) {
      const written = drums.hat[step] as number;
      if (written > 0) out.push(note('hat', step, 1, 0, written));
      else if (driving && step % 2 === 0 && song.mood !== 'space') out.push(note('hat', step, 1, 0, 0.35));
    }
    if (has('clack') && !sparse && !building && (drums.clack[step] as number) > 0) out.push(note('clack', step, 1, 0, drums.clack[step] as number));
    if (has('shaker') && !sparse) {
      // Final lap: straight sixteenths whatever the pattern says.
      const vel = options.finalLap ? Math.max(drums.shaker[step] as number, step % 2 === 1 ? 0.6 : 0.4) : (drums.shaker[step] as number);
      if (vel > 0) out.push(note('shaker', step, 1, 0, vel));
    }
  }

  // --- bass: each note lasts until the next one; a breakdown holds one long note ---
  if (has('bass')) {
    const bassMidi = degreeToMidi(song.root + lift, song.scale, chord);
    if (sparse) {
      out.push(note('bass', 0, 16, bassMidi, 0.9));
    } else {
      for (let step = 0; step < STEPS_PER_BAR; step++) {
        const vel = song.bass[step] as number;
        if (vel <= 0) continue;
        let end = step + 1;
        while (end < STEPS_PER_BAR && (song.bass[end] as number) <= 0) end++;
        out.push(note('bass', step, end - step, bassMidi, vel));
      }
    }
  }

  // --- string ostinato ---
  if (has('ostinato')) {
    const base = song.root + 12 + lift + (arr.stringsUp ? 12 : 0);
    const tones = [chord, chord + 2, chord + 4, chord + 7];
    const broad = song.mood === 'space' || song.mood === 'menu';
    // The station's broad eighths fill in to running sixteenths once the race has heated up.
    const fillIn = song.mood === 'space' && (plan.level >= 2 || driving);
    const soft = sparse ? 0.7 : 1;
    let previous = -1;
    for (let step = 0; step < STEPS_PER_BAR; step++) {
      const o = song.ostinato[step];
      if (o && o.vel > 0) {
        previous = degreeToMidi(base, song.scale, tones[o.tone] as number);
        out.push(note('ostinato', step, broad && !fillIn ? 2 : 1, previous, o.vel * soft));
      } else if (fillIn && previous >= 0) {
        out.push(note('ostinato', step, 1, previous, 0.4 * soft));
      }
    }
  }

  // --- brass (root, fifth, tenth) ---
  if (has('brass')) {
    const brassChord = (step: number, dur: number, vel: number) => {
      [chord, chord + 4, chord + 9].forEach((degree, voice) => {
        out.push(note('brass', step, dur, degreeToMidi(song.root + 12 + lift, song.scale, degree), vel, voice));
      });
    };
    const firstBarOfChord = inBar % 2 === 0;
    // The last swell of a section runs over the bar line, so it is still opening as the next one lands.
    const intoNext = inBar === SECTION_BARS - 2;
    if (arr.brass === 'swell') {
      // One slow swell per chord, each a little stronger than the one before.
      if (firstBarOfChord) brassChord(0, intoNext ? 38 : 30, 0.7 + 0.1 * (inBar >> 1));
    } else if (arr.brass === 'pedal') {
      // Nothing, then two swells that grow out of the breakdown.
      if (inBar === 4) brassChord(0, 30, 0.6);
      else if (intoNext) brassChord(0, 38, 1);
    } else if (intoNext) {
      brassChord(0, 38, 1);
    } else if (!lastBar) {
      // Accents with the big drums.
      for (let step = 0; step < STEPS_PER_BAR; step++) {
        if (step === 0 || (drums.taiko[step] as number) >= 0.75) brassChord(step, step === 0 ? 3 : 2, step === 0 ? 1 : 0.8);
      }
    }
  }
  // --- pad and choir (close triads) ---
  if (has('pad')) {
    [chord, chord + 2, chord + 4].forEach((degree, voice) => {
      out.push(note('pad', 0, 16, degreeToMidi(song.root + 36 + lift, song.scale, degree), 0.8, voice));
    });
  }
  if (has('choir')) {
    [chord, chord + 2, chord + 4].forEach((degree, voice) => {
      out.push(note('choir', 0, 16, degreeToMidi(song.root + 24 + lift, song.scale, degree), options.finalLap || sparse ? 1 : 0.8, voice));
    });
  }

  // --- lead theme ---
  if (has('lead') && arr.lead !== 'rest') {
    const first = inBar * STEPS_PER_BAR;
    // 'answer': only the second and fourth phrase (bars 2-3 and 6-7), replying to the brass.
    const speaks = arr.lead !== 'answer' || (inBar >> 1) % 2 === 1;
    const leadRoot = song.root + 24 + lift - (arr.lead === 'low' ? 12 : 0);
    if (speaks) {
      for (const n of song.lead[plan.section]) {
        if (n.step < first || n.step >= first + STEPS_PER_BAR) continue;
        out.push(note('lead', n.step - first, n.dur, degreeToMidi(leadRoot, song.scale, n.degree), 0.9));
      }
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
