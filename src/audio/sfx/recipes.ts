/**
 * Every one-shot effect in the game, as a short recipe over the kit. `a` is the one number a
 * recipe may vary with (a strength 0..1, a drift tier, a finishing place); most ignore it.
 */
import { midiToHz } from '../music/theory';
import type { SfxKit, Slot } from './kit';

export interface SfxDef {
  gain: number;
  /** Share sent to the hall reverb. */
  verb?: number;
  /** Important sounds are never dropped when all slots are busy. */
  priority?: boolean;
  /** How far the music steps back (0..1) while this plays for the local kart: the sounds a player steers by. */
  duck?: number;
  /** Seconds before the same effect may sound again: a kart grinding along a wall is one scrape, not twenty. */
  gap?: number;
  make(k: SfxKit, s: Slot, a: number): void;
}

const hz = midiToHz;

function whoosh(k: SfxKit, s: Slot, strength: number, dur: number): void {
  k.noise(s, 'bandpass', 350, 3800, 1.1, 0, dur, 0.5 * strength, dur * 0.18);
  k.tone(s, 'sawtooth', 120, 480, 0, dur * 0.8, 0.18 * strength, dur * 0.15);
}

const def = (gain: number, make: SfxDef['make'], verb = 0.15, priority = false, extra: Pick<SfxDef, 'duck' | 'gap'> = {}): SfxDef => ({
  gain,
  verb,
  priority,
  make,
  ...extra,
});

