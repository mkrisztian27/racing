/**
 * The sounds that never stop during a race: the local engine with its boost layer, drift screech,
 * wind, off-road rumble, the engines of the two nearest rivals, and the timed beeps (roulette,
 * incoming seeker or comet). All nodes are created once; update() only moves their parameters.
 */
import { clamp, damp } from '@/core/math';
import type { IWorld, KartState } from '@/core/sim';
import type { SpeedClass } from '@/core/types';
import type { Mixer } from './mixer';
import type { SfxPlayer } from './sfx/player';
import { place, type Placement } from './spatial';

/**
 * Top speed of each class in m/s. Mirrors TOP_SPEED in sim/tuning.ts (audio may not import the
 * simulation); only the engine note depends on it.
 */
const TOP_SPEED: Record<SpeedClass, number> = { cruise: 24, race: 29, hyper: 34 };

const ENGINE_BASE_HZ = 58;
/** Each engine oscillator as a multiple of the engine note, with its level. */
const ENGINE_PARTIALS: readonly (readonly [OscillatorType, number, number])[] = [
  ['sawtooth', 1, 0.6],
  ['square', 0.5, 0.35],
  ['sawtooth', 2.01, 0.22],
];
const RIVALS = 2;
/** How long the warning keeps beeping on its own when no chasing entity can be found. */
const WARNING_FALLBACK = 2.5;

/** Engine pitch as a multiple of the idle note: 0.8 at rest, 1.5 at top speed. */
export function enginePitch(speed: number, topSpeed: number): number {
  const ratio = topSpeed > 0 ? clamp(Math.abs(speed) / topSpeed, 0, 1.6) : 0;
  return 0.8 + 0.7 * ratio;
}

/** Seconds between warning beeps: slow when the threat is far, frantic when it is on you. */
export function warningInterval(distance: number): number {
  return clamp(distance / 90, 0.11, 0.55);
}

/** Seconds between two changes of one parameter: a new one every frame is work no ear can tell. */
const MIN_STEP = 0.03;

/**
 * Moves an AudioParam only when the wanted value has really changed, and not on every frame, to keep
 * its timeline short: a browser that never forgets old changes works harder with every lap.
 */
class Follow {
  /** The value last asked for. */
  last = Number.NaN;
  private at = -1;
  constructor(
    private readonly param: AudioParam,
    private readonly timeConstant: number,
    private readonly epsilon: number,
  ) {}

  set(value: number, now: number): void {
    if (Math.abs(value - this.last) <= this.epsilon) return;
    // What is held back here is asked for again on the next frame; "off" may be the last call, so it never is.
    if (value !== 0 && now - this.at < MIN_STEP) return;
    this.last = value;
    this.at = now;
    this.param.setTargetAtTime(value, now, this.timeConstant);
  }
}

interface RivalVoice {
  freq: Follow;
  gain: Follow;
  pan: Follow | null;
}

export class RaceLoops {
  private readonly sources: AudioScheduledSourceNode[] = [];
  private readonly engineFreqs: Follow[] = [];
  private readonly engineCutoff: Follow;
  private readonly engineGain: Follow;
  private readonly growlRate: Follow;
  private readonly whineFreq: Follow;
  private readonly boostGain: Follow;
  private readonly driftGain: Follow;
  private readonly driftFreq: Follow;
  private readonly windGain: Follow;
  private readonly windCutoff: Follow;
  private readonly rumbleGain: Follow;
  private readonly rivals: RivalVoice[] = [];
  private readonly spot: Placement = { gain: 0, pan: 0 };

  private rev = 0;
  private rouletteTimer = 0;
  private warnTimer = 0;
  private warnLeft = 0;
  private warnComet = false;
  private hadShield = false;
  private shieldItemAt = -10;

  constructor(
    private readonly mixer: Mixer,
    private readonly sfx: SfxPlayer,
  ) {
    const ctx = mixer.ctx;
    const gainNode = (value: number, to: AudioNode | AudioParam): GainNode => {
      const g = ctx.createGain();
      g.gain.value = value;
      // connect() takes a node or a parameter; the overloads only differ in their return type.
      g.connect(to as AudioNode);
      return g;
    };
    const filter = (type: BiquadFilterType, freq: number, q: number, to: AudioNode): BiquadFilterNode => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      f.connect(to);
      return f;
    };
    const oscillator = (type: OscillatorType, to: AudioNode): OscillatorNode => {
      const o = ctx.createOscillator();
      o.type = type;
      o.connect(to);
      this.sources.push(o);
      return o;
    };

