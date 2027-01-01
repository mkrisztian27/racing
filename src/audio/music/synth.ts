/**
 * The orchestra. Every pitched layer is a fixed set of oscillators that run for the whole piece;
 * a note only schedules pitch, filter and loudness changes on them, so playing costs no new nodes.
 * Drums are pre-rendered buffers (see samples.ts): one short-lived source per hit.
 */
import type { Mixer } from '../mixer';
import type { DrumLayer, NoteEvent, PitchedLayer } from './compose';
import { isPitched, PITCHED_LAYERS } from './compose';
import { PALETTES, type Palette } from './palette';
import type { Mood } from './song';
import { midiToHz } from './theory';

/** Attack-hold-release on a gain or cutoff that is safe to re-trigger at any moment. */
function swell(param: AudioParam, t: number, peak: number, attack: number, hold: number, release: number, floor = 0): void {
  param.cancelScheduledValues(t);
  param.setTargetAtTime(peak, t, attack / 3);
  param.setTargetAtTime(floor, t + hold, release / 3);
}

function osc(ctx: BaseAudioContext, type: OscillatorType | PeriodicWave, detune: number, out: AudioNode): OscillatorNode {
  const node = ctx.createOscillator();
  if (typeof type === 'object') node.setPeriodicWave(type);
  else node.type = type;
  node.detune.value = detune;
  node.frequency.value = 110;
  node.connect(out);
  return node;
}

/** Hits scheduled ahead of time, remembered so a jump in the score can silence them. */
interface Pending {
  source: AudioScheduledSourceNode | null;
  /** The hit's own level, so it can be faded when it has to give way. */
  gain: GainNode | null;
  time: number;
  end: number;
  /** Changes every time the slot is reused. */
  serial: number;
}

interface Recent {
  slot: Pending;
  serial: number;
}

/**
 * A drum that is struck again stops ringing: the taiko group from the stroke before last (there are
 * several drums in it), every other drum from the last. This bounds the number of live sources
 * however dense the final lap gets.
 */
const HITS_PER_DRUM = 2;
const CHOKE = 0.03;

const PENDING_SLOTS = 48;
const FINAL_LEVEL = 1.2;
const FINAL_BRIGHTNESS = 1.35;

export class MusicSynth {
  /** The dry output of this piece (its reverb send is `verb`). */
  readonly out: GainNode;
  private readonly ctx: BaseAudioContext;
  private readonly palette: Palette;
  private readonly verb: GainNode;
  private readonly sources: OscillatorNode[] = [];
  private readonly extra: AudioScheduledSourceNode[] = [];
  private readonly pending: Pending[] = [];
  private pendingAt = 0;
  /** The last hits of each drum, newest first, for the choke. */
  private readonly recent = new Map<string, Recent[]>();
  private serial = 0;
  /** When each pitched layer's last note ends (audio clock), for counting voices. */
  private readonly layerEnd: Record<PitchedLayer, number> = { bass: 0, ostinato: 0, brass: 0, pad: 0, choir: 0, lead: 0 };
  /** Final lap: every pitched layer a little louder and brighter. */
  finalLap = false;

  // One entry per voice of each pitched layer.
  private readonly stringOscs: OscillatorNode[] = [];
  private readonly stringFilter: BiquadFilterNode;
  private readonly stringGain: GainNode;
  private readonly bassOscs: OscillatorNode[] = [];
  private readonly bassGain: GainNode;
  private readonly brassOscs: OscillatorNode[][] = [];
  private readonly brassFilter: BiquadFilterNode;
  private readonly brassGain: GainNode;
  private readonly padOscs: OscillatorNode[][] = [];
  private readonly padGain: GainNode;
  private readonly choirOscs: OscillatorNode[] = [];
  private readonly choirGain: GainNode;
  private readonly leadOscs: OscillatorNode[] = [];
  private readonly leadFilter: BiquadFilterNode;
  private readonly leadGain: GainNode;

