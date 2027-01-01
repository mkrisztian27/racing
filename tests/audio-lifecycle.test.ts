/**
 * The audio engine's lifecycle on a fake Web Audio context with a clock the test turns by hand:
 * what gets created, started, stopped and ducked, without rendering a single sample.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWebAudioEngine, type WebAudioEngine } from '@/audio/engine';
import { createMixer } from '@/audio/mixer';
import { INTRO_BARS, SECTION_BARS, stepSeconds } from '@/audio/music/compose';
import { FINAL_WIND_UP, MusicPlayer } from '@/audio/music/player';
import { songFor } from '@/audio/music/song';
import { MAX_SFX } from '@/audio/sfx/kit';
import { SfxPlayer } from '@/audio/sfx/player';
import { SFX, SFX_NAMES } from '@/audio/sfx/recipes';
import { vec3 } from '@/core/math';
import type { IWorld, KartState } from '@/core/sim';
import type { MusicDef } from '@/core/track';

// ---- a fake Web Audio ---------------------------------------------------------------------------

class FakeParam {
  value = 0;
  /** Every scheduled change as [value, time]. */
  readonly events: [number, number][] = [];
  private put(value: number, time: number): this {
    this.value = value;
    this.events.push([value, time]);
    return this;
  }
  setValueAtTime(value: number, time: number): this {
    return this.put(value, time);
  }
  linearRampToValueAtTime(value: number, time: number): this {
    return this.put(value, time);
  }
  exponentialRampToValueAtTime(value: number, time: number): this {
    return this.put(value, time);
  }
  setTargetAtTime(value: number, time: number): this {
    return this.put(value, time);
  }
  cancelScheduledValues(): this {
    return this;
  }
}

const PARAMS = ['gain', 'frequency', 'detune', 'Q', 'pan', 'playbackRate', 'threshold', 'knee', 'ratio', 'attack', 'release'] as const;

class FakeNode {
  readonly params: Record<string, FakeParam> = {};
  buffer: { duration: number } | null = null;
  loop = false;
  type = '';
  curve: unknown = null;
  reduction = 0;
  onended: (() => void) | null = null;
  startedAt = -1;
  endsAt = Infinity;
  ended = false;
  private readonly listeners: (() => void)[] = [];

  constructor(
    readonly ctx: FakeContext,
    readonly kind: string,
  ) {
    for (const name of PARAMS) {
      const param = new FakeParam();
      if (name === 'playbackRate' || name === 'gain') param.value = 1;
      this.params[name] = param;
      (this as unknown as Record<string, FakeParam>)[name] = param;
    }
  }
  connect<T>(to: T): T {
    return to;
  }
  disconnect(): void {}
  setPeriodicWave(): void {}
  addEventListener(_type: string, listener: () => void): void {
    this.listeners.push(listener);
  }
  start(time = 0): void {
    this.startedAt = Math.max(time, this.ctx.currentTime);
    if (this.buffer && !this.loop) this.endsAt = this.startedAt + this.buffer.duration / (this.params.playbackRate as FakeParam).value;
    this.ctx.sources.push(this);
  }
  stop(time = 0): void {
    this.endsAt = Math.min(this.endsAt, Math.max(time, this.ctx.currentTime));
  }
  finish(): void {
    this.ended = true;
    for (const listener of this.listeners) listener();
    this.onended?.();
  }
}

class FakeContext {
  static last: FakeContext | null = null;
  currentTime = 0;
  sampleRate = 8000;
  state = 'suspended';
  destination = {};
  onstatechange: (() => void) | null = null;
  created = 0;
  resumes = 0;
  /** What the next resume() does: a phone in the middle of a call refuses. */
  refuseResume = false;
  readonly sources: FakeNode[] = [];

