/**
 * Drum hits, noise and the reverb tail, computed sample by sample into plain arrays. Doing this
 * once at start-up means a drum hit costs one buffer source instead of several oscillators, and
 * the maths can be checked in Node. Pure: same sample rate in, same samples out.
 */
import { Rng } from '@/core/rng';

const TAU = Math.PI * 2;

export type SampleName = 'taiko' | 'lowDrum' | 'snare' | 'hat' | 'shaker' | 'clack' | 'impact' | 'sub' | 'noise';

/** One-pole low-pass coefficient for a cutoff in Hz. */
function lpCoef(cutoff: number, sampleRate: number): number {
  return 1 - Math.exp((-TAU * cutoff) / sampleRate);
}

function normalize(data: Float32Array, peak: number): Float32Array {
  let max = 0;
  for (let i = 0; i < data.length; i++) max = Math.max(max, Math.abs(data[i] as number));
  if (max > 0) {
    const k = peak / max;
    for (let i = 0; i < data.length; i++) data[i] = (data[i] as number) * k;
  }
  return data;
}

/** A few milliseconds of fade so a buffer never ends on a step. */
function fadeOut(data: Float32Array, samples: number): Float32Array {
  const n = Math.min(samples, data.length);
  for (let i = 0; i < n; i++) data[data.length - 1 - i] = (data[data.length - 1 - i] as number) * (i / n);
  return data;
}

/**
 * A big skin drum: a sine that drops quickly from a high strike pitch to its resting pitch, a
 * second inharmonic partial, a stick click and a short thud of low-passed noise.
 */
function drum(sampleRate: number, seconds: number, pitch: number, decay: number, strike: number, noiseAmount: number, seed: number): Float32Array {
  const rng = new Rng(seed);
  const data = new Float32Array(Math.floor(sampleRate * seconds));
  const a = lpCoef(900, sampleRate);
  let phase1 = 0;
  let phase2 = 0;
  let low = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / sampleRate;
    const f = pitch * (1 + strike * Math.exp(-t / 0.028));
    phase1 += (TAU * f) / sampleRate;
    phase2 += (TAU * f * 1.59) / sampleRate;
    const body = Math.sin(phase1) * Math.exp(-t / decay);
    const ring = Math.sin(phase2) * Math.exp(-t / (decay * 0.35)) * 0.35;
    low += a * (rng.next() * 2 - 1 - low);
    const thud = low * Math.exp(-t / 0.05) * noiseAmount;
    const click = (rng.next() * 2 - 1) * Math.exp(-t / 0.003) * 0.25;
    // A little saturation fattens the hit and bounds the peak.
    data[i] = Math.tanh((body + ring + thud + click) * 1.6);
  }
  return fadeOut(normalize(data, 0.95), 256);
}

/** Many sticks at once: three slightly late layers of band-limited noise over a short tone. */
function snare(sampleRate: number): Float32Array {
  const rng = new Rng(7);
  const data = new Float32Array(Math.floor(sampleRate * 0.5));
  const lp = lpCoef(5200, sampleRate);
  const hp = lpCoef(700, sampleRate);
  const offsets = [0, 0.011, 0.019];
  let low = 0;
  let lower = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / sampleRate;
    const white = rng.next() * 2 - 1;
    low += lp * (white - low);
    lower += hp * (low - lower);
    const band = low - lower;
    let env = 0;
    for (const offset of offsets) if (t >= offset) env += Math.exp(-(t - offset) / 0.07);
    const tone = Math.sin(TAU * 185 * t) * Math.exp(-t / 0.05) * 0.5;
    data[i] = band * env * 0.6 + tone;
  }
  return fadeOut(normalize(data, 0.9), 256);
}

/** High-passed noise with a given attack and decay: a tick (fast attack) or a shaker (soft attack). */
function hiss(sampleRate: number, seconds: number, attack: number, decay: number, cutoff: number, seed: number): Float32Array {
  const rng = new Rng(seed);
  const data = new Float32Array(Math.floor(sampleRate * seconds));
  const a = lpCoef(cutoff, sampleRate);
  let low = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / sampleRate;
    const white = rng.next() * 2 - 1;
    low += a * (white - low);
    const env = Math.min(1, t / attack) * Math.exp(-Math.max(0, t - attack) / decay);
    data[i] = (white - low) * env;
  }
  return fadeOut(normalize(data, 0.8), 64);
}

/** Two sticks struck together: a pair of short, high, inharmonic tones. */
function clack(sampleRate: number): Float32Array {
  const rng = new Rng(13);
  const data = new Float32Array(Math.floor(sampleRate * 0.12));
  for (let i = 0; i < data.length; i++) {
    const t = i / sampleRate;
    const tones = Math.sin(TAU * 1130 * t) + 0.6 * Math.sin(TAU * 1790 * t);
    data[i] = tones * Math.exp(-t / 0.018) + (rng.next() * 2 - 1) * Math.exp(-t / 0.002) * 0.5;
  }
  return fadeOut(normalize(data, 0.8), 64);
}

