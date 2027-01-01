/**
 * Turns a MusicDef into a Song: the chord progressions, the ostinato figure, the lead theme and
 * the drum patterns, all derived from the seed by the rules below. Pure and deterministic.
 *
 * Nothing here is transcribed from existing music: progressions are random walks over the scale's
 * triads, and themes are built from rhythm cells and stepwise contours drawn from the seed.
 */
import { Rng } from '@/core/rng';
import type { MusicDef } from '@/core/track';
import { isDiminished, SCALES, snapToChord, type ScaleName } from './theory';

export type Mood = MusicDef['mood'] | 'menu';
export type SectionName = 'A' | 'B';

export interface SongDef {
  bpm: number;
  root: number;
  scale: ScaleName;
  mood: Mood;
  seed: number;
}

/** The calmer heroic theme behind the menus. */
export const MENU_SONG: SongDef = { bpm: 84, root: 38, scale: 'dorian', mood: 'menu', seed: 2027 };

export interface OstinatoStep {
  /** 0 = rest. */
  vel: number;
  /** Which chord tone: 0 root, 1 third, 2 fifth, 3 octave. */
  tone: number;
}

export interface LeadNote {
  /** Sixteenth-note step inside the eight-bar section, 0..127. */
  step: number;
  dur: number;
  /** Scale degree relative to the song root (may leave 0..6). */
  degree: number;
}

export type PatternLayer = 'taiko' | 'lowDrum' | 'snare' | 'hat' | 'clack' | 'shaker';

export interface Song {
  mood: Mood;
  bpm: number;
  root: number;
  scaleName: ScaleName;
  scale: readonly number[];
  seed: number;
  /** Chord root degrees; each chord lasts two bars, four chords per section. */
  prog: Record<SectionName, number[]>;
  /** One bar of the string figure, sixteen steps. */
  ostinato: OstinatoStep[];
  lead: Record<SectionName, LeadNote[]>;
  /** Velocity per sixteenth step (0 = silent), one bar. */
  drums: Record<PatternLayer, number[]>;
  /** Tuning of each taiko hit in semitones, so the pattern has high and low drums. */
  taikoTune: number[];
  /** Bass rhythm: velocity per step; a note lasts until the next one. */
  bass: number[];
  /** Extra hits that only play on the final lap. */
  finalTaiko: number[];
}

const STEPS = 16;

// ---- progressions ------------------------------------------------------------------------------

/** Root movements (in scale steps upwards) and how much each is favoured. */
const MOVES: readonly (readonly [number, number])[] = [
  [6, 3], // down a step
  [5, 3], // down a third
  [2, 2], // up a third
  [3, 2], // up a fourth
  [4, 1.5], // up a fifth
  [1, 1.5], // up a step
];

function nextChord(rng: Rng, scale: readonly number[], from: number, avoid: readonly number[]): number {
  const options: number[] = [];
  const weights: number[] = [];
  for (const [move, weight] of MOVES) {
    const degree = (from + move) % 7;
    if (isDiminished(scale, degree) || avoid.includes(degree)) continue;
    options.push(degree);
    weights.push(weight);
  }
  if (options.length === 0) return 0;
  return options[rng.weighted(weights)] as number;
}

/** Four chords: a chosen start, two steps of the walk, and an ending that leans back to the tonic. */
function progression(rng: Rng, scale: readonly number[], starts: readonly number[], ends: readonly number[]): number[] {
  const usable = (list: readonly number[]) => list.filter((d) => !isDiminished(scale, d));
  const first = rng.pick(usable(starts).length > 0 ? usable(starts) : [0]);
  const second = nextChord(rng, scale, first, [first]);
  const third = nextChord(rng, scale, second, [second, first]);
  const lastOptions = usable(ends).filter((d) => d !== third);
  const last = lastOptions.length > 0 ? rng.pick(lastOptions) : nextChord(rng, scale, third, [third]);
  return [first, second, third, last];
}

// ---- ostinato ----------------------------------------------------------------------------------

const CITY_ACCENTS: readonly (readonly number[])[] = [
  [0, 3, 6, 10, 12],
  [0, 3, 8, 11, 14],
  [0, 6, 8, 12, 14],
];

/** `hits` onsets spread as evenly as possible over sixteen steps, then rotated. */
function spread(hits: number, rotate: number): boolean[] {
  const out: boolean[] = new Array<boolean>(STEPS).fill(false);
  for (let i = 0; i < hits; i++) out[(Math.floor((i * STEPS) / hits) + rotate) % STEPS] = true;
  return out;
}

function differentTone(rng: Rng, previous: number): number {
  const options = [0, 1, 2, 3].filter((t) => t !== previous);
  return rng.pick(options);
}