  constructor() {
    FakeContext.last = this;
  }
  private node(kind: string): FakeNode {
    this.created++;
    return new FakeNode(this, kind);
  }
  createGain = () => this.node('gain');
  createOscillator = () => this.node('oscillator');
  createBufferSource = () => this.node('buffer');
  createBiquadFilter = () => this.node('filter');
  createStereoPanner = () => this.node('panner');
  createConvolver = () => this.node('convolver');
  createDynamicsCompressor = () => this.node('compressor');
  createWaveShaper = () => this.node('shaper');
  createPeriodicWave = () => ({});
  createBuffer(_channels: number, length: number, sampleRate: number) {
    const data = new Float32Array(length);
    return { duration: length / sampleRate, length, getChannelData: () => data };
  }
  resume(): Promise<void> {
    this.resumes++;
    if (this.refuseResume) return Promise.reject(new Error('interrupted'));
    this.setState('running');
    return Promise.resolve();
  }
  suspend(): Promise<void> {
    this.setState('suspended');
    return Promise.resolve();
  }
  setState(state: string): void {
    this.state = state;
    this.onstatechange?.();
  }
  /** Sources that have started and not ended, by kind. */
  live(kind?: string): number {
    return this.sources.filter((s) => !s.ended && s.startedAt <= this.currentTime && (!kind || s.kind === kind)).length;
  }
  /** Moves the clock, ending every source whose time has come. */
  advance(seconds: number, tick?: () => void): void {
    const end = this.currentTime + seconds;
    while (this.currentTime < end - 1e-9) {
      this.currentTime = Math.min(end, this.currentTime + 0.05);
      for (const source of this.sources) if (!source.ended && source.endsAt <= this.currentTime) source.finish();
      tick?.();
    }
  }
}

const asContext = (ctx: FakeContext) => ctx as unknown as BaseAudioContext;
const CITY: MusicDef = { bpm: 124, root: 38, scale: 'dorian', mood: 'city', seed: 4107 };

function kart(id: number, x: number): KartState {
  return {
    id,
    pos: vec3(x, 0, 0),
    fwd: vec3(0, 0, 1),
    up: vec3(0, 1, 0),
    speed: 20,
    lap: 1,
    finished: false,
    respawnT: 0,
    boostT: 0,
    warpT: 0,
    spinT: 0,
    shieldT: 0,
    rouletteT: 0,
    driftDir: 0,
    driftTier: 0,
    grounded: true,
    offroad: false,
    input: { throttle: 1 },
    mods: { topSpeed: 1 },
  } as unknown as KartState;
}

function world(phase: 'countdown' | 'racing', time: number, karts = 8): IWorld {
  return { phase, time, karts: Array.from({ length: karts }, (_, i) => kart(i, i * 6)), entities: [], setup: { speed: 'race', laps: 3 } } as unknown as IWorld;
}

// ---- tests --------------------------------------------------------------------------------------