    // --- engine: three oscillators an octave apart, a filter that opens with speed, a growl ---
    const engineOut = gainNode(0, mixer.sfxIn);
    const growl = gainNode(1, engineOut);
    const engineFilter = filter('lowpass', 400, 1.4, growl);
    for (const [type, ratio, level] of ENGINE_PARTIALS) {
      const o = oscillator(type, gainNode(level, engineFilter));
      o.frequency.value = ENGINE_BASE_HZ * ratio;
      this.engineFreqs.push(new Follow(o.frequency, 0.04, 0.15));
    }
    const lfo = oscillator('sine', gainNode(0.28, growl.gain));
    lfo.frequency.value = 10;
    this.growlRate = new Follow(lfo.frequency, 0.1, 0.3);
    this.engineCutoff = new Follow(engineFilter.frequency, 0.06, 8);
    this.engineGain = new Follow(engineOut.gain, 0.08, 0.003);

    // --- shared noise for everything that hisses or rumbles ---
    const noise = ctx.createBufferSource();
    noise.buffer = mixer.samples.noise;
    noise.loop = true;
    this.sources.push(noise);

    // --- boost: a rush of air and a whine two octaves above the engine ---
    const boostOut = gainNode(0, mixer.sfxIn);
    noise.connect(filter('bandpass', 1500, 0.8, boostOut));
    const whine = oscillator('sawtooth', gainNode(0.18, filter('lowpass', 2600, 1, boostOut)));
    this.whineFreq = new Follow(whine.frequency, 0.05, 0.5);
    this.boostGain = new Follow(boostOut.gain, 0.07, 0.003);

    // --- drift screech ---
    const driftOut = gainNode(0, mixer.sfxIn);
    const driftBand = filter('bandpass', 2300, 4.5, driftOut);
    noise.connect(driftBand);
    this.driftGain = new Follow(driftOut.gain, 0.04, 0.003);
    this.driftFreq = new Follow(driftBand.frequency, 0.08, 10);

    // --- wind and off-road rumble ---
    const windOut = gainNode(0, mixer.sfxIn);
    const windFilter = filter('lowpass', 600, 0.5, windOut);
    noise.connect(windFilter);
    this.windGain = new Follow(windOut.gain, 0.15, 0.002);
    this.windCutoff = new Follow(windFilter.frequency, 0.15, 15);
    const rumbleOut = gainNode(0, mixer.sfxIn);
    noise.connect(filter('lowpass', 240, 0.7, rumbleOut));
    this.rumbleGain = new Follow(rumbleOut.gain, 0.06, 0.003);

    // --- the nearest rivals ---
    for (let i = 0; i < RIVALS; i++) {
      const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
      if (panner) panner.connect(mixer.sfxIn);
      const out = gainNode(0, panner ?? mixer.sfxIn);
      const o = oscillator('sawtooth', filter('lowpass', 750, 1, out));
      this.rivals.push({
        freq: new Follow(o.frequency, 0.06, 0.2),
        gain: new Follow(out.gain, 0.12, 0.002),
        pan: panner ? new Follow(panner.pan, 0.1, 0.02) : null,
      });
    }