function buildOstinato(rng: Rng, mood: Mood): OstinatoStep[] {
  const steps: OstinatoStep[] = [];
  for (let i = 0; i < STEPS; i++) steps.push({ vel: 0, tone: 0 });

  if (mood === 'city') {
    // Relentless sixteenths: a four-note cell three times, then a varied ending.
    const cell = [0];
    for (let i = 1; i < 4; i++) cell.push(differentTone(rng, cell[i - 1] as number));
    const ending = [cell[0] as number, cell[2] as number, cell[1] as number, differentTone(rng, cell[1] as number)];
    const accents = rng.pick(CITY_ACCENTS);
    for (let i = 0; i < STEPS; i++) {
      const source = i < 12 ? cell : ending;
      (steps[i] as OstinatoStep).tone = source[i % 4] as number;
      (steps[i] as OstinatoStep).vel = accents.includes(i) ? 1 : 0.55;
    }
  } else if (mood === 'jungle') {
    // Syncopated: an uneven spread of hits with the weight on the off-beats.
    const mask = spread(9 + rng.int(3), rng.int(3));
    mask[0] = true;
    let tone = 0;
    for (let i = 0; i < STEPS; i++) {
      if (!mask[i]) continue;
      (steps[i] as OstinatoStep).tone = tone;
      (steps[i] as OstinatoStep).vel = i % 4 === 2 || i % 4 === 3 ? 1 : 0.6;
      tone = differentTone(rng, tone);
    }
  } else {
    // Space and menu: broad eighth-note arpeggios that rise and fall.
    let tone = 0;
    let direction = 1;
    for (let i = 0; i < STEPS; i += 2) {
      (steps[i] as OstinatoStep).tone = tone;
      (steps[i] as OstinatoStep).vel = i === 0 ? 1 : i % 8 === 0 ? 0.8 : 0.55;
      if (tone === 3) direction = -1;
      else if (tone === 0) direction = 1;
      else if (rng.chance(0.25)) direction = -direction;
      tone += direction;
    }
  }
  return steps;
}

// ---- lead theme --------------------------------------------------------------------------------

/** One-bar rhythm cells (note lengths in sixteenths, summing to 16) per mood. */
const CELLS: Record<Mood, readonly (readonly number[])[]> = {
  city: [[8, 4, 4], [6, 6, 4], [4, 4, 8], [12, 4], [6, 2, 8]],
  space: [[16], [12, 4], [8, 8], [10, 6]],
  jungle: [[3, 3, 2, 8], [6, 2, 4, 4], [3, 5, 8], [3, 3, 10]],
  menu: [[8, 8], [12, 4], [8, 4, 4], [6, 2, 8]],
};

const CONTOUR_MOVES = [-2, -1, 1, 2, 3];
const CONTOUR_WEIGHTS = [1.5, 3, 3, 1.5, 1];
const LEAD_LOW = -2;
const LEAD_HIGH = 11;

/**
 * An eight-bar theme: one two-bar phrase (rhythm + contour) stated four times, each time starting
 * a step away and bent onto the chord underneath, so it reads as statement, sequence and answer.
 */
function buildLead(rng: Rng, mood: Mood, chords: readonly number[], invert: boolean): LeadNote[] {
  const cells = CELLS[mood];
  const rhythm = [...rng.pick(cells), ...rng.pick(cells)];
  const moves: number[] = [];
  for (let i = 1; i < rhythm.length; i++) {
    const move = CONTOUR_MOVES[rng.weighted(CONTOUR_WEIGHTS)] as number;
    moves.push(invert ? -move : move);
  }
  let start = rng.pick([4, 7, 2]);
  const notes: LeadNote[] = [];

  for (let phrase = 0; phrase < 4; phrase++) {
    const chord = chords[phrase] as number;
    let degree = snapToChord(start, chord);
    let step = phrase * 32;
    for (let i = 0; i < rhythm.length; i++) {
      const length = rhythm[i] as number;
      if (i > 0) degree += moves[i - 1] as number;
      if (degree > LEAD_HIGH) degree -= 7;
      if (degree < LEAD_LOW) degree += 7;
      const isLast = i === rhythm.length - 1;
      // Long notes and phrase endings must sit on the harmony; short ones may pass through.
      if (length >= 6 || isLast) degree = snapToChord(degree, chord);
      // A breath before the next phrase.
      const dur = isLast && length >= 4 ? length - 2 : length;
      notes.push({ step, dur, degree });
      step += length;
    }
    start += rng.pick([-1, 1, 2, -2]);
    if (start > 8) start -= 4;
    if (start < 0) start += 4;
  }
  return notes;
}

// ---- drums -------------------------------------------------------------------------------------

function pattern(hits: Record<number, number>): number[] {
  const out: number[] = new Array<number>(STEPS).fill(0);
  for (const key of Object.keys(hits)) out[Number(key)] = hits[Number(key)] as number;
  return out;
}

/** Adds `count` quieter hits on steps taken from `pool` that are still empty. */
function ghost(rng: Rng, target: number[], pool: readonly number[], count: number, vel: number): void {
  const free = rng.shuffle(pool.filter((s) => target[s] === 0));
  for (let i = 0; i < count && i < free.length; i++) target[free[i] as number] = vel;
}