  constructor(
    private readonly mixer: Mixer,
    mood: Mood,
  ) {
    const ctx = (this.ctx = mixer.ctx);
    const p = (this.palette = PALETTES[mood]);
    this.out = ctx.createGain();
    this.verb = ctx.createGain();
    this.out.connect(mixer.musicIn);
    // Layers send to the hall before `out`, so a fade has to turn down both.
    this.verb.connect(mixer.musicVerb);
    for (let i = 0; i < PENDING_SLOTS; i++) this.pending.push({ source: null, gain: null, time: 0, end: 0, serial: -1 });

    // --- strings: three saws, one an octave up, through a filter that snaps open on each note ---
    this.stringFilter = ctx.createBiquadFilter();
    this.stringFilter.type = 'lowpass';
    this.stringFilter.Q.value = 1.2;
    this.stringFilter.frequency.value = p.stringsCutoff;
    this.stringGain = this.layerBus('ostinato', this.stringFilter);
    const upper = ctx.createGain();
    upper.gain.value = 0.45;
    upper.connect(this.stringFilter);
    this.stringOscs.push(this.keep(osc(ctx, 'sawtooth', -9, this.stringFilter)), this.keep(osc(ctx, 'sawtooth', 8, this.stringFilter)), this.keep(osc(ctx, 'sawtooth', 1203, upper)));

    // --- bass: a sine for weight, a filtered saw for definition ---
    const bassFilter = ctx.createBiquadFilter();
    bassFilter.type = 'lowpass';
    bassFilter.frequency.value = 480;
    this.bassGain = this.layerBus('bass', bassFilter);
    const sub = ctx.createGain();
    sub.gain.value = 0.7;
    sub.connect(this.bassGain);
    const subOsc = this.keep(osc(ctx, 'sine', 0, sub));
    this.bassOscs.push(this.keep(osc(ctx, 'sawtooth', 0, bassFilter)), subOsc);

    // --- brass: three voices of paired saws and a square underneath, one slow-opening filter ---
    this.brassFilter = ctx.createBiquadFilter();
    this.brassFilter.type = 'lowpass';
    this.brassFilter.Q.value = 0.9;
    this.brassFilter.frequency.value = 220;
    this.brassGain = this.layerBus('brass', this.brassFilter);
    for (let voice = 0; voice < 3; voice++) {
      const voiceGain = ctx.createGain();
      voiceGain.gain.value = voice === 0 ? 0.5 : 0.36;
      voiceGain.connect(this.brassFilter);
      const oscs = [this.keep(osc(ctx, 'sawtooth', -6, voiceGain)), this.keep(osc(ctx, 'sawtooth', 7, voiceGain))];
      if (voice === 0) oscs.push(this.keep(osc(ctx, 'square', -1200, voiceGain)));
      this.brassOscs.push(oscs);
    }

    // --- pad: the shimmer on top (an organ for the station), with a slow tremolo ---
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = p.padCutoff;
    const padHigh = ctx.createBiquadFilter();
    padHigh.type = 'highpass';
    padHigh.frequency.value = 260;
    padFilter.connect(padHigh);
    const shimmer = ctx.createGain();
    padHigh.connect(shimmer);
    this.padGain = this.layerBus('pad', shimmer);
    const wave = ctx.createPeriodicWave(new Float32Array(p.padWave.length + 1), Float32Array.from([0, ...p.padWave]));
    const tremolo = ctx.createGain();
    tremolo.gain.value = 0.22;
    tremolo.connect(shimmer.gain);
    this.keep(osc(ctx, 'sine', 0, tremolo)).frequency.value = 4.3;
    for (let voice = 0; voice < 3; voice++) {
      this.padOscs.push([this.keep(osc(ctx, wave, -8, padFilter)), this.keep(osc(ctx, wave, 9, padFilter))]);
    }

    // --- choir: saws with vibrato and a breath of noise through vowel formants ---
    const vowel = ctx.createGain();
    const throat = ctx.createGain();
    for (const f of p.formants) {
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = f.freq;
      band.Q.value = f.q;
      const g = ctx.createGain();
      g.gain.value = f.gain;
      throat.connect(band).connect(g).connect(vowel);
    }
    this.choirGain = this.layerBus('choir', vowel);
    const vibrato = ctx.createGain();
    vibrato.gain.value = 9; // cents
    this.keep(osc(ctx, 'sine', 0, vibrato)).frequency.value = 5.1;
    for (let voice = 0; voice < 3; voice++) {
      const o = this.keep(osc(ctx, 'sawtooth', (voice - 1) * 6, throat));
      vibrato.connect(o.detune);
      this.choirOscs.push(o);
    }
    const breath = ctx.createBufferSource();
    breath.buffer = mixer.samples.noise;
    breath.loop = true;
    const breathGain = ctx.createGain();
    breathGain.gain.value = 0.25;
    breath.connect(breathGain).connect(throat);
    this.extra.push(breath);

    // --- lead: a horn-like pair of saws with a little glide ---
    this.leadFilter = ctx.createBiquadFilter();
    this.leadFilter.type = 'lowpass';
    this.leadFilter.Q.value = 1.5;
    this.leadFilter.frequency.value = 500;
    this.leadGain = this.layerBus('lead', this.leadFilter);
    const leadLow = ctx.createGain();
    leadLow.gain.value = 0.5;
    leadLow.connect(this.leadFilter);
    this.leadOscs.push(this.keep(osc(ctx, 'sawtooth', -5, this.leadFilter)), this.keep(osc(ctx, 'sawtooth', 6, this.leadFilter)), this.keep(osc(ctx, 'triangle', -1200, leadLow)));

    const now = ctx.currentTime;
    for (const o of this.sources) {
      mixer.track(o);
      o.start(now);
    }
    mixer.track(breath);
    breath.start(now);
    mixer.live.musicPieces++;
  }

