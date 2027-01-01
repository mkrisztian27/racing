/**
 * Audio preview: hear every theme and effect, and measure the score without ears. The same
 * functions are exposed on window.__audio for the browser tests (e2e/audio-measure.cjs).
 */
import { createWebAudioEngine } from '@/audio/engine';
import { renderMusicOffline, type OfflineOptions } from '@/audio/offline';
import { ITEM_SOUNDS } from '@/audio/sfx/events';
import { SFX_NAMES, type SfxName } from '@/audio/sfx/recipes';
import { vec3 } from '@/core/math';
import type { SimEvent } from '@/core/sim';
import type { MusicDef } from '@/core/track';
import { Item, type ItemId } from '@/core/types';
import type { UiSound } from '@/core/view';
import { FINAL_TEMPO, INTRO_BARS, SECTION_BARS, STEPS_PER_BAR } from '@/audio/music/compose';
import { getTrackDef } from '@/tracks';
import { analyze, bandShares, loudnessOverTime, monoOf, powerSpectrum, profileDistance, sectionProfiles, type AudioStats } from './analyze';
import { makeFakeWorld, seekerChasing } from './fake-world';

type ThemeName = 'city' | 'space' | 'jungle' | 'menu';

/** The scores of the three tracks as the game plays them, and the menu theme. */
const THEMES: Record<ThemeName, MusicDef | 'menu'> = {
  city: getTrackDef('megacity').music,
  space: getTrackDef('orbital').music,
  jungle: getTrackDef('alien').music,
  menu: 'menu',
};

const engine = createWebAudioEngine(AudioContext);
const fake = makeFakeWorld();
const LOCAL = 0;
let sfxTap: AnalyserNode | null = null;
let outTap: AnalyserNode | null = null;
const scratch = new Float32Array(2048);

function unlock(): void {
  engine.unlock();
  const mixer = engine.debug.mixer;
  if (!mixer || sfxTap) return;
  sfxTap = mixer.ctx.createAnalyser();
  sfxTap.fftSize = 2048;
  mixer.sfxIn.connect(sfxTap);
  outTap = mixer.ctx.createAnalyser();
  outTap.fftSize = 2048;
  mixer.output.connect(outTap);
}

function peakOf(tap: AnalyserNode | null): number {
  if (!tap) return 0;
  tap.getFloatTimeDomainData(scratch);
  let peak = 0;
  for (let i = 0; i < scratch.length; i++) peak = Math.max(peak, Math.abs(scratch[i] as number));
  return peak;
}

// ---- effects: each one goes through the engine's public interface --------------------------------

const send = (...events: SimEvent[]) => engine.handleEvents(events, fake.world, LOCAL);
const ITEM_NAMES: Record<number, string> = {
  [Item.Turbo]: 'Turbo Cell', [Item.TripleTurbo]: 'Triple Turbo', [Item.Bolt]: 'Zap Bolt', [Item.Seeker]: 'Seeker', [Item.Mine]: 'Grav Mine',
  [Item.Shield]: 'Bubble Shield', [Item.Pulse]: 'Shock Pulse', [Item.Comet]: 'Comet Strike', [Item.Warp]: 'Warp Drive',
};
const here = vec3(-6, 0, -8);

/** Drives the continuous sounds for a moment with the local kart in a given state. */
function drive(seconds: number, setup: () => void, reset: () => void): void {
  setup();
  const started = performance.now();
  const frame = () => {
    engine.update(fake.world, LOCAL, 1 / 60);
    if (performance.now() - started < seconds * 1000) {
      setTimeout(frame, 16);
    } else {
      reset();
      engine.update(null, LOCAL, 1 / 60);
    }
  };
  frame();
}

