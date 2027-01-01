import { describe, expect, it } from 'vitest';
import type { MusicDef } from '@/core/track';
import {
  composeBar,
  FINAL_FORM,
  FINAL_LIFT,
  FINAL_TEMPO,
  FORM,
  FORM_BARS,
  formFor,
  INTRO_BARS,
  isPitched,
  LOOP_BARS,
  MENU_FORM,
  planBar,
  SECTION_BARS,
  sectionStart,
  stepSeconds,
  type Layer,
  type NoteEvent,
} from '@/audio/music/compose';
import { buildSong, MENU_SONG, songFor, type SongDef } from '@/audio/music/song';
import { isDiminished, SCALES, snapToChord } from '@/audio/music/theory';

const CITY: MusicDef = { bpm: 128, root: 38, scale: 'minor', mood: 'city', seed: 11 };
const SPACE: MusicDef = { bpm: 92, root: 36, scale: 'dorian', mood: 'space', seed: 22 };
const JUNGLE: MusicDef = { bpm: 112, root: 40, scale: 'phrygian', mood: 'jungle', seed: 33 };
const ALL: SongDef[] = [CITY, SPACE, JUNGLE, MENU_SONG, { ...CITY, scale: 'harmonicMinor', seed: 99 }];

const NORMAL = { intensity: 0, finalLap: false };
const FINAL = { intensity: 2, finalLap: true };

function bars(def: SongDef, from: number, count: number, options = NORMAL): NoteEvent[][] {
  const song = buildSong(def);
  return Array.from({ length: count }, (_, i) => composeBar(song, from + i, options));
}

function layersOf(events: NoteEvent[]): Set<Layer> {
  return new Set(events.map((e) => e.layer));
}

describe('theory', () => {
  it('snaps a degree onto the triad of a chord', () => {
    expect(snapToChord(3, 0)).toBe(2);
    expect(snapToChord(4, 0)).toBe(4);
    expect(snapToChord(8, 0)).toBe(7);
    expect(snapToChord(-1, 4)).toBe(-1); // degree 6 is the third of the chord on 4
  });

  it('finds the diminished triad of each scale', () => {
    expect(isDiminished(SCALES.minor, 1)).toBe(true);
    expect(isDiminished(SCALES.minor, 0)).toBe(false);
    expect(isDiminished(SCALES.dorian, 5)).toBe(true);
    expect(isDiminished(SCALES.phrygian, 4)).toBe(true);
  });
});