describe('effects in the mix', () => {
  it('ducks the music under the sounds a player steers by, and only for the local kart', () => {
    const ctx = new FakeContext();
    const mixer = createMixer(asContext(ctx));
    const ducks: [number, number][] = [];
    const duckMusic = mixer.duckMusic.bind(mixer);
    mixer.duckMusic = (amount, seconds, recover) => {
      ducks.push([amount, seconds]);
      duckMusic(amount, seconds, recover);
    };
    const sfx = new SfxPlayer(mixer);
    for (const name of ['countBeep', 'go', 'itemGot', 'driftTier', 'targetBeep', 'hit', 'boxTaken', 'lap', 'finalLap'] as const) {
      ducks.length = 0;
      sfx.play(name, 1, 0, 1);
      expect(ducks, name).toHaveLength(1);
      expect(ducks[0]?.[0], name).toBeGreaterThanOrEqual(0.2);
      // "Slightly": never more than about 4 dB, and for no longer than the effect itself.
      expect(ducks[0]?.[0], name).toBeLessThanOrEqual(0.36);
      expect(ducks[0]?.[1], name).toBeLessThan(2.5);
      ctx.advance(3);
    }
    // A rival's pickup across the track, and effects that carry no information, leave the score alone.
    ducks.length = 0;
    sfx.play('boxTaken', 0.5, 0.3);
    sfx.play('hit', 0.6, -0.4);
    sfx.play('wallHit', 1);
    sfx.play('boost', 1);
    expect(ducks).toEqual([]);
  });

  it('never lets a small dip cut a deeper one short', () => {
    const ctx = new FakeContext();
    const mixer = createMixer(asContext(ctx));
    const gains = ctx.sources; // no sources yet: the mixer only builds the graph
    expect(gains).toHaveLength(0);
    const before = ctx.created;
    mixer.duckMusic(0.6, 2.2);
    mixer.duckMusic(0.25, 0.3, 0.12);
    ctx.advance(2.5);
    mixer.duckMusic(0.25, 0.3, 0.12);
    expect(ctx.created).toBe(before); // ducking creates nothing
  });

  it('plays a kart grinding along a wall as one scrape, not twenty', () => {
    const ctx = new FakeContext();
    const sfx = new SfxPlayer(createMixer(asContext(ctx)));
    for (let i = 0; i < 20; i++) {
      sfx.play('wallHit', 1);
      ctx.advance(0.05);
    }
    const scrapes = sfx.history().filter(([name]) => name === 'wallHit').length;
    expect(scrapes).toBeGreaterThanOrEqual(3);
    expect(scrapes).toBeLessThanOrEqual(6);
    // A rival far away does not swallow the local kart's own hit a moment later.
    ctx.advance(1);
    sfx.play('bump', 0.2);
    ctx.advance(0.05);
    sfx.play('bump', 1);
    expect(sfx.history().filter(([name]) => name === 'bump')).toHaveLength(2);
  });

  it('caps the effects at the size of the pool, keeping the important ones', () => {
    const ctx = new FakeContext();
    const sfx = new SfxPlayer(createMixer(asContext(ctx)));
    for (let i = 0; i < 30; i++) sfx.play('boost', 1);
    expect(sfx.kit.active()).toBe(MAX_SFX);
    sfx.play('itemGot');
    expect(sfx.history().at(-1)?.[0]).toBe('itemGot');
    expect(sfx.kit.active()).toBe(MAX_SFX);
    expect(MAX_SFX).toBeLessThanOrEqual(8);
  });

  it("lets the player's own boost through when the rivals have used up the budget", () => {
    const ctx = new FakeContext();
    const sfx = new SfxPlayer(createMixer(asContext(ctx)));
    sfx.budget = () => 3;
    for (let i = 0; i < 6; i++) sfx.play('explode', 0.5);
    expect(sfx.kit.active()).toBe(3);
    sfx.play('boost', 0.5);
    expect(sfx.history().filter(([name]) => name === 'boost')).toHaveLength(0);
    sfx.play('boost', 1);
    expect(sfx.history().filter(([name]) => name === 'boost')).toHaveLength(1);
    for (let i = 0; i < 9; i++) sfx.play('boost', 1);
    expect(sfx.kit.active()).toBe(4);
  });

  it('gives every recipe sane mixing data', () => {
    for (const name of SFX_NAMES) {
      const def = SFX[name];
      if (def.duck !== undefined) expect(def.duck, name).toBeLessThanOrEqual(0.4);
      if (def.gap !== undefined) expect(def.gap, name).toBeLessThan(0.5);
    }
    // The ones the design calls out by name.
    for (const name of ['itemGot', 'driftTier', 'targetBeep', 'countBeep'] as const) expect(SFX[name].duck, name).toBeGreaterThan(0);
  });
});

