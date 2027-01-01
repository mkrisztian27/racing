/**
 * The mix: music and effects buses, one shared hall reverb, and a master chain that keeps the
 * output below full scale. Built on BaseAudioContext so the same graph renders offline in tests.
 */
import { takePrepared } from './prepare';
import { SAMPLE_NAMES, type SampleName } from './samples';

export interface Mixer {
  readonly ctx: BaseAudioContext;
  /** Dry inputs. */
  readonly musicIn: GainNode;
  readonly sfxIn: GainNode;
  /** Reverb sends (already scaled by the matching volume). */
  readonly musicVerb: GainNode;
  readonly sfxVerb: GainNode;
  /** The last node before the destination: tap it with an analyser to measure the output. */
  readonly output: GainNode;
  /** The two dynamics stages, so a test can read how hard they are working (`reduction`, dB). */
  readonly glue: DynamicsCompressorNode;
  readonly limiter: DynamicsCompressorNode;
  readonly samples: Record<SampleName, AudioBuffer>;
  /** Running totals for the leak checks: sources that have started and not yet ended, pieces of music alive. */
  readonly live: { sources: number; musicPieces: number };
  /** Call for every source that is started: counts it until it ends. No allocation per call. */
  track(source: AudioScheduledSourceNode): void;
  setVolumes(music: number, sfx: number): void;
  /**
   * Dips the music by `amount` (0..1) for `seconds` so a fanfare or an important effect is heard
   * over it, then lets it back with time constant `recover`. A smaller dip never cuts a deeper one short.
   */
  duckMusic(amount: number, seconds: number, recover?: number): void;
  dispose(): void;
}

/** The output can never exceed this, whatever goes in. */
export const CEILING = 0.96;

/** Below the knee the safety curve leaves the signal alone. */
const KNEE = 0.6;
/**
 * DynamicsCompressorNode adds make-up gain by itself (about +4 dB at the glue settings below).
 * This takes it back out, so the compressor evens the mix out without making it louder.
 */
const GLUE_TRIM = 0.62;
/** Full music volume still leaves room for the effects on top. */
const MUSIC_TRIM = 0.8;
/** Milliseconds between the first sound and its reverb. */
const HALL_DELAY = 60;

function softClipCurve(): Float32Array<ArrayBuffer> {
  const n = 4097;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const room = CEILING - KNEE;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    // Straight through up to the knee, then bending smoothly towards the ceiling.
    const y = a <= KNEE ? a : KNEE + room * Math.tanh((a - KNEE) / room);
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

function bufferOf(ctx: BaseAudioContext, channels: Float32Array[], rate = ctx.sampleRate): AudioBuffer {
  const buffer = ctx.createBuffer(channels.length, (channels[0] as Float32Array).length, rate);
  channels.forEach((data, ch) => buffer.getChannelData(ch).set(data));
  return buffer;
}

/** `light`: the cheaper mix for phones and small computers. */
export function createMixer(ctx: BaseAudioContext, light = false): Mixer {
  const prepared = takePrepared();
  const samples = {} as Record<SampleName, AudioBuffer>;
  for (const name of SAMPLE_NAMES) {
    const { data, rate } = prepared.sample(name, ctx.sampleRate);
    samples[name] = bufferOf(ctx, [data], rate);
  }

  const musicIn = ctx.createGain();
  const sfxIn = ctx.createGain();
  const musicGain = ctx.createGain();
  const sfxGain = ctx.createGain();
  const duck = ctx.createGain();
  const musicVerb = ctx.createGain();
  const sfxVerb = ctx.createGain();
  const sum = ctx.createGain();
  // Headroom before the master chain, so the limiter only catches the drum hits and the mix keeps its punch.
  sum.gain.value = 0.7;

  const reverb = ctx.createConvolver();
  const openHall = () => {
    try {
      reverb.buffer = bufferOf(ctx, prepared.hall(light, ctx.sampleRate));
    } catch {
      // The mix simply stays dry.
    }
  };
  // The longest single piece of work at the first tap: in the game it follows a moment later.
  if ('startRendering' in ctx) openHall();
  else setTimeout(openHall, HALL_DELAY);
  const verbReturn = ctx.createGain();
  // A ConvolverNode evens out the power of its buffer: half the length comes out 3 dB quieter.
  verbReturn.gain.value = light ? 0.55 * Math.SQRT2 : 0.55;

  // Glue first, then a fast limiter, then a curve that cannot exceed the ceiling.
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -12;
  glue.knee.value = 10;
  glue.ratio.value = 2.5;
  glue.attack.value = 0.008;
  glue.release.value = 0.22;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 2;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.09;
  const clip = ctx.createWaveShaper();
  clip.curve = softClipCurve();
  const output = ctx.createGain();

  musicIn.connect(duck).connect(musicGain).connect(sum);
  sfxIn.connect(sfxGain).connect(sum);
  musicVerb.connect(reverb);
  sfxVerb.connect(reverb);
  reverb.connect(verbReturn).connect(sum);
  const trim = ctx.createGain();
  trim.gain.value = GLUE_TRIM;
  sum.connect(glue).connect(trim).connect(limiter).connect(clip).connect(output).connect(ctx.destination);

  let musicVolume = 1;
  let sfxVolume = 1;
  const apply = (immediate: boolean) => {
    const t = ctx.currentTime;
    const targets: [AudioParam, number][] = [
      [musicGain.gain, musicVolume * MUSIC_TRIM],
      [musicVerb.gain, musicVolume * MUSIC_TRIM],
      [sfxGain.gain, sfxVolume],
      [sfxVerb.gain, sfxVolume],
    ];
    for (const [param, value] of targets) {
      if (immediate) param.value = value;
      else param.setTargetAtTime(value, t, 0.04);
    }
  };
  apply(true);

  let duckUntil = 0;
  let duckDepth = 0;
  const live = { sources: 0, musicPieces: 0 };
  const ended = () => {
    live.sources--;
  };

  return {
    ctx,
    musicIn,
    sfxIn,
    musicVerb,
    sfxVerb,
    output,
    glue,
    limiter,
    samples,
    live,
    track(source) {
      live.sources++;
      source.addEventListener('ended', ended);
    },
    setVolumes(music, sfx) {
      musicVolume = Math.min(1, Math.max(0, Number.isFinite(music) ? music : 1));
      sfxVolume = Math.min(1, Math.max(0, Number.isFinite(sfx) ? sfx : 1));
      apply(false);
    },
    duckMusic(amount, seconds, recover = 0.5) {
      const t = ctx.currentTime;
      if (t < duckUntil && amount < duckDepth) return;
      duckDepth = amount;
      duckUntil = t + seconds;
      duck.gain.cancelScheduledValues(t);
      duck.gain.setTargetAtTime(1 - amount, t, Math.min(0.08, recover / 4));
      duck.gain.setTargetAtTime(1, t + seconds, recover);
    },
    dispose() {
      output.disconnect();
    },
  };
}