/** The hit at a section change: a sub drop, a dark burst of noise and a low metallic ring. */
function impact(sampleRate: number): Float32Array {
  const rng = new Rng(21);
  const data = new Float32Array(Math.floor(sampleRate * 2.6));
  let phase = 0;
  let low = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / sampleRate;
    const f = 34 + 70 * Math.exp(-t / 0.12);
    phase += (TAU * f) / sampleRate;
    const sub = Math.sin(phase) * Math.exp(-t / 0.7);
    // The noise darkens as it dies away.
    const a = lpCoef(250 + 5000 * Math.exp(-t / 0.18), sampleRate);
    low += a * (rng.next() * 2 - 1 - low);
    const burst = low * Math.exp(-t / 0.45) * 0.9;
    const ring = (Math.sin(TAU * 97 * t) + 0.5 * Math.sin(TAU * 151 * t)) * Math.exp(-t / 0.5) * 0.2;
    data[i] = Math.tanh((sub + burst + ring) * 1.4);
  }
  return fadeOut(normalize(data, 0.95), 2048);
}

/**
 * The floor dropping away under a section change: a pure tone sliding from the bottom of the drums
 * down to the edge of hearing. Felt more than heard on big speakers; phones simply lose it, which
 * is why it carries a quiet second harmonic that small speakers can still show.
 */
function subDrop(sampleRate: number): Float32Array {
  const data = new Float32Array(Math.floor(sampleRate * 2.2));
  let phase = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / sampleRate;
    const f = 36 + 62 * Math.exp(-t / 0.35);
    phase += (TAU * f) / sampleRate;
    const env = Math.min(1, t / 0.012) * Math.exp(-t / 0.75);
    data[i] = (Math.sin(phase) + 0.18 * Math.sin(2 * phase)) * env;
  }
  return fadeOut(normalize(data, 0.9), 2048);
}

function whiteNoise(sampleRate: number, seconds: number): Float32Array {
  const rng = new Rng(3);
  const data = new Float32Array(Math.floor(sampleRate * seconds));
  for (let i = 0; i < data.length; i++) data[i] = rng.next() * 2 - 1;
  return data;
}

export function renderSample(name: SampleName, sampleRate: number): Float32Array {
  switch (name) {
    case 'taiko':
      return drum(sampleRate, 0.9, 78, 0.22, 1.6, 0.9, 5);
    case 'lowDrum':
      return drum(sampleRate, 1.2, 52, 0.3, 1.1, 0.5, 6);
    case 'snare':
      return snare(sampleRate);
    case 'hat':
      return hiss(sampleRate, 0.09, 0.001, 0.02, 6500, 8);
    case 'shaker':
      return hiss(sampleRate, 0.12, 0.018, 0.03, 4500, 9);
    case 'clack':
      return clack(sampleRate);
    case 'impact':
      return impact(sampleRate);
    case 'sub':
      return subDrop(sampleRate);
    case 'noise':
      return whiteNoise(sampleRate, 2);
  }
}

export const SAMPLE_NAMES: readonly SampleName[] = ['taiko', 'lowDrum', 'snare', 'hat', 'shaker', 'clack', 'impact', 'sub', 'noise'];

/**
 * A large hall as an impulse response: a short gap, a few early echoes, then noise that dies away
 * exponentially and loses its top end as it goes. Returns [left, right]; different noise in each
 * ear gives the width.
 */
export function renderReverb(sampleRate: number, seconds = 2.8): [Float32Array, Float32Array] {
  const length = Math.floor(sampleRate * seconds);
  const channels: [Float32Array, Float32Array] = [new Float32Array(length), new Float32Array(length)];
  const preDelay = Math.floor(sampleRate * 0.018);
  channels.forEach((data, ch) => {
    const rng = new Rng(31 + ch * 17);
    let low = 0;
    for (let i = preDelay; i < length; i++) {
      const t = (i - preDelay) / sampleRate;
      const a = lpCoef(600 + 9000 * Math.exp(-t / 0.5), sampleRate);
      low += a * (rng.next() * 2 - 1 - low);
      // Two decay rates: a quick dense bloom and a long quiet tail.
      data[i] = low * (0.7 * Math.exp(-t / 0.28) + 0.3 * Math.exp(-t / 0.62));
    }
    for (let e = 0; e < 6; e++) {
      const at = preDelay + Math.floor(sampleRate * (0.007 + rng.next() * 0.06));
      if (at < length) data[at] = (data[at] as number) + (rng.chance(0.5) ? 0.5 : -0.5) * (1 - e / 8);
    }
    fadeOut(data, Math.floor(sampleRate * 0.1));
  });
  return channels;
}
