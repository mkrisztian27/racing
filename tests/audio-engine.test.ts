import { describe, expect, it } from 'vitest';
import { createAudio, createSilentAudio } from '@/audio/index';
import { enginePitch, warningInterval } from '@/audio/loops';
import { renderReverb, renderSample, SAMPLE_NAMES } from '@/audio/samples';
import { ITEM_SOUNDS } from '@/audio/sfx/events';
import { SFX, SFX_NAMES } from '@/audio/sfx/recipes';
import { HALF_DISTANCE, OTHER_GAIN, place, type Placement } from '@/audio/spatial';
import { vec3 } from '@/core/math';
import type { IWorld } from '@/core/sim';
import { ROLLABLE_ITEMS } from '@/core/types';
import { analyze, BAND_NAMES, bandShares, estimateTempo, loudnessOverTime, profileDistance, sectionProfiles, tempoRatio } from '../tools/audio-preview/analyze';

describe('createAudio without Web Audio', () => {
  it('returns a silent engine and nothing throws', () => {
    expect(typeof (globalThis as { AudioContext?: unknown }).AudioContext).toBe('undefined');
    for (const audio of [createAudio(), createSilentAudio()]) {
      const world = { karts: [], entities: [] } as unknown as IWorld;
      expect(() => {
        audio.unlock();
        audio.setVolumes(0.5, 0.7);
        audio.playMusic('menu');
        audio.playMusic({ bpm: 120, root: 38, scale: 'minor', mood: 'city', seed: 1 });
        audio.setFinalLap(true);
        audio.ui('tap');
        audio.handleEvents([{ type: 'countdown', n: 0 }, { type: 'finish', kart: 0, time: 90, rank: 1 }], world, 0);
        audio.update(world, 0, 1 / 60);
        audio.update(null, 0, 1 / 60);
        audio.suspend();
        audio.resume();
        audio.playMusic(null);
      }).not.toThrow();
    }
  });
});

describe('placing other karts', () => {
  const out: Placement = { gain: 0, pan: 0 };
  const origin = vec3(0, 0, 0);

  it('pans by the local kart frame on flat ground', () => {
    // Facing -z with +y up: right is +x.
    place(origin, vec3(0, 0, -1), vec3(0, 1, 0), vec3(12, 0, 0), out);
    expect(out.pan).toBeGreaterThan(0.5);
    place(origin, vec3(0, 0, -1), vec3(0, 1, 0), vec3(-12, 0, 0), out);
    expect(out.pan).toBeLessThan(-0.5);
    place(origin, vec3(0, 0, -1), vec3(0, 1, 0), vec3(0, 0, -12), out);
    expect(out.pan).toBeCloseTo(0, 6);
  });

  it('follows the kart, not the world, when driving on a wall or upside down', () => {
    // On a wall: up is +x, still facing -z, so the kart's right is -y (down in the world).
    place(origin, vec3(0, 0, -1), vec3(1, 0, 0), vec3(0, -12, 0), out);
    expect(out.pan).toBeGreaterThan(0.5);
    place(origin, vec3(0, 0, -1), vec3(1, 0, 0), vec3(12, 0, 0), out);
    expect(out.pan).toBeCloseTo(0, 6);
    // Upside down: the world's +x is now on the kart's left.
    place(origin, vec3(0, 0, -1), vec3(0, -1, 0), vec3(12, 0, 0), out);
    expect(out.pan).toBeLessThan(-0.5);
    // Turned round: facing +z, world +x is on the left as well.
    place(origin, vec3(0, 0, 1), vec3(0, 1, 0), vec3(12, 0, 0), out);
    expect(out.pan).toBeLessThan(-0.5);
  });

  it('gets quieter with distance and never as loud as the local kart', () => {
    let previous = Infinity;
    for (const distance of [0, 5, HALF_DISTANCE, 40, 120]) {
      place(origin, vec3(0, 0, -1), vec3(0, 1, 0), vec3(0, 0, -distance), out);
      expect(out.gain).toBeLessThanOrEqual(OTHER_GAIN);
      expect(out.gain).toBeLessThan(previous + 1e-9);
      previous = out.gain;
    }
    place(origin, vec3(0, 0, -1), vec3(0, 1, 0), vec3(0, 0, -HALF_DISTANCE), out);
    expect(out.gain).toBeCloseTo(OTHER_GAIN / 2, 6);
    expect(previous).toBeLessThan(0.02);
  });

  it('never produces NaN, even for broken input', () => {
    place(origin, vec3(0, 0, 0), vec3(0, 0, 0), vec3(0, 0, 0), out);
    expect(Number.isFinite(out.gain) && Number.isFinite(out.pan)).toBe(true);
    place(origin, vec3(NaN, 0, 0), vec3(0, 1, 0), vec3(1, 2, 3), out);
    expect(out).toEqual({ gain: 0, pan: 0 });
  });
});