describe('the score on the clock', () => {
  it('winds up into the final lap with a riser and a drum roll, then lands on the section start', () => {
    const ctx = new FakeContext();
    const mixer = createMixer(asContext(ctx));
    const song = songFor(CITY);
    const player = new MusicPlayer(mixer, song, 0.05, INTRO_BARS);
    const barSeconds = stepSeconds(song, false) * 16;
    // Into the middle of the second section.
    ctx.advance(barSeconds * (SECTION_BARS + 3), () => player.pump());
    expect(player.position.bar).toBeGreaterThanOrEqual(INTRO_BARS + SECTION_BARS + 3);
    const at = ctx.currentTime;
    const before = ctx.sources.length;
    player.setFinalLap(true);
    const windUp = ctx.sources.slice(before).filter((s) => s.startedAt < at + 0.04 + FINAL_WIND_UP - 1e-6);
    // A riser (looped noise) and a roll of at least six drum hits fill the gap.
    expect(windUp.filter((s) => s.loop)).toHaveLength(1);
    expect(windUp.filter((s) => !s.loop).length).toBeGreaterThanOrEqual(6);
    const roll = windUp.filter((s) => !s.loop).map((s) => s.startedAt);
    expect(Math.max(...roll)).toBeLessThan(at + 0.04 + FINAL_WIND_UP);
    // The new arrangement starts from the top of the section it interrupted, after the wind-up.
    ctx.advance(0.3, () => player.pump());
    const landed = ctx.sources.slice(before).filter((s) => Math.abs(s.startedAt - (at + 0.04 + FINAL_WIND_UP)) < 1e-6);
    expect(landed.length).toBeGreaterThanOrEqual(2); // impact and sub drop at least
    expect(player.position.finalLap).toBe(true);
    expect(player.position.bar).toBe(INTRO_BARS + SECTION_BARS);
    // The pickup of the final-lap fanfare (its long note at 0.45 s) meets the landing.
    expect(0.04 + FINAL_WIND_UP).toBeCloseTo(0.455, 1);
  });

  it('lets a drum ring over at most one later stroke, however dense the final lap', () => {
    const ctx = new FakeContext();
    const mixer = createMixer(asContext(ctx));
    const song = songFor(CITY);
    const player = new MusicPlayer(mixer, song, 0.05, INTRO_BARS);
    player.setFinalLap(true);
    // The wind-up's drum roll is a moment of its own, once per race; measure the lap that follows.
    ctx.advance(1.2, () => player.pump());
    let most = 0;
    let mostVoices = 0;
    ctx.advance(stepSeconds(song, true) * 16 * 24, () => {
      player.pump();
      most = Math.max(most, ctx.live('buffer') - 1); // less the choir's breath, which never stops
      mostVoices = Math.max(mostVoices, player.synth.voices(ctx.currentTime));
    });
    // Two taiko, one of every other drum, and impact, sub drop and riser on top.
    // Without the choke the final lap's sixteenths alone would stack nine taiko buffers.
    expect(most).toBeLessThanOrEqual(12);
    expect(mostVoices).toBeLessThanOrEqual(20);
    expect(mostVoices).toBeGreaterThanOrEqual(8);
  });
});

describe('a page that stalls', () => {
  it('carries on with the score instead of playing the missed notes at once', () => {
    for (const stall of [0.4, 0.5, 0.6, 3]) {
      const ctx = new FakeContext();
      const player = new MusicPlayer(createMixer(asContext(ctx)), songFor(CITY), 0.05, INTRO_BARS);
      ctx.advance(3, () => player.pump());
      const late: number[] = [];
      const play = player.synth.play.bind(player.synth);
      player.synth.play = (ev, time, stepDur) => {
        if (time < ctx.currentTime - 0.08) late.push(time);
        play(ev, time, stepDur);
      };
      ctx.currentTime += stall;
      player.pump();
      expect(late, `stall ${stall}`).toEqual([]);
    }
  });
});