  private keep(o: OscillatorNode): OscillatorNode {
    this.sources.push(o);
    return o;
  }

  /** A silent gain for one layer: `input` -> gain -> (out, hall). Notes open and close the gain. */
  private layerBus(layer: 'ostinato' | 'bass' | 'brass' | 'pad' | 'choir' | 'lead', input: AudioNode): GainNode {
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    input.connect(gain);
    gain.connect(this.out);
    const send = this.ctx.createGain();
    send.gain.value = this.palette.verb[layer] ?? 0;
    gain.connect(send).connect(this.verb);
    return gain;
  }

  /** Schedules one note to start at `time`; `stepDur` is the length of a sixteenth in seconds. */
  play(ev: NoteEvent, time: number, stepDur: number): void {
    const p = this.palette;
    const pitched = isPitched(ev.layer);
    const level = p.level[ev.layer] * ev.vel * (this.finalLap && pitched ? FINAL_LEVEL : 1);
    const bright = this.finalLap ? FINAL_BRIGHTNESS : 1;
    const dur = ev.dur * stepDur;
    const hz = midiToHz(ev.midi);
    if (!isPitched(ev.layer)) {
      if (ev.layer === 'riser') this.riser(time, dur, level);
      else this.hit(ev.layer, time, level, ev.voice);
      return;
    }
    this.layerEnd[ev.layer] = time + dur;
    switch (ev.layer) {
      case 'ostinato': {
        for (const o of this.stringOscs) o.frequency.setValueAtTime(hz, time);
        // A short bow stroke: quick bite, then off before the next note.
        swell(this.stringGain.gain, time, level, 0.012, dur * 0.5, Math.min(0.09, dur * 0.45));
        const f = this.stringFilter.frequency;
        f.cancelScheduledValues(time);
        f.setValueAtTime((p.stringsCutoff + p.stringsBite * ev.vel) * bright, time);
        f.setTargetAtTime(p.stringsCutoff * bright, time + 0.01, 0.045);
        break;
      }
      case 'bass': {
        for (const o of this.bassOscs) o.frequency.setTargetAtTime(hz, time, 0.006);
        swell(this.bassGain.gain, time, level, 0.015, Math.max(0.05, dur * 0.7), 0.1, level * 0.1);
        break;
      }
      case 'brass': {
        const oscs = this.brassOscs[ev.voice % 3] as OscillatorNode[];
        for (const o of oscs) o.frequency.setTargetAtTime(hz, time, 0.02);
        if (ev.voice === 0) {
          // The swell: loudness and brightness rise together over most of the note. Short notes are
          // accents: they speak at once and are gone before the next one.
          const accent = dur < 0.6;
          swell(this.brassGain.gain, time, level, accent ? 0.03 : dur * 0.55, dur * 0.8, accent ? 0.12 : 0.35);
          swell(this.brassFilter.frequency, time, (350 + p.brassOpen * ev.vel) * bright, accent ? 0.05 : dur * 0.7, dur * 0.8, accent ? 0.15 : 0.4, 240);
        }
        break;
      }
      case 'pad': {
        const oscs = this.padOscs[ev.voice % 3] as OscillatorNode[];
        for (const o of oscs) o.frequency.setTargetAtTime(hz, time, 0.08);
        if (ev.voice === 0) swell(this.padGain.gain, time, level, 0.5, dur, 1.2);
        break;
      }
      case 'choir': {
        (this.choirOscs[ev.voice % 3] as OscillatorNode).frequency.setTargetAtTime(hz, time, 0.05);
        if (ev.voice === 0) swell(this.choirGain.gain, time, level, 0.45, dur, 0.9);
        break;
      }
      case 'lead': {
        for (const o of this.leadOscs) o.frequency.setTargetAtTime(hz, time, 0.018);
        swell(this.leadGain.gain, time, level, 0.05, dur * 0.92, 0.12);
        swell(this.leadFilter.frequency, time, p.leadCutoff * bright, 0.09, dur * 0.9, 0.25, 600);
        break;
      }
    }
  }