const EFFECTS: Record<string, () => void> = {
  'countdown 3': () => send({ type: 'countdown', n: 3 }),
  'countdown GO': () => send({ type: 'countdown', n: 0 }),
  'engine (accelerating)': () => {
    const t0 = performance.now();
    drive(1.5, () => { fake.me.input.throttle = 1; }, () => { fake.me.speed = 0; fake.me.input.throttle = 0; });
    const ramp = setInterval(() => {
      fake.me.speed = Math.min(29, ((performance.now() - t0) / 1500) * 29);
      if (performance.now() - t0 > 1500) clearInterval(ramp);
    }, 16);
  },
  'engine + boost layer': () => drive(1, () => { fake.me.speed = 32; fake.me.boostT = 1; }, () => { fake.me.speed = 0; fake.me.boostT = 0; }),
  'drift screech': () => drive(1, () => { fake.me.speed = 24; fake.me.driftDir = 1; fake.me.driftTier = 2; }, () => { fake.me.speed = 0; fake.me.driftDir = 0; fake.me.driftTier = 0; }),
  'off-road rumble': () => drive(1, () => { fake.me.speed = 14; fake.me.offroad = true; }, () => { fake.me.speed = 0; fake.me.offroad = false; }),
  'rival engine (right)': () => drive(1, () => { fake.rival.speed = 25; }, () => { fake.rival.speed = 0; }),
  'roulette ticks': () => drive(1, () => { fake.me.rouletteT = 1.5; }, () => { fake.me.rouletteT = 0; }),
  'seeker warning': () => drive(1.5, () => { fake.entities.push(seekerChasing(LOCAL, vec3(0, 0, 25))); }, () => { fake.entities.length = 0; }),
  'shield up (upgrade)': () => drive(0.3, () => { fake.me.shieldT = 5; }, () => { fake.me.shieldT = 0; }),
  'drift start': () => send({ type: 'driftStart', kart: LOCAL, dir: 1 }),
  'drift tier 1': () => send({ type: 'driftTier', kart: LOCAL, tier: 1 }),
  'drift tier 2': () => send({ type: 'driftTier', kart: LOCAL, tier: 2 }),
  'drift tier 3': () => send({ type: 'driftTier', kart: LOCAL, tier: 3 }),
  'boost: pad': () => send({ type: 'boost', kart: LOCAL, kind: 'pad', tier: 0 }),
  'boost: drift': () => send({ type: 'boost', kart: LOCAL, kind: 'drift', tier: 3 }),
  'boost: start': () => send({ type: 'boost', kart: LOCAL, kind: 'start', tier: 0 }),
  'boost: rival': () => send({ type: 'boost', kart: 1, kind: 'pad', tier: 0 }),
  jump: () => send({ type: 'jump', kart: LOCAL }),
  land: () => send({ type: 'land', kart: LOCAL, airTime: 0.9 }),
  'wall scrape': () => send({ type: 'wallHit', kart: LOCAL, strength: 0.8 }),
  bump: () => send({ type: 'bump', kart: LOCAL, other: 1, strength: 0.7 }),
  stall: () => send({ type: 'stall', kart: LOCAL }),
  'item box': () => send({ type: 'boxTaken', kart: LOCAL, box: 0 }),
  'roulette result': () => send({ type: 'itemGot', kart: LOCAL, item: Item.Bolt }),
  hit: () => send({ type: 'hit', kart: LOCAL, by: 'bolt', attacker: 1 }),
  'hit (hazard)': () => send({ type: 'hit', kart: LOCAL, by: 'hazard', attacker: -1 }),
  'hit (rival)': () => send({ type: 'hit', kart: 1, by: 'mine', attacker: 0 }),
  'shield pop': () => send({ type: 'shieldPop', kart: LOCAL }),
  'targeted: seeker': () => send({ type: 'targeted', kart: LOCAL, by: 'seeker' }),
  'targeted: comet': () => send({ type: 'targeted', kart: LOCAL, by: 'comet' }),
  'pulse burst': () => send({ type: 'pulse', kart: 1, pos: here }),
  'comet impact': () => send({ type: 'cometImpact', pos: here }),
  'entity destroyed': () => send({ type: 'entityGone', id: 1, kind: 'bolt', why: 'hit', pos: here }),
  'entity blocked': () => send({ type: 'entityGone', id: 1, kind: 'seeker', why: 'blocked', pos: here }),
  geyser: () => send({ type: 'geyser', feature: 0, kart: LOCAL }),
  fall: () => send({ type: 'fall', kart: LOCAL }),
  respawn: () => send({ type: 'respawn', kart: LOCAL }),
  lap: () => send({ type: 'lap', kart: LOCAL, lap: 2, lapTime: 40, best: true }),
  'final lap': () => send({ type: 'finalLap', kart: LOCAL }),
  'finish 1st': () => send({ type: 'finish', kart: LOCAL, time: 120, rank: 1 }),
  'finish 3rd': () => send({ type: 'finish', kart: LOCAL, time: 120, rank: 3 }),
  'finish 5th': () => send({ type: 'finish', kart: LOCAL, time: 120, rank: 5 }),
  'finish 8th': () => send({ type: 'finish', kart: LOCAL, time: 120, rank: 8 }),
  'rival finishes': () => send({ type: 'finish', kart: 1, time: 120, rank: 2 }),
  'rank up': () => send({ type: 'rankChange', kart: LOCAL, from: 3, to: 2 }),
  'rank down': () => send({ type: 'rankChange', kart: LOCAL, from: 2, to: 3 }),
};
for (const id of Object.keys(ITEM_NAMES)) {
  const item = Number(id) as ItemId;
  EFFECTS[`item: ${ITEM_NAMES[item]}`] = () => send({ type: 'itemUsed', kart: LOCAL, item });
}
for (const sound of ['tap', 'back', 'join', 'leave', 'start', 'error', 'pick', 'tick', 'toggle'] as UiSound[]) {
  EFFECTS[`ui: ${sound}`] = () => engine.ui(sound);
}