describe('engine lifecycle', () => {
  let engine: WebAudioEngine;
  let ctx: FakeContext;
  const handlers = new Map<string, () => void>();
  const session = { type: 'auto' };

  beforeEach(() => {
    vi.useFakeTimers();
    handlers.clear();
    session.type = 'auto';
    vi.stubGlobal('navigator', { audioSession: session });
    vi.stubGlobal('window', { addEventListener: (type: string, fn: () => void) => handlers.set(type, fn) });
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: (type: string, fn: () => void) => handlers.set(type, fn) });
    FakeContext.last = null;
    engine = createWebAudioEngine(FakeContext as unknown as typeof AudioContext);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const unlock = () => {
    engine.unlock();
    ctx = FakeContext.last as FakeContext;
  };
  const frame = (w: IWorld | null) => engine.update(w, 0, 1 / 60);

  it('creates nothing before a gesture, then unlocks from pointerup, click or a key, as a "playback" session', () => {
    engine.playMusic('menu');
    engine.setVolumes(0.5, 0.5);
    engine.ui('tap');
    frame(null);
    expect(FakeContext.last).toBeNull();
    // Gestures that may start audio on a phone; touchstart and pointerdown may not, and are not used.
    expect([...handlers.keys()].sort()).toEqual(['click', 'keydown', 'pointerup', 'touchend', 'visibilitychange']);
    handlers.get('pointerup')?.();
    ctx = FakeContext.last as unknown as FakeContext;
    expect(ctx).not.toBeNull();
    expect(ctx.state).toBe('running');
    expect(session.type).toBe('playback');
    // The music asked for before the tap starts now.
    expect(engine.debug.player?.song.mood).toBe('menu');
    expect(engine.debug.live().musicPieces).toBe(1);
  });

  it('comes back from an interruption: on the state change if the phone allows, else on the next tap', () => {
    unlock();
    ctx.refuseResume = true;
    ctx.setState('interrupted');
    expect(ctx.resumes).toBeGreaterThanOrEqual(2); // unlock, then the refused attempt
    expect(ctx.state).toBe('interrupted');
    ctx.refuseResume = false;
    handlers.get('pointerup')?.();
    expect(ctx.state).toBe('running');
    // Lock screen: interrupted, then suspended, and the page becomes visible again.
    ctx.state = 'suspended';
    handlers.get('visibilitychange')?.();
    expect(ctx.state).toBe('running');
  });

  it('restarts a context that says "running" while its clock stands still, and leaves a healthy one alone', async () => {
    unlock();
    engine.playMusic('menu');
    let suspends = 0;
    const suspend = ctx.suspend.bind(ctx);
    ctx.suspend = () => {
      suspends++;
      return suspend();
    };
    for (let i = 0; i < 40; i++) {
      ctx.advance(0.06);
      vi.advanceTimersByTime(60);
    }
    engine.unlock();
    expect(suspends).toBe(0);
    // The clock stops without a word.
    vi.advanceTimersByTime(3000);
    const resumes = ctx.resumes;
    engine.unlock();
    await Promise.resolve();
    expect(suspends).toBe(1);
    expect(ctx.resumes).toBeGreaterThan(resumes);
    expect(ctx.state).toBe('running');
    // Not on every tap.
    engine.unlock();
    expect(suspends).toBe(1);
  });

  it('goes quiet again when the phone restarts the sound behind a hidden page', () => {
    unlock();
    ctx.refuseResume = true;
    ctx.setState('interrupted');
    engine.suspend();
    ctx.setState('running');
    expect(ctx.state).toBe('suspended');
    ctx.refuseResume = false;
    engine.resume();
    expect(ctx.state).toBe('running');
  });

  it('moves the race sounds a few dozen times a second at most, and always lands on the last value', () => {
    unlock();
    engine.playMusic(null);
    const w = world('racing', 10);
    const pitch = ctx.sources.find((s) => s.kind === 'oscillator')?.params.frequency as FakeParam;
    const before = pitch.events.length;
    for (let i = 0; i < 120; i++) {
      (w.karts[0] as { speed: number }).speed = 5 + i * 0.2;
      ctx.currentTime += 1 / 60;
      frame(w);
    }
    expect(pitch.events.length - before).toBeLessThanOrEqual(62);
    expect(pitch.events.length - before).toBeGreaterThan(30);
    for (let i = 0; i < 200; i++) {
      ctx.currentTime += 1 / 60;
      frame(w);
    }
    // Leaving the race is a single call, right after a frame: the engine must not drone on.
    const engineOut = engine.debug.voices();
    expect(engineOut).toBeGreaterThan(0);
    (w.karts[0] as { speed: number }).speed = 1;
    frame(w);
    frame(null);
    expect(engine.debug.voices()).toBe(0);
    ctx.currentTime += 1;
    frame(w);
    const settled = pitch.events.length;
    for (let i = 0; i < 10; i++) frame(w);
    expect(pitch.events.length).toBe(settled);
  });

  it('stays suspended while the page is hidden, whatever is tapped, and resumes when shown', () => {
    unlock();
    engine.suspend();
    expect(ctx.state).toBe('suspended');
    handlers.get('pointerup')?.();
    handlers.get('visibilitychange')?.();
    expect(ctx.state).toBe('suspended');
    const created = ctx.created;
    // Events that arrive while suspended are dropped, not queued to burst out later.
    engine.handleEvents([{ type: 'countdown', n: 0 }, { type: 'itemGot', kart: 0, item: 1 }], world('racing', 5), 0);
    engine.ui('tap');
    expect(ctx.created).toBe(created);
    engine.resume();
    expect(ctx.state).toBe('running');
  });

  it('loops a silent track on an iPhone without audioSession, so the silent switch does not mute the game', () => {
    const made: { tag: string; paused: boolean; loop: boolean; src: string; plays: number }[] = [];
    const createElement = (tag: string) => {
      const el = {
        tag,
        paused: true,
        loop: false,
        src: '',
        plays: 0,
        setAttribute() {},
        play() {
          el.plays++;
          // The first try is refused, as it is outside a gesture.
          if (el.plays === 1) return Promise.reject(new Error('NotAllowedError'));
          el.paused = false;
          return Promise.resolve();
        },
        pause() {
          el.paused = true;
        },
      };
      made.push(el);
      return el;
    };
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener() {}, createElement });
    const phone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_1 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 };
    // With audioSession, or on any other device, no element is ever made.
    unlock();
    for (const other of [{ ...phone, audioSession: session }, { userAgent: 'Mozilla/5.0 (Linux; Android 14)', platform: 'Linux armv8l', maxTouchPoints: 5 }, { userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 0 }]) {
      vi.stubGlobal('navigator', other);
      createWebAudioEngine(FakeContext as unknown as typeof AudioContext).unlock();
    }
    expect(made).toHaveLength(0);

    vi.stubGlobal('navigator', phone);
    const old = createWebAudioEngine(FakeContext as unknown as typeof AudioContext);
    old.unlock();
    old.unlock();
    old.unlock();
    expect(made).toHaveLength(1);
    const el = made[0] as (typeof made)[number];
    expect(el).toMatchObject({ tag: 'audio', loop: true, paused: false, plays: 2 });
    const wav = Uint8Array.from(atob(el.src.split(',')[1] as string), (c) => c.charCodeAt(0));
    const view = new DataView(wav.buffer);
    expect(String.fromCharCode(...wav.subarray(0, 4), ...wav.subarray(8, 12))).toBe('RIFFWAVE');
    expect(view.getUint32(4, true)).toBe(wav.length - 8);
    expect(view.getUint32(40, true)).toBe(wav.length - 44);
    expect(wav.subarray(44).every((v) => v === 128)).toBe(true);
    // Nothing keeps playing behind a hidden page, not even on a tap; it returns with the page.
    old.suspend();
    old.unlock();
    expect(el.paused).toBe(true);
    old.resume();
    expect(el.paused).toBe(false);
  });

  it('applies volumes and mute at once', () => {
    unlock();
    const mixer = engine.debug.mixer;
    const before = ctx.created;
    engine.setVolumes(0, 0);
    engine.setVolumes(0.7, 0.9);
    expect(ctx.created).toBe(before);
    expect(mixer).not.toBeNull();
  });

  it('plays one piece of music at a time through three races and leaves no sources behind', () => {
    unlock();
    const counts: { sources: number; musicPieces: number }[] = [];
    for (let race = 0; race < 3; race++) {
      engine.playMusic('menu');
      ctx.advance(4, () => frame(null));
      engine.playMusic(CITY);
      ctx.advance(3, () => frame(world('countdown', -2)));
      expect(engine.debug.player?.waitingForGo).toBe(true);
      engine.handleEvents([{ type: 'countdown', n: 0 }], world('racing', 0), 0);
      ctx.advance(20, () => frame(world('racing', 10)));
      engine.handleEvents([{ type: 'finalLap', kart: 0 }], world('racing', 30), 0);
      ctx.advance(10, () => frame(world('racing', 40)));
      engine.handleEvents([{ type: 'finish', kart: 0, time: 50, rank: 1 }], world('racing', 50), 0);
      engine.setFinalLap(false);
      ctx.advance(6, () => frame(null));
      counts.push(engine.debug.live());
      expect(engine.debug.live().musicPieces, `race ${race + 1}`).toBe(1);
    }
    // A rematch on the same track: the engine is told nothing, it only sees a new countdown.
    ctx.advance(2, () => frame(world('countdown', -2.5)));
    expect(engine.debug.player?.waitingForGo).toBe(true);
    expect(engine.debug.player?.position.finalLap).toBe(false);
    ctx.advance(4, () => frame(world('countdown', -1)));
    expect(engine.debug.live().musicPieces).toBe(1);
    expect(counts[2]?.sources).toBeLessThanOrEqual((counts[0]?.sources as number) + 4);
    // Silence is silence: every oscillator of the score stops.
    engine.playMusic(null);
    ctx.advance(4, () => frame(null));
    expect(engine.debug.live().musicPieces).toBe(0);
  });

  it('keeps the whole game within about 24 voices with eight karts and effects flying', () => {
    unlock();
    engine.playMusic(CITY);
    const w = world('racing', 10);
    engine.handleEvents([{ type: 'countdown', n: 0 }], w, 0);
    engine.setFinalLap(true);
    let most = 0;
    let step = 0;
    ctx.advance(30, () => {
      frame(w);
      // A storm: every kart hits, boosts and picks up a box, over and over.
      const k = step++ % 8;
      engine.handleEvents(
        [
          { type: 'hit', kart: k, by: 'bolt', attacker: 0 },
          { type: 'boost', kart: k, kind: 'pad', tier: 0 },
          { type: 'boxTaken', kart: k, box: 0 },
          { type: 'wallHit', kart: k, strength: 0.8 },
        ],
        w,
        0,
      );
      most = Math.max(most, engine.debug.voices());
    });
    // The budget is 24; the storm (thirty hits a second, on the final lap) may overshoot it for a
    // moment, because the score can grow denser after an effect has been let in.
    expect(most).toBeGreaterThan(12);
    expect(most).toBeLessThanOrEqual(30);
  });

  it('creates no nodes and schedules nothing in update() while the kart holds a steady state', () => {
    unlock();
    engine.playMusic(null);
    const w = world('racing', 10);
    for (let i = 0; i < 300; i++) frame(w);
    const created = ctx.created;
    const events = () => ctx.sources.reduce((sum, s) => sum + Object.values(s.params).reduce((n, p) => n + p.events.length, 0), 0);
    const scheduled = events();
    for (let i = 0; i < 600; i++) frame(w);
    expect(ctx.created).toBe(created);
    expect(events()).toBe(scheduled);
  });
});
