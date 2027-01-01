/**
 * Measurements on rendered audio, for a machine that cannot listen: level, peak, where the energy
 * sits in the spectrum, how punchy the low end is, and the tempo. Pure (no DOM), so it also runs
 * under Vitest.
 */

export interface AudioStats {
  seconds: number;
  /** Largest absolute sample in either channel. */
  peak: number;
  rms: number;
  /** Share of the energy below 150 Hz, between 150 Hz and 2 kHz, and above 2 kHz. */
  low: number;
  mid: number;
  high: number;
  /** Energy-weighted mean frequency, Hz. */
  centroid: number;
  /** Peak / mean of the low band's loudness: drums make this large, a drone keeps it near 1. */
  lowCrest: number;
  /** Distinct hits per second in the low band. */
  lowHitsPerSecond: number;
  /** Onsets per second across the whole spectrum: how busy it is. */
  onsetsPerSecond: number;
  /** Estimated tempo, beats per minute (may be off by a factor of two). */
  tempo: number;
}

const FRAME_SECONDS = 0.01;

/** In-place radix-2 FFT. */
function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i] as number;
      re[i] = re[j] as number;
      re[j] = tr;
      const ti = im[i] as number;
      im[i] = im[j] as number;
      im[j] = ti;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = Math.cos(step * k);
        const wi = Math.sin(step * k);
        const a = start + k;
        const b = a + half;
        const xr = (re[b] as number) * wr - (im[b] as number) * wi;
        const xi = (re[b] as number) * wi + (im[b] as number) * wr;
        re[b] = (re[a] as number) - xr;
        im[b] = (im[a] as number) - xi;
        re[a] = (re[a] as number) + xr;
        im[a] = (im[a] as number) + xi;
      }
    }
  }
}

/** Average power spectrum of a signal (Hann windows of `size`, half overlapping). */
export function powerSpectrum(mono: Float32Array, size = 4096): Float32Array {
  const power = new Float32Array(size / 2);
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  let frames = 0;
  for (let start = 0; start + size <= mono.length; start += size / 2) {
    for (let i = 0; i < size; i++) {
      re[i] = (mono[start + i] as number) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
      im[i] = 0;
    }
    fft(re, im);
    for (let i = 0; i < size / 2; i++) power[i] = (power[i] as number) + (re[i] as number) ** 2 + (im[i] as number) ** 2;
    frames++;
  }
  if (frames > 0) for (let i = 0; i < power.length; i++) power[i] = (power[i] as number) / frames;
  return power;
}

/** Loudness (RMS) of each 10 ms frame. */
function envelope(signal: Float32Array, sampleRate: number): Float32Array {
  const hop = Math.floor(sampleRate * FRAME_SECONDS);
  const frames = Math.floor(signal.length / hop);
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let i = 0; i < hop; i++) sum += (signal[f * hop + i] as number) ** 2;
    out[f] = Math.sqrt(sum / hop);
  }
  return out;
}

/** Two one-pole low-pass filters in a row. */
function lowPass(signal: Float32Array, cutoff: number, sampleRate: number): Float32Array {
  const a = 1 - Math.exp((-2 * Math.PI * cutoff) / sampleRate);
  const out = new Float32Array(signal.length);
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < signal.length; i++) {
    y1 += a * ((signal[i] as number) - y1);
    y2 += a * (y1 - y2);
    out[i] = y2;
  }
  return out;
}

/** How much louder each frame is than the one before (never negative). */
function rises(env: Float32Array): Float32Array {
  const out = new Float32Array(env.length);
  for (let i = 1; i < env.length; i++) out[i] = Math.max(0, (env[i] as number) - (env[i - 1] as number));
  return out;
}

/** Counts clear jumps in loudness: a rise well above the average rise, at most one per 50 ms. */
function countOnsets(env: Float32Array): number {
  const flux = rises(env);
  let mean = 0;
  for (let i = 0; i < flux.length; i++) mean += flux[i] as number;
  mean /= Math.max(1, flux.length);
  let count = 0;
  let last = -10;
  for (let i = 1; i < flux.length - 1; i++) {
    const v = flux[i] as number;
    if (v > mean * 4 && v >= (flux[i - 1] as number) && v >= (flux[i + 1] as number) && i - last >= 5) {
      count++;
      last = i;
    }
  }
  return count;
}

/**
 * Tempo from the rhythm of the onsets: the beat length whose multiples line the onset pattern up
 * with itself best. Searches 60..200 bpm.
 */
export function estimateTempo(env: Float32Array): number {
  const flux = rises(env);
  const fps = 1 / FRAME_SECONDS;
  const maxLag = Math.min(flux.length - 1, Math.floor(fps * 4.2));
  const auto = new Float32Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = lag; i < flux.length; i++) sum += (flux[i] as number) * (flux[i - lag] as number);
    auto[lag] = sum / (flux.length - lag);
  }
  const at = (lag: number): number => {
    if (lag >= maxLag) return 0;
    const i = Math.floor(lag);
    const t = lag - i;
    return (auto[i] as number) * (1 - t) + (auto[i + 1] as number) * t;
  };
  let best = 0;
  let bestScore = -1;
  for (let bpm = 60; bpm <= 200; bpm += 0.25) {
    const beat = (60 / bpm) * fps;
    const score = at(beat) + at(beat * 2) + at(beat * 4) + 0.5 * at(beat / 2);
    if (score > bestScore) {
      bestScore = score;
      best = bpm;
    }
  }
  return best;
}

/** Ratio between two tempos with factors of two removed: 1 means "the same pulse". */
export function tempoRatio(measured: number, expected: number): number {
  let ratio = measured / expected;
  while (ratio > Math.SQRT2) ratio /= 2;
  while (ratio < Math.SQRT1_2) ratio *= 2;
  return ratio;
}

export function analyze(left: Float32Array, right: Float32Array, sampleRate: number): AudioStats {
  const n = Math.min(left.length, right.length);
  const mono = new Float32Array(n);
  let peak = 0;
  let sumSquares = 0;
  for (let i = 0; i < n; i++) {
    const l = left[i] as number;
    const r = right[i] as number;
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    sumSquares += (l * l + r * r) / 2;
    mono[i] = (l + r) / 2;
  }

  const size = 4096;
  const power = powerSpectrum(mono, size);
  const binHz = sampleRate / size;
  let low = 0;
  let mid = 0;
  let high = 0;
  let weighted = 0;
  for (let i = 1; i < power.length; i++) {
    const hz = i * binHz;
    const p = power[i] as number;
    if (hz < 150) low += p;
    else if (hz < 2000) mid += p;
    else high += p;
    weighted += p * hz;
  }
  const total = low + mid + high || 1;

  const lowEnv = envelope(lowPass(mono, 150, sampleRate), sampleRate);
  let lowPeak = 0;
  let lowMean = 0;
  for (let i = 0; i < lowEnv.length; i++) {
    lowPeak = Math.max(lowPeak, lowEnv[i] as number);
    lowMean += lowEnv[i] as number;
  }
  lowMean /= Math.max(1, lowEnv.length);
  const fullEnv = envelope(mono, sampleRate);
  const seconds = n / sampleRate;

  return {
    seconds,
    peak,
    rms: Math.sqrt(sumSquares / Math.max(1, n)),
    low: low / total,
    mid: mid / total,
    high: high / total,
    centroid: weighted / total,
    lowCrest: lowMean > 0 ? lowPeak / lowMean : 0,
    lowHitsPerSecond: countOnsets(lowEnv) / seconds,
    onsetsPerSecond: countOnsets(fullEnv) / seconds,
    tempo: estimateTempo(fullEnv),
  };
}