/** Plays one effect and reports the loudest level seen on the effects bus within `ms`. */
async function measureEffect(name: string, ms = 700): Promise<number> {
  unlock();
  const run = EFFECTS[name];
  if (!run) throw new Error(`no effect called ${name}`);
  const wait = (t: number) => new Promise((resolve) => setTimeout(resolve, t));
  // Let the previous effect die away first, so this measurement is of this effect.
  for (let i = 0; i < 150 && peakOf(sfxTap) > 0.003; i++) await wait(20);
  run();
  let peak = 0;
  const started = performance.now();
  while (performance.now() - started < ms) {
    peak = Math.max(peak, peakOf(sfxTap));
    if (peak > 0.02) break;
    await wait(8);
  }
  return peak;
}

/**
 * Walks the engine through a race the way the game would (countdown, GO, laps, final lap, then a
 * rematch on the same track) and reports where the music was at each point.
 */
async function raceFlow(): Promise<Record<string, unknown>> {
  unlock();
  const wait = (t: number) => new Promise((resolve) => setTimeout(resolve, t));
  const frames = async (count: number) => {
    for (let i = 0; i < count; i++) {
      engine.update(fake.world, LOCAL, 1 / 60);
      await wait(16);
    }
  };
  const position = () => ({ ...engine.debug.player?.position, waiting: engine.debug.player?.waitingForGo });
  const seen: Record<string, unknown> = {};

  engine.playMusic(THEMES.city);
  fake.setPhase('countdown', -3);
  fake.me.lap = 1;
  await frames(20);
  seen.countdown = position();
  fake.setPhase('racing', 0);
  send({ type: 'countdown', n: 0 });
  await frames(5);
  seen.go = position();
  fake.setPhase('racing', 60);
  fake.me.lap = 3;
  await frames(5);
  seen.lap3 = position();
  send({ type: 'lap', kart: LOCAL, lap: 3, lapTime: 30, best: false }, { type: 'finalLap', kart: LOCAL });
  await frames(5);
  seen.finalLap = position();
  // The same track again: the engine is told nothing new, it only sees a countdown.
  engine.playMusic(THEMES.city);
  fake.setPhase('countdown', -3);
  fake.me.lap = 1;
  await frames(5);
  seen.rematch = position();
  fake.setPhase('racing', 20);
  engine.update(null, LOCAL, 1 / 60);
  return seen;
}

// ---- offline measurements -----------------------------------------------------------------------

const scope = document.querySelector<HTMLCanvasElement>('#scope');
const statsBox = document.querySelector<HTMLElement>('#stats');

function draw(left: Float32Array, right: Float32Array, sampleRate: number): void {
  const g = scope?.getContext('2d');
  if (!scope || !g) return;
  const { width, height } = scope;
  g.fillStyle = '#0b1030';
  g.fillRect(0, 0, width, height);
  // Top half: the waveform's outline. Drum hits show as spikes.
  const half = height / 2;
  const per = Math.floor(left.length / width);
  g.fillStyle = '#7df9ff';
  for (let x = 0; x < width; x++) {
    let peak = 0;
    for (let i = x * per; i < (x + 1) * per; i += 8) peak = Math.max(peak, Math.abs(left[i] as number), Math.abs(right[i] as number));
    g.fillRect(x, half / 2 - (peak * half) / 2, 1, Math.max(1, peak * half));
  }
  g.strokeStyle = '#ff4d6d';
  g.strokeRect(0, 0, width, half); // the box is full scale: nothing may touch it
  // Bottom half: average spectrum, 30 Hz to 16 kHz on a log axis, 70 dB tall.
  const mono = new Float32Array(left.length);
  for (let i = 0; i < mono.length; i++) mono[i] = ((left[i] as number) + (right[i] as number)) / 2;
  const power = powerSpectrum(mono);
  let max = 0;
  for (let i = 1; i < power.length; i++) max = Math.max(max, power[i] as number);
  g.fillStyle = '#ff7ad9';
  for (let x = 0; x < width; x++) {
    const hz = 30 * Math.pow(16000 / 30, x / width);
    const bin = Math.min(power.length - 1, Math.max(1, Math.round((hz / sampleRate) * power.length * 2)));
    const db = 10 * Math.log10(((power[bin] as number) + 1e-12) / (max + 1e-12));
    const h = Math.max(0, (db + 70) / 70) * (half - 4);
    g.fillRect(x, height - h, 1, h);
  }
}