describe('continuous sound rules', () => {
  it('pitches the engine 0.8 at rest and 1.5 at top speed', () => {
    expect(enginePitch(0, 29)).toBeCloseTo(0.8, 6);
    expect(enginePitch(29, 29)).toBeCloseTo(1.5, 6);
    expect(enginePitch(-14.5, 29)).toBeCloseTo(1.15, 6);
    expect(enginePitch(1000, 29)).toBeLessThan(2);
    expect(enginePitch(10, 0)).toBeCloseTo(0.8, 6);
  });

  it('beeps faster as a threat closes in', () => {
    expect(warningInterval(100)).toBeGreaterThan(warningInterval(30));
    expect(warningInterval(30)).toBeGreaterThan(warningInterval(5));
    expect(warningInterval(0)).toBeGreaterThan(0.05);
    expect(warningInterval(1e6)).toBeLessThan(1);
  });
});

describe('effects table', () => {
  it('has a sound for each of the nine items', () => {
    const names = ROLLABLE_ITEMS.map((item) => ITEM_SOUNDS[item]);
    expect(names.every((name) => name !== null && name in SFX)).toBe(true);
    expect(new Set(names).size).toBe(9);
  });

  it('keeps every effect at a sane level', () => {
    expect(SFX_NAMES.length).toBeGreaterThan(40);
    for (const name of SFX_NAMES) {
      expect(SFX[name].gain).toBeGreaterThan(0);
      expect(SFX[name].gain).toBeLessThanOrEqual(1);
    }
  });
});

describe('generated samples', () => {
  const sampleRate = 22050;

  it('renders every sample: audible, finite, below full scale, ending in silence', () => {
    for (const name of SAMPLE_NAMES) {
      const data = renderSample(name, sampleRate);
      let peak = 0;
      for (let i = 0; i < data.length; i++) {
        expect(Number.isFinite(data[i])).toBe(true);
        peak = Math.max(peak, Math.abs(data[i] as number));
      }
      expect(peak, name).toBeGreaterThan(0.5);
      expect(peak, name).toBeLessThanOrEqual(1);
      if (name !== 'noise') expect(Math.abs(data[data.length - 1] as number), name).toBeLessThan(0.01);
    }
  });

  it('is deterministic', () => {
    expect(Array.from(renderSample('snare', 8000))).toEqual(Array.from(renderSample('snare', 8000)));
  });

  it('puts the big drums in the low band and the ticks in the high band', () => {
    const band = (name: 'taiko' | 'lowDrum' | 'hat' | 'shaker') => {
      const data = renderSample(name, sampleRate);
      const padded = new Float32Array(sampleRate * 2);
      padded.set(data);
      return analyze(padded, padded, sampleRate);
    };
    expect(band('taiko').low).toBeGreaterThan(0.5);
    expect(band('lowDrum').low).toBeGreaterThan(0.7);
    expect(band('hat').high).toBeGreaterThan(0.7);
    expect(band('shaker').high).toBeGreaterThan(0.5);
  });

  it('builds a stereo hall that dies away', () => {
    const [left, right] = renderReverb(sampleRate, 2);
    expect(left.length).toBe(right.length);
    const energy = (data: Float32Array, from: number, to: number) => {
      let sum = 0;
      for (let i = Math.floor(from * sampleRate); i < Math.floor(to * sampleRate); i++) sum += (data[i] as number) ** 2;
      return sum;
    };
    expect(energy(left, 0, 0.3)).toBeGreaterThan(energy(left, 0.3, 0.6) * 2);
    expect(energy(left, 0.3, 0.6)).toBeGreaterThan(energy(left, 1.4, 1.7) * 5);
    // Different noise in each ear.
    expect(Array.from(left.slice(1000, 1100))).not.toEqual(Array.from(right.slice(1000, 1100)));
  });
});