  private remember(source: AudioScheduledSourceNode, gain: GainNode, time: number, seconds: number): Pending {
    const slot = this.pending[this.pendingAt] as Pending;
    slot.source = source;
    slot.gain = gain;
    slot.time = time;
    slot.end = time + seconds;
    slot.serial = this.serial++;
    this.pendingAt = (this.pendingAt + 1) % PENDING_SLOTS;
    return slot;
  }

  /** Fades out the hit of `layer` from `HITS_PER_DRUM` strokes ago as the new one lands at `time`. */
  private choke(layer: string, hit: Pending, time: number): void {
    let list = this.recent.get(layer);
    if (!list) {
      list = [];
      for (let i = 0; i < HITS_PER_DRUM; i++) list.push({ slot: hit, serial: -1 });
      this.recent.set(layer, list);
    }
    const oldest = list[layer === 'taiko' ? HITS_PER_DRUM - 1 : 0] as Recent;
    const old = oldest.slot;
    // Slots are reused: only touch this one while it still holds that older hit.
    if (old.serial === oldest.serial && old.source && old.gain && old.time < time && old.end > time) {
      old.gain.gain.setTargetAtTime(0, time, CHOKE);
      try {
        old.source.stop(time + CHOKE * 4);
      } catch {
        // Already stopped.
      }
      old.end = time + CHOKE * 4;
    }
    for (let i = HITS_PER_DRUM - 1; i > 0; i--) {
      (list[i] as Recent).slot = (list[i - 1] as Recent).slot;
      (list[i] as Recent).serial = (list[i - 1] as Recent).serial;
    }
    (list[0] as Recent).slot = hit;
    (list[0] as Recent).serial = hit.serial;
  }

  /** How many parts of the score are sounding at `now`: pitched layers plus live drum hits. */
  voices(now: number): number {
    let n = 0;
    for (const layer of PITCHED_LAYERS) if (this.layerEnd[layer] > now) n++;
    for (const slot of this.pending) if (slot.source && slot.time <= now && slot.end > now) n++;
    return n;
  }