/** What analyze() finds, plus the shape of the score: bands, loudness second by second, section against section. */
interface ThemeStats extends AudioStats {
  /** Share of the energy: sub (below 60 Hz), low drums (to 150), brass (to 600), strings (to 3 kHz), air. */
  bands: number[];
  /** RMS of every second. */
  loudness: number[];
  /** For each eight-bar section after the first: how far it is from the one before (dB; 0 = a repeat). */
  sectionChange: number[];
  /** The same against the section two back, which is where a plain A-B loop would repeat. */
  sectionChangeTwoBack: number[];
}

async function renderTheme(name: ThemeName, seconds = 20, options: OfflineOptions = {}): Promise<ThemeStats> {
  const buffer = await renderMusicOffline(THEMES[name], seconds, options);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  const mono = monoOf(left, right);
  const theme = THEMES[name];
  const bpm = (theme === 'menu' ? 84 : theme.bpm) * (options.finalLap ? FINAL_TEMPO : 1);
  const barSeconds = (60 / bpm / 4) * STEPS_PER_BAR;
  const profiles = sectionProfiles(mono, buffer.sampleRate, 0.05 + (options.skipIntro ? 0 : INTRO_BARS * barSeconds), SECTION_BARS * barSeconds);
  const stats: ThemeStats = {
    ...analyze(left, right, buffer.sampleRate),
    bands: bandShares(mono, buffer.sampleRate),
    loudness: loudnessOverTime(mono, buffer.sampleRate),
    sectionChange: profiles.slice(1).map((row, i) => profileDistance(row, profiles[i] as number[])),
    sectionChangeTwoBack: profiles.slice(2).map((row, i) => profileDistance(row, profiles[i] as number[])),
  };
  draw(left, right, buffer.sampleRate);
  if (statsBox) {
    const label = options.finalLap ? `${name} (final lap)` : `${name}, lap ${(options.intensity ?? 0) + 1}`;
    const show = (value: number | number[]) => (Array.isArray(value) ? value.map((v) => v.toFixed(2)).join(' ') : value.toFixed(3));
    const lines = Object.entries(stats).map(([key, value]) => `${key}: ${show(value as number | number[])}`);
    statsBox.textContent = `${label}\n${lines.join('   ')}`;
  }
  return stats;
}

// ---- page ---------------------------------------------------------------------------------------

function button(parent: string, label: string, onClick: (el: HTMLButtonElement) => void): void {
  const el = document.createElement('button');
  el.textContent = label;
  el.addEventListener('click', () => {
    unlock();
    onClick(el);
  });
  document.querySelector(parent)?.append(el);
}

let finalLap = false;
for (const name of Object.keys(THEMES) as ThemeName[]) {
  button('#music', name, () => engine.playMusic(THEMES[name]));
  button('#render', name, () => void renderTheme(name, 20, { intensity: 2, skipIntro: true }));
  if (name !== 'menu') button('#render', `${name} final lap`, () => void renderTheme(name, 20, { finalLap: true, skipIntro: true }));
}
button('#music', 'GO (leave the intro)', () => engine.debug.player?.go());
for (const lap of [1, 2, 3]) button('#music', `lap ${lap}`, () => engine.debug.player?.setIntensity(lap - 1));
button('#music', 'final lap', (el) => {
  finalLap = !finalLap;
  engine.setFinalLap(finalLap);
  el.classList.toggle('on', finalLap);
});
button('#music', 'stop', () => engine.playMusic(null));
button('#music', 'suspend', () => engine.suspend());
button('#music', 'resume', () => engine.resume());
for (const name of Object.keys(EFFECTS)) button('#effects', name, () => EFFECTS[name]?.());

const volumes = () => {
  const value = (id: string) => Number(document.querySelector<HTMLInputElement>(id)?.value ?? 1);
  engine.setVolumes(value('#vol-music'), value('#vol-sfx'));
};
document.querySelector('#vol-music')?.addEventListener('input', volumes);
document.querySelector('#vol-sfx')?.addEventListener('input', volumes);
volumes();

setInterval(() => {
  const ctx = engine.debug.context;
  const position = engine.debug.player?.position;
  const state = document.querySelector('#state');
  if (state) state.textContent = ctx ? `context ${ctx.state}${position ? `, bar ${position.bar}` : ''}, ${engine.debug.sfx?.kit.active() ?? 0} effects sounding` : 'tap anything to start audio';
}, 200);

const api = {
  themes: Object.keys(THEMES) as ThemeName[],
  themeDefs: THEMES,
  effects: Object.keys(EFFECTS),
  recipes: SFX_NAMES as SfxName[],
  itemSounds: ITEM_SOUNDS,
  engine,
  unlock,
  renderTheme,
  measureEffect,
  raceFlow,
  outputPeak: () => peakOf(outTap),
  state: () => ({ context: engine.debug.context?.state ?? 'none', position: engine.debug.player?.position ?? null, active: engine.debug.sfx?.kit.active() ?? 0 }),
};
(window as unknown as { __audio: typeof api }).__audio = api;