describe('song', () => {
  it('is the same for the same seed and different for another seed', () => {
    expect(buildSong(CITY)).toEqual(buildSong({ ...CITY }));
    const a = JSON.stringify(bars(CITY, 0, INTRO_BARS + LOOP_BARS, { intensity: 2, finalLap: false }));
    const b = JSON.stringify(bars(CITY, 0, INTRO_BARS + LOOP_BARS, { intensity: 2, finalLap: false }));
    const c = JSON.stringify(bars({ ...CITY, seed: 12 }, 0, INTRO_BARS + LOOP_BARS, { intensity: 2, finalLap: false }));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('starts on the tonic and never uses a diminished chord', () => {
    for (let seed = 1; seed <= 40; seed++) {
      for (const def of ALL) {
        const song = buildSong({ ...def, seed });
        expect(song.prog.A[0]).toBe(0);
        for (const chord of [...song.prog.A, ...song.prog.B]) {
          expect(chord).toBeGreaterThanOrEqual(0);
          expect(chord).toBeLessThan(7);
          expect(isDiminished(song.scale, chord)).toBe(false);
        }
        expect(song.prog.A).toHaveLength(4);
        expect(song.prog.B).toHaveLength(4);
      }
    }
  });

  it('writes an eight-bar lead whose long notes sit on the harmony', () => {
    for (let seed = 1; seed <= 25; seed++) {
      for (const def of ALL) {
        const song = buildSong({ ...def, seed });
        for (const section of ['A', 'B'] as const) {
          const lead = song.lead[section];
          expect(lead.length).toBeGreaterThanOrEqual(4);
          for (const n of lead) {
            expect(n.step).toBeGreaterThanOrEqual(0);
            expect(n.step + n.dur).toBeLessThanOrEqual(SECTION_BARS * 16);
            if (n.dur >= 6) {
              const chord = song.prog[section][Math.floor(n.step / 32)] as number;
              expect([0, 2, 4]).toContain((((n.degree - chord) % 7) + 7) % 7);
            }
          }
        }
      }
    }
  });

  it('uses the menu definition for "menu"', () => {
    expect(songFor('menu')).toEqual(buildSong(MENU_SONG));
    expect(songFor(CITY).mood).toBe('city');
  });
});

describe('composeBar', () => {
  it('keeps every pitched note in the scale, lifted by a whole tone on the final lap', () => {
    for (const def of ALL) {
      const scale = SCALES[def.scale];
      for (const options of [NORMAL, { intensity: 3, finalLap: false }, FINAL]) {
        const song = buildSong(def);
        bars(def, 0, INTRO_BARS + FORM_BARS, options).forEach((events, bar) => {
          // A section may sit in another key (the bridge): its notes belong to the scale built there.
          const lift = (options.finalLap ? FINAL_LIFT : 0) + (planBar(song, bar, options).arrangement?.shift ?? 0);
          for (const e of events) {
            expect(e.step).toBeGreaterThanOrEqual(0);
            expect(e.step).toBeLessThan(16);
            expect(e.vel).toBeGreaterThan(0);
            expect(e.vel).toBeLessThanOrEqual(1);
            if (!isPitched(e.layer)) continue;
            const pitchClass = (((e.midi - def.root - lift) % 12) + 12) % 12;
            expect(scale, `${def.mood} ${e.layer} midi ${e.midi}`).toContain(pitchClass);
          }
        });
      }
    }
  });

  it('has an intro, then themes A and B in sections of eight bars, and a form that comes round', () => {
    const song = buildSong(CITY);
    expect(planBar(song, 0, NORMAL).section).toBe('intro');
    expect(planBar(song, INTRO_BARS - 1, NORMAL).section).toBe('intro');
    expect(planBar(song, INTRO_BARS, NORMAL)).toMatchObject({ section: 'A', barInSection: 0, chord: 0 });
    expect(planBar(song, INTRO_BARS + SECTION_BARS, NORMAL)).toMatchObject({ section: 'B', barInSection: 0 });
    expect(planBar(song, INTRO_BARS + LOOP_BARS, NORMAL)).toMatchObject({ section: 'A', barInSection: 0 });
    expect(sectionStart(1)).toBe(0);
    expect(sectionStart(INTRO_BARS + 11)).toBe(INTRO_BARS + SECTION_BARS);
    // The whole form repeats exactly; sixteen bars on, the same theme is arranged differently.
    expect(composeBar(song, INTRO_BARS + 3, NORMAL)).toEqual(composeBar(song, INTRO_BARS + FORM_BARS + 3, NORMAL));
    expect(composeBar(song, INTRO_BARS + 3, NORMAL)).not.toEqual(composeBar(song, INTRO_BARS + LOOP_BARS + 3, NORMAL));
    // Each chord lasts two bars.
    expect(planBar(song, INTRO_BARS + 2, NORMAL).chord).toBe(song.prog.A[1]);
    expect(planBar(song, INTRO_BARS + 3, NORMAL).chord).toBe(song.prog.A[1]);
  });

  it('winds up the intro and marks section changes with a riser and an impact', () => {
    const song = buildSong(JUNGLE);
    const introEnd = composeBar(song, INTRO_BARS - 1, NORMAL);
    expect(layersOf(introEnd).has('riser')).toBe(true);
    expect(layersOf(composeBar(song, INTRO_BARS, NORMAL)).has('impact')).toBe(true);
    expect(layersOf(composeBar(song, INTRO_BARS + SECTION_BARS - 1, NORMAL)).has('riser')).toBe(true);
    expect(layersOf(composeBar(song, INTRO_BARS + SECTION_BARS, NORMAL)).has('impact')).toBe(true);
    expect(layersOf(composeBar(song, INTRO_BARS + 2, NORMAL)).has('impact')).toBe(false);
  });

  it('grows with the intensity: more layers and more notes lap by lap', () => {
    for (const def of [CITY, SPACE, JUNGLE]) {
      const song = buildSong(def);
      let previousLayers = 0;
      let previousNotes = 0;
      for (let intensity = 0; intensity <= 2; intensity++) {
        const loop = Array.from({ length: FORM_BARS }, (_, i) => composeBar(song, INTRO_BARS + i, { intensity, finalLap: false }));
        const layers = new Set(loop.flatMap((events) => [...layersOf(events)])).size;
        const notes = loop.reduce((sum, events) => sum + events.length, 0);
        expect(layers, `${def.mood} layers at ${intensity}`).toBeGreaterThanOrEqual(previousLayers);
        expect(notes, `${def.mood} notes at ${intensity}`).toBeGreaterThan(previousNotes);
        previousLayers = layers;
        previousNotes = notes;
      }
      // Section B plays one level above section A.
      expect(planBar(song, INTRO_BARS + SECTION_BARS, NORMAL).level).toBe(planBar(song, INTRO_BARS, NORMAL).level + 1);
    }
  });

  it('brings in every layer, extra percussion and a faster tempo on the final lap', () => {
    for (const def of [CITY, SPACE, JUNGLE]) {
      const song = buildSong(def);
      const top = { intensity: 3, finalLap: false };
      let normalNotes = 0;
      let finalNotes = 0;
      let normalDrums = 0;
      let finalDrums = 0;
      const finalLayers = new Set<Layer>();
      for (let i = 0; i < FORM_BARS; i++) {
        const normal = composeBar(song, INTRO_BARS + i, top);
        const final = composeBar(song, INTRO_BARS + i, FINAL);
        normalNotes += normal.length;
        finalNotes += final.length;
        normalDrums += normal.filter((e) => !isPitched(e.layer)).length;
        finalDrums += final.filter((e) => !isPitched(e.layer)).length;
        for (const layer of layersOf(final)) finalLayers.add(layer);
      }
      expect(finalNotes).toBeGreaterThan(normalNotes);
      expect(finalDrums).toBeGreaterThan(normalDrums);
      for (const layer of ['taiko', 'lowDrum', 'snare', 'hat', 'shaker', 'bass', 'ostinato', 'brass', 'pad', 'choir', 'lead'] as const) {
        expect(finalLayers.has(layer), `${def.mood} final lap has ${layer}`).toBe(true);
      }
      expect(stepSeconds(song, false) / stepSeconds(song, true)).toBeCloseTo(FINAL_TEMPO, 6);
      expect(stepSeconds(song, false)).toBeCloseTo(60 / def.bpm / 4, 6);
    }
  });

  it('gives the three moods different characters', () => {
    const same = { bpm: 110, root: 38, scale: 'minor' as const, seed: 5 };
    const city = buildSong({ ...same, mood: 'city' });
    const space = buildSong({ ...same, mood: 'space' });
    const jungle = buildSong({ ...same, mood: 'jungle' });
    const count = (song: typeof city, layer: Layer) => composeBar(song, INTRO_BARS + 1, { intensity: 2, finalLap: false }).filter((e) => e.layer === layer).length;

    // City: relentless sixteenths and a four-on-the-floor pulse.
    expect(count(city, 'ostinato')).toBe(16);
    expect(count(city, 'lowDrum')).toBe(4);
    // Space: broad eighths on the first lap, with few drum hits.
    expect(composeBar(space, INTRO_BARS + 1, NORMAL).filter((e) => e.layer === 'ostinato')).toHaveLength(8);
    expect(count(space, 'taiko')).toBeLessThan(count(city, 'taiko'));
    expect(count(space, 'lowDrum')).toBe(1);
    // Jungle: the most drums, sticks on the off-beats, voices from early on.
    expect(count(jungle, 'taiko')).toBeGreaterThan(count(city, 'taiko'));
    expect(count(jungle, 'clack')).toBeGreaterThan(0);
    expect(count(city, 'clack')).toBe(0);
    const offBeats = jungle.drums.clack.filter((v, step) => v > 0 && step % 4 !== 0).length;
    expect(offBeats).toBe(jungle.drums.clack.filter((v) => v > 0).length);
    expect(planBar(jungle, INTRO_BARS, { intensity: 1, finalLap: false }).layers.has('choir')).toBe(true);
    expect(planBar(city, INTRO_BARS, { intensity: 1, finalLap: false }).layers.has('choir')).toBe(false);

    expect(JSON.stringify(city.ostinato)).not.toBe(JSON.stringify(jungle.ostinato));
    expect(JSON.stringify(city.lead)).not.toBe(JSON.stringify(space.lead));
  });

  it('keeps the menu theme calm: no snare, no shaker, soft drums', () => {
    const song = songFor('menu');
    const loop = Array.from({ length: MENU_FORM.length * SECTION_BARS }, (_, i) => composeBar(song, INTRO_BARS + i, NORMAL)).flat();
    const layers = layersOf(loop);
    expect(layers.has('snare')).toBe(false);
    expect(layers.has('shaker')).toBe(false);
    expect(layers.has('lead')).toBe(true);
    expect(layers.has('brass')).toBe(true);
    expect(song.bpm).toBeLessThan(100);
  });
});

/** One eight-bar section as a set of "layer@step:pitch" strings, for comparing arrangements. */
function sectionNotes(def: SongDef, index: number, options = NORMAL): Set<string> {
  const out = new Set<string>();
  bars(def, INTRO_BARS + index * SECTION_BARS, SECTION_BARS, options).forEach((events, bar) => {
    for (const e of events) out.add(`${e.layer}@${bar * 16 + e.step}:${e.midi}:${e.dur}`);
  });
  return out;
}

/** Share of the notes that two sections do not have in common: 0 = identical, 1 = nothing shared. */
function difference(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const key of a) if (b.has(key)) shared++;
  return 1 - shared / (a.size + b.size - shared);
}

describe('form: every eight bars something changes', () => {
  it('never arranges two neighbouring sections alike, nor a section like the one two before', () => {
    for (const form of [FORM, FINAL_FORM, MENU_FORM]) {
      for (let i = 0; i < form.length; i++) {
        for (const back of [1, 2]) {
          const a = form[i];
          const b = form[(i + form.length - back) % form.length];
          const changes = (['theme', 'drums', 'brass', 'lead', 'stringsUp', 'shift'] as const).filter((key) => a?.[key] !== b?.[key]).length;
          expect(changes, `section ${i} against ${back} before`).toBeGreaterThanOrEqual(2);
        }
      }
      // The two themes still alternate.
      form.forEach((a, i) => expect(a.theme).toBe(i % 2 === 0 ? 'A' : 'B'));
    }
    expect(FORM_BARS).toBe(64);
    expect(formFor('menu', false)).toBe(MENU_FORM);
    expect(formFor('city', true)).toBe(FINAL_FORM);
    expect(formFor('jungle', false)).toBe(FORM);
  });

  it('writes audibly different notes in consecutive sections on every lap, for three minutes', () => {
    for (const def of [CITY, SPACE, JUNGLE]) {
      for (const options of [NORMAL, { intensity: 1, finalLap: false }, { intensity: 2, finalLap: false }, FINAL]) {
        // Three minutes at the slowest tempo used by a track is about eleven sections.
        const sections = Array.from({ length: 12 }, (_, i) => sectionNotes(def, i, options));
        for (let i = 1; i < sections.length; i++) {
          expect(difference(sections[i] as Set<string>, sections[i - 1] as Set<string>), `${def.mood} section ${i} vs ${i - 1}`).toBeGreaterThan(0.35);
          if (i >= 2) expect(difference(sections[i] as Set<string>, sections[i - 2] as Set<string>), `${def.mood} section ${i} vs ${i - 2}`).toBeGreaterThan(0.12);
        }
      }
    }
  });

  it('opens every section with an impact and a sub drop, and announces it with a riser', () => {
    for (const def of [CITY, SPACE, JUNGLE]) {
      const song = buildSong(def);
      for (let index = 0; index < FORM.length; index++) {
        const first = composeBar(song, INTRO_BARS + index * SECTION_BARS, NORMAL);
        expect(first.filter((e) => e.layer === 'impact' && e.step === 0), `${def.mood} section ${index}`).toHaveLength(1);
        expect(first.filter((e) => e.layer === 'sub' && e.step === 0), `${def.mood} section ${index}`).toHaveLength(1);
        const risers = bars(def, INTRO_BARS + index * SECTION_BARS, SECTION_BARS).map((events) => events.filter((e) => e.layer === 'riser'));
        const breakdown = FORM[index]?.drums === 'half' || FORM[index]?.drums === 'build';
        // Out of a breakdown the riser is a long one over the last two bars; otherwise one bar.
        expect(risers.map((r) => r.length), `${def.mood} section ${index}`).toEqual(breakdown ? [0, 0, 0, 0, 0, 0, 1, 0] : [0, 0, 0, 0, 0, 0, 0, 1]);
        expect(risers.flat()[0]?.dur).toBe(breakdown ? 32 : 16);
      }
    }
  });

  it('gives the brass slow swells that grow through a section and run over into the next', () => {
    const song = buildSong(CITY);
    const options = { intensity: 1, finalLap: false };
    const swellSection = FORM.findIndex((a) => a.brass === 'swell');
    const notes = bars(CITY, INTRO_BARS + swellSection * SECTION_BARS, SECTION_BARS, options).map((events) => events.filter((e) => e.layer === 'brass' && e.voice === 0));
    // One swell per chord (two bars), each stronger than the last, the final one past the bar line.
    expect(notes.map((n) => n.length)).toEqual([1, 0, 1, 0, 1, 0, 1, 0]);
    const swells = notes.flat();
    expect(swells.map((n) => n.dur >= 30)).toEqual([true, true, true, true]);
    for (let i = 1; i < swells.length; i++) expect(swells[i]?.vel).toBeGreaterThan(swells[i - 1]?.vel as number);
    expect(swells[3]?.dur).toBeGreaterThan(32);
    // Every arrangement, whatever its brass part, ends on a swell into the next section.
    for (let index = 0; index < FORM.length; index++) {
      const secondLast = composeBar(song, INTRO_BARS + index * SECTION_BARS + SECTION_BARS - 2, { intensity: 3, finalLap: false });
      const into = secondLast.find((e) => e.layer === 'brass' && e.voice === 0 && e.step === 0);
      expect(into?.dur, `section ${index}`).toBeGreaterThan(32);
    }
    // Accents: short notes on the big drum hits.
    const stabSection = FORM.findIndex((a) => a.brass === 'stabs');
    const stabs = composeBar(song, INTRO_BARS + stabSection * SECTION_BARS, { intensity: 3, finalLap: false }).filter((e) => e.layer === 'brass' && e.voice === 0);
    expect(stabs.length).toBeGreaterThanOrEqual(2);
    expect(stabs.every((e) => e.dur <= 3)).toBe(true);
  });

  it('drops to a breakdown and builds back with quarters, eighths and sixteenths', () => {
    const song = buildSong(CITY);
    const top = { intensity: 2, finalLap: false };
    const half = FORM.findIndex((a) => a.drums === 'half');
    const quiet = composeBar(song, INTRO_BARS + half * SECTION_BARS + 1, top);
    expect(layersOf(quiet).has('snare')).toBe(false);
    expect(layersOf(quiet).has('shaker')).toBe(false);
    expect(quiet.filter((e) => e.layer === 'taiko')).toHaveLength(1);
    expect(layersOf(quiet).has('ostinato')).toBe(true);

    const build = FORM.findIndex((a) => a.drums === 'build');
    const hits = bars(CITY, INTRO_BARS + build * SECTION_BARS, SECTION_BARS, top).map((events) => events.filter((e) => e.layer === 'taiko'));
    expect(hits.slice(4).map((h) => h.length)).toEqual([4, 4, 8, 16]);
    const climb = hits.slice(4).flat().map((e) => e.vel);
    for (let i = 1; i < climb.length; i++) expect(climb[i]).toBeGreaterThan(climb[i - 1] as number);
  });

  it('keeps the string ostinato relentless: sixteenths in the city, filling in on the station as the race heats up', () => {
    const count = (def: SongDef, index: number, options: typeof NORMAL) =>
      composeBar(buildSong(def), INTRO_BARS + index * SECTION_BARS + 1, options).filter((e) => e.layer === 'ostinato').length;
    for (let index = 0; index < FORM.length; index++) {
      for (const intensity of [0, 1, 2]) expect(count(CITY, index, { intensity, finalLap: false })).toBe(16);
      expect(count(JUNGLE, index, NORMAL)).toBeGreaterThanOrEqual(9);
      expect(count(SPACE, index, NORMAL)).toBeGreaterThanOrEqual(8);
      expect(count(SPACE, index, { intensity: 2, finalLap: false })).toBe(16);
      expect(count(SPACE, index, FINAL)).toBe(16);
    }
  });

  it('puts the low drum on every beat of the final lap and never breaks down there', () => {
    for (const def of [CITY, SPACE, JUNGLE]) {
      const song = buildSong(def);
      for (let bar = INTRO_BARS; bar < INTRO_BARS + FINAL_FORM.length * SECTION_BARS; bar++) {
        const events = composeBar(song, bar, FINAL);
        const beats = new Set(events.filter((e) => e.layer === 'lowDrum').map((e) => e.step));
        for (const beat of [0, 4, 8, 12]) expect(beats.has(beat), `${def.mood} bar ${bar} beat ${beat}`).toBe(true);
        expect(planBar(song, bar, FINAL).arrangement?.drums).toBe('drive');
      }
    }
  });
});