describe('measurement tools', () => {
  it('finds the tempo of a click track', () => {
    const sampleRate = 8000;
    for (const bpm of [92, 116, 132]) {
      const data = new Float32Array(sampleRate * 12);
      const beat = (60 / bpm) * sampleRate;
      for (let b = 0; b * beat < data.length - 400; b++) {
        const at = Math.floor(b * beat);
        for (let i = 0; i < 300; i++) data[at + i] = Math.sin(i * 0.5) * Math.exp(-i / 60);
      }
      const stats = analyze(data, data, sampleRate);
      expect(Math.abs(tempoRatio(stats.tempo, bpm) - 1), `${bpm} bpm measured as ${stats.tempo}`).toBeLessThan(0.03);
    }
    expect(estimateTempo(new Float32Array(1000))).toBeGreaterThan(0);
    expect(tempoRatio(66, 132)).toBeCloseTo(1, 6);
  });

  it('measures peak, level and band shares', () => {
    const sampleRate = 8000;
    const low = new Float32Array(sampleRate * 2);
    const high = new Float32Array(sampleRate * 2);
    for (let i = 0; i < low.length; i++) {
      low[i] = 0.5 * Math.sin((2 * Math.PI * 60 * i) / sampleRate);
      high[i] = 0.25 * Math.sin((2 * Math.PI * 3000 * i) / sampleRate);
    }
    const a = analyze(low, low, sampleRate);
    expect(a.peak).toBeCloseTo(0.5, 2);
    expect(a.rms).toBeCloseTo(0.5 / Math.SQRT2, 2);
    expect(a.low).toBeGreaterThan(0.95);
    const b = analyze(high, high, sampleRate);
    expect(b.high).toBeGreaterThan(0.95);
    expect(b.centroid).toBeGreaterThan(2500);
  });

  it('sorts energy into the five orchestral bands and follows loudness over time', () => {
    const sampleRate = 22050;
    const tone = (hz: number, seconds: number, level = 0.5) => Float32Array.from({ length: sampleRate * seconds }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / sampleRate));
    const homes: [number, string][] = [[40, 'sub'], [100, 'drums'], [300, 'brass'], [1200, 'strings'], [6000, 'air']];
    for (const [hz, band] of homes) {
      const shares = bandShares(tone(hz, 1), sampleRate);
      expect(shares[BAND_NAMES.indexOf(band)], `${hz} Hz belongs to ${band}`).toBeGreaterThan(0.9);
      expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    }
    const swelling = Float32Array.from([...tone(300, 1, 0.1), ...tone(300, 1, 0.4)]);
    const loudness = loudnessOverTime(swelling, sampleRate);
    expect(loudness).toHaveLength(2);
    expect((loudness[1] as number) / (loudness[0] as number)).toBeCloseTo(4, 1);
  });

  it('tells a repeated section from a re-arranged one', () => {
    const sampleRate = 22050;
    const section = (hz: number, level: number) => Float32Array.from({ length: sampleRate * 2 }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / sampleRate));
    // Two identical sections, then the same notes with strings on top, then much quieter drums.
    const piece = Float32Array.from([...section(100, 0.5), ...section(100, 0.5), ...section(100, 0.5).map((v, i) => v + 0.3 * Math.sin((2 * Math.PI * 1500 * i) / sampleRate)), ...section(100, 0.1)]);
    const rows = sectionProfiles(piece, sampleRate, 0, 2);
    expect(rows).toHaveLength(4);
    expect(profileDistance(rows[1] as number[], rows[0] as number[])).toBeLessThan(0.1);
    expect(profileDistance(rows[2] as number[], rows[1] as number[])).toBeGreaterThan(1);
    expect(profileDistance(rows[3] as number[], rows[1] as number[])).toBeGreaterThan(1);
  });
});