function buildDrums(rng: Rng, mood: Mood): Pick<Song, 'drums' | 'taikoTune' | 'bass' | 'finalTaiko'> {
  const silent = () => new Array<number>(STEPS).fill(0);
  let taiko = silent();
  let lowDrum = silent();
  let snare = silent();
  let hat = silent();
  let clack = silent();
  let shaker = silent();
  let bass = silent();
  const taikoTune = silent();

  if (mood === 'city') {
    taiko = pattern({ 0: 1, 8: 0.9 });
    ghost(rng, taiko, [3, 6, 10, 11, 14], 3, 0.6);
    lowDrum = pattern({ 0: 1, 4: 0.7, 8: 0.9, 12: 0.7 }); // the pulse
    snare = pattern({ 4: 0.8, 12: 1 });
    hat = pattern({ 2: 0.6, 6: 0.5, 10: 0.6, 14: 0.5 });
    shaker = pattern({ 1: 0.4, 3: 0.5, 5: 0.4, 7: 0.5, 9: 0.4, 11: 0.5, 13: 0.4, 15: 0.6 });
    bass = pattern({ 0: 1, 2: 0.6, 4: 0.8, 6: 0.6, 8: 1, 10: 0.6, 12: 0.8, 14: 0.7 });
  } else if (mood === 'space') {
    // Half-time: few, huge hits with room to ring.
    taiko = pattern({ 0: 1 });
    ghost(rng, taiko, [10, 11, 14], 1, 0.65);
    lowDrum = pattern({ 0: 1 });
    snare = pattern({ 8: 1 });
    hat = pattern({ 4: 0.4, 12: 0.4 });
    shaker = pattern({ 2: 0.4, 6: 0.4, 10: 0.4, 14: 0.5 });
    bass = pattern({ 0: 1 });
    ghost(rng, bass, [8, 10, 12], 1, 0.7);
  } else if (mood === 'jungle') {
    // Tribal: threes against the bar on tuned drums, sticks on the off-beats.
    taiko = pattern({ 0: 1, 3: 0.7, 6: 0.85, 8: 0.6, 11: 0.8, 14: 0.75 });
    ghost(rng, taiko, [2, 5, 9, 12, 13], 2, 0.45);
    lowDrum = pattern({ 0: 1, 10: 0.7 });
    snare = pattern({ 12: 0.8 });
    clack = pattern({ 2: 0.8, 6: 0.6, 10: 0.8, 14: 0.6 });
    ghost(rng, clack, [3, 7, 9, 13, 15], 2, 0.5);
    for (let i = 0; i < STEPS; i++) shaker[i] = i % 2 === 1 ? 0.6 : 0.35;
    hat = pattern({ 4: 0.4, 12: 0.4 });
    bass = pattern({ 0: 1, 3: 0.7, 6: 0.8, 11: 0.7 });
    ghost(rng, bass, [8, 14], 1, 0.6);
  } else {
    lowDrum = pattern({ 0: 0.8, 8: 0.5 });
    taiko = pattern({ 0: 0.6 });
    hat = pattern({ 4: 0.3, 12: 0.3 });
    bass = pattern({ 0: 1, 8: 0.6 });
  }

  for (let i = 0; i < STEPS; i++) {
    if ((taiko[i] as number) > 0) taikoTune[i] = i === 0 || i === 8 ? 0 : rng.pick(mood === 'jungle' ? [3, 5, 7, 10] : [0, 3, 5]);
  }

  // Final lap: doubles squeezed between the existing hits.
  const finalTaiko = silent();
  ghost(rng, finalTaiko, [1, 2, 5, 7, 9, 13, 15].filter((s) => taiko[s] === 0), 4, 0.55);

  return { drums: { taiko, lowDrum, snare, hat, clack, shaker }, taikoTune, bass, finalTaiko };
}

// ---- song --------------------------------------------------------------------------------------

const MOOD_SALT: Record<Mood, number> = { city: 101, space: 211, jungle: 307, menu: 401 };

export function buildSong(def: SongDef): Song {
  const scale = SCALES[def.scale] ?? SCALES.minor;
  const rng = new Rng((Math.floor(def.seed) * 7919 + MOOD_SALT[def.mood]) >>> 0);
  const progA = progression(rng, scale, [0], [4, 6]);
  const progB = progression(rng, scale, [5, 3], [4, 6]);
  const ostinato = buildOstinato(rng, def.mood);
  const leadA = buildLead(rng, def.mood, progA, false);
  const leadB = buildLead(rng, def.mood, progB, true);
  const drums = buildDrums(rng, def.mood);
  return {
    mood: def.mood,
    bpm: Math.min(200, Math.max(50, def.bpm || 110)),
    root: def.root,
    scaleName: def.scale,
    scale,
    seed: def.seed,
    prog: { A: progA, B: progB },
    ostinato,
    lead: { A: leadA, B: leadB },
    ...drums,
  };
}

export function songFor(music: MusicDef | 'menu'): Song {
  return buildSong(music === 'menu' ? MENU_SONG : music);
}
