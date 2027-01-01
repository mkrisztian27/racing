/**
 * Building blocks for one-shot effects: tones that glide, bursts of filtered noise, brassy notes
 * and pre-rendered hits. Every effect plays into one of a fixed pool of output slots (gain + pan +
 * reverb send), which caps how many effects can sound at once and reuses those nodes for ever.
 */
import type { Mixer } from '../mixer';
import type { SampleName } from '../samples';

export interface Slot {
  readonly out: GainNode;
  readonly pan: StereoPannerNode | null;
  readonly send: GainNode;
  /** Start time of the effect now using the slot. */
  t: number;
  /** When it will have finished. */
  end: number;
}

export const MAX_SFX = 8;

export class SfxKit {
  readonly ctx: BaseAudioContext;
  private readonly slots: Slot[] = [];

  constructor(private readonly mixer: Mixer) {
    const ctx = (this.ctx = mixer.ctx);
    for (let i = 0; i < MAX_SFX; i++) {
      const out = ctx.createGain();
      const send = ctx.createGain();
      // StereoPannerNode is missing on very old Safari: those devices simply get no panning.
      const pan = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
      if (pan) out.connect(pan).connect(mixer.sfxIn);
      else out.connect(mixer.sfxIn);
      out.connect(send).connect(mixer.sfxVerb);
      this.slots.push({ out, pan, send, t: 0, end: 0 });
    }
  }

  /** How many effects are sounding right now. */
  active(): number {
    const now = this.ctx.currentTime;
    let n = 0;
    for (const slot of this.slots) if (slot.end > now) n++;
    return n;
  }

  /**
   * Claims a slot. When all are busy, or `limit` effects are already sounding, an ordinary effect
   * is dropped (returns null); an important one takes over the slot that was closest to finishing.
   */
  begin(gain: number, pan: number, verb: number, priority: boolean, limit = MAX_SFX): Slot | null {
    const now = this.ctx.currentTime;
    let chosen: Slot | null = null;
    let soonest: Slot = this.slots[0] as Slot;
    let busy = 0;
    for (const slot of this.slots) {
      if (slot.end <= now) {
        if (!chosen) chosen = slot;
        continue;
      }
      busy++;
      if (slot.end < soonest.end) soonest = slot;
    }
    if (!priority && busy >= limit) return null;
    if (!chosen) {
      if (!priority) return null;
      chosen = soonest;
    }
    chosen.out.gain.value = gain;
    if (chosen.pan) chosen.pan.pan.value = pan;
    chosen.send.gain.value = verb;
    chosen.t = now + 0.005;
    chosen.end = chosen.t;
    return chosen;
  }

  private envelope(gain: GainNode, t0: number, dur: number, peak: number, attack: number): void {
    const rise = Math.min(attack, dur * 0.9);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(peak, t0 + rise);
    gain.gain.setTargetAtTime(0, t0 + rise, Math.max(0.005, (dur - rise) / 4));
  }

  private finish(slot: Slot, source: AudioScheduledSourceNode, t0: number, dur: number): void {
    this.mixer.track(source);
    source.start(t0);
    source.stop(t0 + dur + 0.03);
    slot.end = Math.max(slot.end, t0 + dur + 0.03);
  }

  /** An oscillator gliding from f0 to f1 Hz, starting `at` seconds into the effect. */
  tone(slot: Slot, type: OscillatorType, f0: number, f1: number, at: number, dur: number, peak: number, attack = 0.004): void {
    const ctx = this.ctx;
    const t0 = slot.t + at;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
    const g = ctx.createGain();
    this.envelope(g, t0, dur, peak, attack);
    o.connect(g).connect(slot.out);
    this.finish(slot, o, t0, dur);
  }

  /** Noise through a filter whose frequency sweeps from f0 to f1 Hz. */
  noise(slot: Slot, filter: BiquadFilterType, f0: number, f1: number, q: number, at: number, dur: number, peak: number, attack = 0.004): void {
    const ctx = this.ctx;
    const t0 = slot.t + at;
    const source = ctx.createBufferSource();
    source.buffer = this.mixer.samples.noise;
    source.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t0 + dur);
    const g = ctx.createGain();
    this.envelope(g, t0, dur, peak, attack);
    source.connect(f).connect(g).connect(slot.out);
    // A different stretch of the noise each time, so repeats do not sound identical.
    this.mixer.track(source);
    source.start(t0, Math.random() * 1.5);
    source.stop(t0 + dur + 0.03);
    slot.end = Math.max(slot.end, t0 + dur + 0.03);
  }

  /** A fanfare note: two detuned saws through a filter that opens with the attack. */
  brass(slot: Slot, hz: number, at: number, dur: number, peak: number): void {
    const ctx = this.ctx;
    const t0 = slot.t + at;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 1;
    f.frequency.setValueAtTime(500, t0);
    f.frequency.setTargetAtTime(3200, t0, 0.03);
    f.frequency.setTargetAtTime(900, t0 + Math.min(0.12, dur * 0.5), dur / 2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + 0.025);
    g.gain.setTargetAtTime(peak * 0.7, t0 + 0.03, 0.08);
    g.gain.setTargetAtTime(0, t0 + dur * 0.8, dur * 0.08 + 0.02);
    f.connect(g).connect(slot.out);
    for (const detune of [-7, 7]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz;
      o.detune.value = detune;
      o.connect(f);
      this.finish(slot, o, t0, dur + 0.15);
    }
  }

  /** One of the pre-rendered hits at a playback rate. */
  sample(slot: Slot, name: SampleName, at: number, rate: number, peak: number): void {
    const ctx = this.ctx;
    const t0 = slot.t + at;
    const source = ctx.createBufferSource();
    const buffer = this.mixer.samples[name];
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = peak;
    source.connect(g).connect(slot.out);
    this.mixer.track(source);
    source.start(t0);
    slot.end = Math.max(slot.end, t0 + buffer.duration / rate);
  }
}