export const SFX = {
  // ---- race flow ----
  countBeep: def(0.5, (k, s) => {
    k.tone(s, 'sine', 660, 660, 0, 0.22, 0.6);
    k.tone(s, 'square', 660, 660, 0, 0.12, 0.08);
  }, 0.2, true, { duck: 0.3 }),
  go: def(0.6, (k, s) => {
    for (const f of [990, 1320, 1980]) k.tone(s, 'sine', f, f, 0, 0.7, 0.35);
    k.tone(s, 'square', 1320, 1320, 0, 0.25, 0.08);
    k.noise(s, 'highpass', 2500, 6000, 0.7, 0, 0.5, 0.25, 0.05);
  }, 0.4, true, { duck: 0.3 }),
  lap: def(0.5, (k, s) => {
    k.brass(s, hz(69), 0, 0.13, 0.5);
    k.brass(s, hz(74), 0.14, 0.55, 0.6);
    k.tone(s, 'sine', 2349, 2349, 0.14, 0.5, 0.12);
  }, 0.5, true, { duck: 0.3 }),
  finalLap: def(0.55, (k, s) => {
    k.brass(s, hz(62), 0, 0.09, 0.5);
    k.brass(s, hz(62), 0.1, 0.09, 0.5);
    k.brass(s, hz(62), 0.2, 0.09, 0.5);
    k.brass(s, hz(65), 0.3, 0.14, 0.55);
    k.brass(s, hz(69), 0.45, 0.8, 0.65);
    k.brass(s, hz(57), 0.45, 0.8, 0.4);
    k.noise(s, 'bandpass', 400, 6000, 1.5, 0, 0.45, 0.3, 0.4);
    k.sample(s, 'impact', 0.45, 1.3, 0.5);
  }, 0.6, true, { duck: 0.35 }),
  /** a = finishing place, 1 = winner. */
  finish: def(0.6, (k, s, a) => {
    if (a <= 1) {
      // Winner: a rising arpeggio into a held major chord, with a drum underneath.
      k.brass(s, hz(62), 0, 0.13, 0.5);
      k.brass(s, hz(66), 0.15, 0.13, 0.5);
      k.brass(s, hz(69), 0.3, 0.15, 0.55);
      for (const m of [74, 69, 66, 50]) k.brass(s, hz(m), 0.48, 1.6, 0.42);
      k.sample(s, 'impact', 0.48, 1.2, 0.6);
      for (let i = 0; i < 6; i++) k.tone(s, 'sine', hz(86 + (i % 3) * 4), hz(86 + (i % 3) * 4), 0.55 + i * 0.09, 0.3, 0.08);
    } else if (a <= 3) {
      k.brass(s, hz(57), 0, 0.14, 0.5);
      k.brass(s, hz(62), 0.16, 0.14, 0.5);
      for (const m of [66, 62]) k.brass(s, hz(m), 0.32, 1, 0.45);
      k.sample(s, 'lowDrum', 0.32, 1, 0.5);
    } else if (a <= 6) {
      k.brass(s, hz(62), 0, 0.2, 0.45);
      for (const m of [64, 57]) k.brass(s, hz(m), 0.22, 0.8, 0.4);
    } else {
      // The back of the field: a short falling minor figure.
      k.brass(s, hz(65), 0, 0.22, 0.4);
      k.brass(s, hz(62), 0.24, 0.22, 0.4);
      k.brass(s, hz(58), 0.48, 0.8, 0.4);
    }
  }, 0.6, true),
  otherFinish: def(0.25, (k, s) => {
    k.tone(s, 'triangle', 880, 880, 0, 0.12, 0.5);
    k.tone(s, 'triangle', 1175, 1175, 0.1, 0.25, 0.5);
  }),
  rankUp: def(0.3, (k, s) => {
    k.tone(s, 'sine', 880, 880, 0, 0.08, 0.6);
    k.tone(s, 'sine', 1320, 1320, 0.07, 0.14, 0.6);
  }),
  rankDown: def(0.28, (k, s) => {
    k.tone(s, 'triangle', 620, 620, 0, 0.08, 0.6);
    k.tone(s, 'triangle', 440, 440, 0.07, 0.16, 0.6);
  }),

  // ---- driving ----
  /** a = strength 0..1. */
  // Measured above 300 Hz (a phone speaker): at 0.55 the whoosh sat 12 dB under the first
  // lap's score with both volumes up, now 7.
  boost: def(1, (k, s, a) => whoosh(k, s, 0.6 + 0.4 * a, 0.45 + 0.3 * a), 0.2),
  driftStart: def(0.25, (k, s) => k.noise(s, 'highpass', 2500, 4500, 1, 0, 0.12, 0.6)),
  /** a = tier 1..3: each tier chimes a third higher. */
  driftTier: def(0.4, (k, s, a) => {
    const f = 880 * Math.pow(2, ((a - 1) * 4) / 12);
    k.tone(s, 'sine', f, f, 0, 0.3, 0.6);
    k.tone(s, 'sine', f * 2, f * 2, 0, 0.18, 0.25);
    k.tone(s, 'triangle', f * 1.5, f * 1.5, 0.04, 0.2, 0.2);
  }, 0.3, false, { duck: 0.25 }),
  jump: def(0.3, (k, s) => {
    k.tone(s, 'sine', 280, 720, 0, 0.18, 0.5);
    k.noise(s, 'bandpass', 800, 2400, 1, 0, 0.2, 0.25, 0.05);
  }),
  /** a = how hard, 0..1. */
  land: def(0.5, (k, s, a) => {
    k.tone(s, 'sine', 120, 45, 0, 0.22, 0.5 + 0.5 * a);
    k.noise(s, 'lowpass', 900, 300, 0.7, 0, 0.12, 0.3 + 0.3 * a);
  }, 0.15, false, { gap: 0.12 }),
  /** a = how hard, 0..1: a thud and a scrape of metal. */
  wallHit: def(0.5, (k, s, a) => {
    k.tone(s, 'sine', 110, 50, 0, 0.16, 0.4 + 0.5 * a);
    k.noise(s, 'bandpass', 2200, 1400, 3, 0, 0.16 + 0.2 * a, 0.5 + 0.3 * a, 0.01);
    k.tone(s, 'sawtooth', 700, 420, 0, 0.12, 0.08);
  }, 0.15, false, { gap: 0.22 }),
  bump: def(0.45, (k, s, a) => {
    k.tone(s, 'sine', 170, 70, 0, 0.13, 0.5 + 0.4 * a);
    k.noise(s, 'lowpass', 1200, 500, 0.7, 0, 0.07, 0.4);
  }, 0.15, false, { gap: 0.18 }),
  stall: def(0.4, (k, s) => {
    for (let i = 0; i < 4; i++) k.tone(s, 'sawtooth', 95 - i * 12, 60 - i * 8, i * 0.11, 0.09, 0.5);
    k.noise(s, 'lowpass', 500, 200, 0.7, 0, 0.5, 0.2);
  }),
  geyser: def(0.5, (k, s) => {
    k.noise(s, 'bandpass', 350, 2600, 1.2, 0, 0.9, 0.6, 0.12);
    k.tone(s, 'sine', 70, 170, 0, 0.6, 0.4, 0.05);
  }, 0.3),
  fall: def(0.4, (k, s) => {
    k.tone(s, 'sine', 950, 140, 0, 0.8, 0.5, 0.03);
    k.noise(s, 'bandpass', 1500, 400, 1, 0, 0.8, 0.15, 0.1);
  }, 0.4),
  respawn: def(0.4, (k, s) => {
    k.tone(s, 'sine', 300, 1200, 0, 0.45, 0.35, 0.2);
    for (let i = 0; i < 3; i++) k.tone(s, 'sine', 784 * (1 + i * 0.25), 784 * (1 + i * 0.25), 0.3 + i * 0.07, 0.3, 0.3);
  }, 0.4),

  // ---- items ----
  boxTaken: def(0.4, (k, s) => {
    [1319, 1760, 2637].forEach((f, i) => k.tone(s, 'sine', f, f, i * 0.045, 0.18, 0.45));
    k.noise(s, 'highpass', 5000, 7000, 0.7, 0, 0.1, 0.2);
  }, 0.3, false, { duck: 0.2 }),
  rouletteTick: def(0.16, (k, s, a) => k.tone(s, 'square', 1300 + 500 * a, 1300 + 500 * a, 0, 0.035, 0.6, 0.001), 0),
  itemGot: def(0.45, (k, s) => {
    k.tone(s, 'triangle', 1175, 1175, 0, 0.1, 0.6);
    k.tone(s, 'triangle', 1568, 1568, 0.09, 0.3, 0.6);
    k.tone(s, 'sine', 3136, 3136, 0.09, 0.25, 0.15);
  }, 0.3, true, { duck: 0.3 }),
  turbo: def(1, (k, s) => {
    whoosh(k, s, 1, 0.7);
    k.tone(s, 'square', 220, 880, 0, 0.3, 0.1, 0.02);
  }, 0.25),
  tripleTurbo: def(1, (k, s) => {
    whoosh(k, s, 1, 0.7);
    [880, 1109, 1319].forEach((f, i) => k.tone(s, 'square', f, f, i * 0.06, 0.07, 0.15));
  }, 0.25),
  bolt: def(0.5, (k, s) => {
    k.tone(s, 'sawtooth', 2400, 300, 0, 0.26, 0.4, 0.002);
    k.tone(s, 'square', 1200, 150, 0, 0.3, 0.22, 0.002);
    k.noise(s, 'highpass', 3000, 5000, 0.7, 0, 0.1, 0.4, 0.001);
  }, 0.25),
  seeker: def(0.5, (k, s) => {
    k.tone(s, 'sine', 500, 1600, 0, 0.3, 0.45, 0.02);
    k.noise(s, 'bandpass', 900, 3200, 1.5, 0, 0.4, 0.35, 0.08);
    k.tone(s, 'square', 1800, 1800, 0.32, 0.05, 0.2);
    k.tone(s, 'square', 1800, 1800, 0.42, 0.05, 0.2);
  }, 0.25),
  mine: def(0.5, (k, s) => {
    k.tone(s, 'sine', 210, 80, 0, 0.18, 0.7);
    k.tone(s, 'square', 990, 990, 0.2, 0.06, 0.2);
    k.tone(s, 'square', 1320, 1320, 0.3, 0.08, 0.2);
  }),
  shield: def(0.45, (k, s) => {
    [523, 784, 1047, 1568].forEach((f, i) => k.tone(s, 'sine', f, f, i * 0.06, 0.55, 0.3, 0.03));
    k.tone(s, 'sine', 300, 1200, 0, 0.4, 0.15, 0.2);
  }, 0.5),
  pulse: def(0.4, (k, s) => k.tone(s, 'sawtooth', 160, 900, 0, 0.16, 0.5, 0.1)),
  comet: def(0.5, (k, s) => {
    k.tone(s, 'sine', 1900, 280, 0, 1, 0.4, 0.05);
    k.noise(s, 'lowpass', 300, 700, 0.7, 0, 1, 0.5, 0.6);
    k.tone(s, 'square', 110, 104, 0, 0.9, 0.12, 0.3);
  }, 0.6),
  warp: def(0.6, (k, s) => {
    k.tone(s, 'sawtooth', 80, 1600, 0, 0.8, 0.3, 0.5);
    k.noise(s, 'bandpass', 300, 6000, 1.5, 0, 0.85, 0.5, 0.6);
    k.tone(s, 'sine', 2000, 4200, 0.5, 0.5, 0.15, 0.1);
    k.sample(s, 'impact', 0.75, 1.5, 0.45);
  }, 0.5),

  // ---- combat ----
  /** a = 0 for an item hit, 1 for a track hazard (shorter). */
  hit: def(0.65, (k, s, a) => {
    k.noise(s, 'lowpass', 3200, 300, 0.7, 0, 0.32, 0.7, 0.002);
    k.tone(s, 'sawtooth', 520, 70, 0, 0.36, 0.35, 0.002);
    const whirls = a > 0.5 ? 2 : 3;
    for (let i = 0; i < whirls; i++) k.tone(s, 'sine', 1000 - i * 120, 380, 0.12 + i * 0.2, 0.18, 0.22, 0.02);
  }, 0.3, true, { duck: 0.35 }),
  shieldUp: def(0.4, (k, s) => k.tone(s, 'sine', 400, 1400, 0, 0.3, 0.4, 0.1), 0.4),
  shieldPop: def(0.5, (k, s) => {
    k.tone(s, 'sine', 1900, 380, 0, 0.14, 0.6, 0.001);
    k.noise(s, 'highpass', 4200, 2500, 0.7, 0, 0.12, 0.5, 0.001);
    k.tone(s, 'sine', 2637, 2637, 0.02, 0.25, 0.15);
  }, 0.4),
  /** a = 0 seeker (high, urgent), 1 comet (two-tone, lower). */
  targetBeep: def(0.4, (k, s, a) => {
    if (a > 0.5) {
      k.tone(s, 'square', 1250, 1250, 0, 0.07, 0.5, 0.001);
      k.tone(s, 'square', 940, 940, 0.08, 0.09, 0.5, 0.001);
    } else {
      k.tone(s, 'square', 1900, 1900, 0, 0.06, 0.5, 0.001);
    }
  }, 0.05, true, { duck: 0.3 }),
  pulseBurst: def(0.6, (k, s) => {
    k.tone(s, 'sine', 75, 30, 0, 0.7, 0.8, 0.005);
    k.noise(s, 'bandpass', 300, 2800, 1.2, 0, 0.5, 0.5, 0.02);
    k.tone(s, 'sawtooth', 900, 120, 0, 0.35, 0.15);
  }, 0.5),
  cometImpact: def(0.8, (k, s) => {
    k.sample(s, 'impact', 0, 0.9, 0.9);
    k.noise(s, 'lowpass', 4000, 150, 0.7, 0, 1.2, 0.7, 0.003);
    k.tone(s, 'sine', 64, 26, 0, 1.1, 0.7, 0.004);
  }, 0.7, true),
  explode: def(0.5, (k, s) => {
    k.noise(s, 'lowpass', 2400, 220, 0.7, 0, 0.32, 0.8, 0.002);
    k.tone(s, 'sine', 150, 50, 0, 0.26, 0.6, 0.002);
  }, 0.35),
  clink: def(0.35, (k, s) => {
    k.tone(s, 'sine', 2400, 2400, 0, 0.09, 0.5, 0.001);
    k.tone(s, 'sine', 3150, 3150, 0.01, 0.07, 0.35, 0.001);
  }, 0.3),

  // ---- menus ----
  uiTap: def(0.3, (k, s) => k.tone(s, 'sine', 720, 720, 0, 0.05, 0.6, 0.002), 0.05),
  uiBack: def(0.3, (k, s) => k.tone(s, 'sine', 520, 340, 0, 0.09, 0.6, 0.002), 0.05),
  uiJoin: def(0.35, (k, s) => {
    k.tone(s, 'triangle', 660, 660, 0, 0.09, 0.6);
    k.tone(s, 'triangle', 990, 990, 0.08, 0.2, 0.6);
  }, 0.2),
  uiLeave: def(0.3, (k, s) => {
    k.tone(s, 'triangle', 660, 660, 0, 0.09, 0.6);
    k.tone(s, 'triangle', 440, 440, 0.08, 0.2, 0.6);
  }, 0.2),
  uiStart: def(0.45, (k, s) => {
    [440, 660, 880].forEach((f, i) => k.tone(s, 'triangle', f, f, i * 0.07, 0.35, 0.45));
    k.noise(s, 'bandpass', 500, 4000, 1.2, 0, 0.45, 0.25, 0.3);
  }, 0.4, true),
  uiError: def(0.3, (k, s) => {
    k.tone(s, 'square', 165, 165, 0, 0.11, 0.5);
    k.tone(s, 'square', 147, 147, 0.12, 0.18, 0.5);
  }, 0.05),
  uiPick: def(0.32, (k, s) => {
    k.tone(s, 'sine', 880, 880, 0, 0.06, 0.6);
    k.tone(s, 'sine', 1320, 1320, 0.05, 0.12, 0.6);
  }, 0.15),
  uiTick: def(0.2, (k, s) => k.tone(s, 'square', 1200, 1200, 0, 0.025, 0.5, 0.001), 0),
  uiToggle: def(0.3, (k, s) => k.tone(s, 'sine', 600, 820, 0, 0.06, 0.6, 0.002), 0.05),
} satisfies Record<string, SfxDef>;

export type SfxName = keyof typeof SFX;
export const SFX_NAMES = Object.keys(SFX) as SfxName[];