    const now = ctx.currentTime;
    for (const s of this.sources) {
      mixer.track(s);
      s.start(now);
    }
  }

  /** The local kart has just been targeted: beep until the threat is gone. */
  targeted(by: 'seeker' | 'comet'): void {
    this.warnLeft = WARNING_FALLBACK;
    this.warnComet = by === 'comet';
    this.warnTimer = 0.25;
  }

  /** The shield item's own sound is playing: skip the generic shield-up sound. */
  shieldRaised(): void {
    this.shieldItemAt = this.mixer.ctx.currentTime;
  }

  private silence(now: number): void {
    this.engineGain.set(0, now);
    this.boostGain.set(0, now);
    this.driftGain.set(0, now);
    this.windGain.set(0, now);
    this.rumbleGain.set(0, now);
    for (const rival of this.rivals) rival.gain.set(0, now);
    this.rev = 0;
    this.warnLeft = 0;
    this.hadShield = false;
  }

  update(world: IWorld | null, local: number, dt: number): void {
    const now = this.mixer.ctx.currentTime;
    const kart = world?.karts[local];
    if (!world || !kart) {
      this.silence(now);
      return;
    }
    const top = TOP_SPEED[world.setup.speed] * kart.mods.topSpeed;
    const ratio = clamp(Math.abs(kart.speed) / top, 0, 1.6);
    const away = kart.respawnT > 0;

    // On the grid the engine answers the throttle even though the kart cannot move yet.
    const revving = world.phase === 'countdown' ? kart.input.throttle * 0.55 : 0;
    this.rev = damp(this.rev, Math.max(ratio, revving), 7, dt);
    const boosting = kart.boostT > 0 || kart.warpT > 0;
    // A spin-out makes the note wobble.
    const wobble = kart.spinT > 0 ? 1 + 0.18 * Math.sin(world.time * 40) : 1;
    const hz = ENGINE_BASE_HZ * enginePitch(this.rev * top, top) * wobble;
    for (let i = 0; i < this.engineFreqs.length; i++) {
      (this.engineFreqs[i] as Follow).set(hz * (ENGINE_PARTIALS[i] as (typeof ENGINE_PARTIALS)[number])[1], now);
    }
    this.growlRate.set(9 + 24 * this.rev, now);
    this.engineCutoff.set(330 + 1500 * this.rev + 450 * kart.input.throttle, now);
    this.engineGain.set(away ? 0.02 : 0.1 + 0.07 * Math.min(1, this.rev) + 0.03 * kart.input.throttle, now);

    this.whineFreq.set(hz * 4, now);
    this.boostGain.set(boosting && !away ? (kart.warpT > 0 ? 0.2 : 0.14) : 0, now);

    const drifting = kart.driftDir !== 0 && kart.grounded && !away;
    this.driftGain.set(drifting ? 0.07 + 0.025 * kart.driftTier : 0, now);
    this.driftFreq.set(2300 + 450 * kart.driftTier, now);

    this.windGain.set(away ? 0 : 0.05 * Math.min(1.5, ratio * ratio) * (kart.grounded ? 1 : 1.6), now);
    this.windCutoff.set(500 + 1400 * ratio, now);
    this.rumbleGain.set(kart.offroad && kart.grounded && !away ? 0.16 * Math.min(1, ratio * 2.5) : 0, now);

    this.updateRivals(world, kart, local, now);
    this.updateBeeps(world, kart, local, dt);

    const shielded = kart.shieldT > 0;
    if (shielded && !this.hadShield && now - this.shieldItemAt > 0.5) this.sfx.play('shieldUp');
    this.hadShield = shielded;
  }

  private updateRivals(world: IWorld, me: KartState, local: number, now: number): void {
    // The two nearest karts that are actually driving, found without allocating.
    let first = -1;
    let second = -1;
    let firstD = Infinity;
    let secondD = Infinity;
    const karts = world.karts;
    for (let i = 0; i < karts.length; i++) {
      const k = karts[i] as KartState;
      if (i === local || k.respawnT > 0) continue;
      const dx = k.pos.x - me.pos.x;
      const dy = k.pos.y - me.pos.y;
      const dz = k.pos.z - me.pos.z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < firstD) {
        second = first;
        secondD = firstD;
        first = i;
        firstD = d;
      } else if (d < secondD) {
        second = i;
        secondD = d;
      }
    }
    for (let v = 0; v < this.rivals.length; v++) {
      const voice = this.rivals[v] as RivalVoice;
      const id = v === 0 ? first : second;
      const k = id >= 0 ? karts[id] : undefined;
      if (!k) {
        voice.gain.set(0, now);
        continue;
      }
      const top = TOP_SPEED[world.setup.speed] * k.mods.topSpeed;
      place(me.pos, me.fwd, me.up, k.pos, this.spot);
      // Each kart is tuned a little differently so two rivals do not merge into one note.
      voice.freq.set(ENGINE_BASE_HZ * 1.5 * enginePitch(k.speed, top) * (1 + id * 0.021), now);
      voice.gain.set(0.1 * this.spot.gain, now);
      voice.pan?.set(this.spot.pan, now);
    }
  }

  private updateBeeps(world: IWorld, me: KartState, local: number, dt: number): void {
    if (me.rouletteT > 0) {
      this.rouletteTimer -= dt;
      if (this.rouletteTimer <= 0) {
        // The ticks slow down as the roulette is about to settle.
        this.rouletteTimer = me.rouletteT < 0.6 ? 0.14 : 0.075;
        this.sfx.play('rouletteTick', 1, 0, me.rouletteT < 0.6 ? 0 : 1);
      }
    } else {
      this.rouletteTimer = 0;
    }

    // Anything still chasing the local kart keeps the warning alive and sets its pace.
    let threat = Infinity;
    let comet = false;
    const entities = world.entities;
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e || e.target !== local || (e.kind !== 'seeker' && e.kind !== 'comet')) continue;
      const dx = e.pos.x - me.pos.x;
      const dy = e.pos.y - me.pos.y;
      const dz = e.pos.z - me.pos.z;
      // A comet has no useful distance: its urgency is how close it is to landing.
      const d = e.kind === 'comet' ? Math.max(0, e.ttl - e.age) * 25 : Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < threat) {
        threat = d;
        comet = e.kind === 'comet';
      }
    }
    if (threat < Infinity) this.warnComet = comet;
    else if (this.warnLeft > 0) this.warnLeft -= dt;
    if (threat === Infinity && this.warnLeft <= 0) return;

    this.warnTimer -= dt;
    if (this.warnTimer <= 0) {
      this.warnTimer = warningInterval(threat < Infinity ? threat : 30);
      this.sfx.play('targetBeep', 1, 0, this.warnComet ? 1 : 0);
    }
  }

  /** How many of the continuous sounds are audible right now. */
  audible(): number {
    const on = (gain: Follow) => (gain.last > 0.004 ? 1 : 0);
    let n = on(this.engineGain) + on(this.boostGain) + on(this.driftGain) + on(this.windGain) + on(this.rumbleGain);
    for (let i = 0; i < this.rivals.length; i++) n += on((this.rivals[i] as RivalVoice).gain);
    return n;
  }

  dispose(): void {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        // Never started or already stopped.
      }
    }
  }
}