  private hit(layer: Exclude<DrumLayer, 'riser'>, time: number, level: number, tune: number): void {
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = this.mixer.samples[layer];
    const tuned = layer === 'taiko' || layer === 'lowDrum';
    source.playbackRate.value = (tuned ? this.palette.drumTune : 1) * Math.pow(2, tune / 12);
    const gain = ctx.createGain();
    gain.gain.value = level;
    source.connect(gain);
    gain.connect(this.out);
    const send = this.palette.verb[layer] ?? 0;
    if (send > 0) {
      const toHall = ctx.createGain();
      toHall.gain.value = send;
      gain.connect(toHall).connect(this.verb);
    }
    this.mixer.track(source);
    source.start(time);
    const seconds = (source.buffer as AudioBuffer).duration / source.playbackRate.value;
    this.choke(layer, this.remember(source, gain, time, seconds), time);
  }

  /** Filtered noise sweeping upwards and getting louder, cut off at the bar line. */
  private riser(time: number, dur: number, level: number): void {
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = this.mixer.samples.noise;
    source.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 1.8;
    band.frequency.setValueAtTime(260, time);
    band.frequency.exponentialRampToValueAtTime(7000, time + dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, level), time + dur * 0.97);
    gain.gain.linearRampToValueAtTime(0, time + dur);
    source.connect(band).connect(gain);
    gain.connect(this.out);
    const toHall = ctx.createGain();
    toHall.gain.value = this.palette.verb.riser ?? 0;
    gain.connect(toHall).connect(this.verb);
    this.mixer.track(source);
    source.start(time);
    source.stop(time + dur + 0.02);
    this.remember(source, gain, time, dur + 0.02);
  }

  /** A riser and an accelerating drum roll filling `dur` seconds before the score lands somewhere new. */
  windUp(time: number, dur: number): void {
    const p = this.palette;
    this.riser(time, dur, p.level.riser * 1.6);
    const hits = 7;
    for (let i = 0; i < hits; i++) {
      // Closer and closer together, higher and louder.
      const at = time + dur * Math.sqrt(i / hits);
      this.hit('taiko', at, p.level.taiko * (0.45 + 0.5 * (i / (hits - 1))), i);
      if (i >= 3) this.hit('snare', at, p.level.snare * (0.4 + 0.1 * i), 0);
    }
  }

  /** Silences everything scheduled from `time` on, ready for the score to jump somewhere else. */
  flush(time: number): void {
    for (const slot of this.pending) {
      if (slot.source && slot.time >= time - 0.001) {
        try {
          slot.source.stop(time);
        } catch {
          // Already stopped.
        }
        slot.source = null;
        slot.gain = null;
      }
    }
    const gains = [this.stringGain, this.bassGain, this.brassGain, this.padGain, this.choirGain, this.leadGain];
    for (const g of gains) {
      g.gain.cancelScheduledValues(time);
      g.gain.setTargetAtTime(0, time, 0.03);
    }
  }

  fadeIn(time: number, seconds: number): void {
    for (const g of [this.out.gain, this.verb.gain]) {
      g.setValueAtTime(0, time);
      // Not a ramp: fadeOutAndStop() may cancel this half way, and a cancelled ramp jumps back to 0.
      g.setTargetAtTime(1, time, seconds / 4);
    }
  }

  /** Fades out and frees every node once the fade is over. */
  fadeOutAndStop(time: number, seconds: number): void {
    for (const g of [this.out.gain, this.verb.gain]) {
      g.cancelScheduledValues(time);
      g.setTargetAtTime(0, time, seconds / 4);
    }
    const end = time + seconds * 1.5;
    for (const o of [...this.sources, ...this.extra]) o.stop(end);
    for (const slot of this.pending) {
      if (slot.source && slot.time >= time) {
        try {
          slot.source.stop(end);
        } catch {
          // Already stopped.
        }
      }
      slot.source = null;
      slot.gain = null;
    }
    this.recent.clear();
    const last = this.sources[0];
    if (last) {
      last.onended = () => {
        this.out.disconnect();
        this.verb.disconnect();
        this.mixer.live.musicPieces--;
      };
    }
  }
}
