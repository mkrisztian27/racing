/**
 * Plays a Song through a MusicSynth: walks the score sixteenth by sixteenth, always scheduling a
 * little ahead of the audio clock so timing does not depend on frame rate. The same class renders
 * offline: there the whole stretch is scheduled at once.
 */
import type { Mixer } from '../mixer';
import { composeBar, INTRO_BARS, sectionStart, STEPS_PER_BAR, stepSeconds, type Layer, type NoteEvent } from './compose';
import type { Song } from './song';
import { MusicSynth } from './synth';

/** How far ahead of the audio clock notes are scheduled. Covers a slow frame or a late timer. */
const LOOK_AHEAD = 0.3;
/** Later than this (a stalled page) the score carries on from now: late notes would all sound at once. */
const MAX_LATE = 0.08;
/**
 * The final lap does not cut in: the score stops, a riser and a drum roll wind up for this long,
 * and the new arrangement lands on its impact. Matches the pickup of the final-lap fanfare.
 */
export const FINAL_WIND_UP = 0.42;

export class MusicPlayer {
  readonly synth: MusicSynth;
  private bar = 0;
  private step = 0;
  /** Audio-clock time of the next step to schedule. */
  private nextTime: number;
  private events: NoteEvent[] = [];
  private cursor = 0;
  private intensity = 0;
  private finalLap = false;
  private holdIntro = false;
  /** Mixing aid: when set, only these layers sound. */
  solo: readonly Layer[] | null = null;

  constructor(
    private readonly mixer: Mixer,
    readonly song: Song,
    startAt: number,
    startBar = 0,
  ) {
    this.synth = new MusicSynth(mixer, song.mood);
    this.nextTime = startAt;
    this.bar = startBar;
    this.loadBar();
  }

  get position(): { bar: number; step: number; finalLap: boolean; intensity: number } {
    return { bar: this.bar, step: this.step, finalLap: this.finalLap, intensity: this.intensity };
  }

  private loadBar(): void {
    this.events = composeBar(this.song, this.bar, { intensity: this.intensity, finalLap: this.finalLap });
    this.cursor = 0;
  }

  /** Takes effect at the next bar line. */
  setIntensity(level: number): void {
    this.intensity = level;
  }

  /** While true the intro repeats (the countdown may last longer than the intro). */
  setHoldIntro(hold: boolean): void {
    this.holdIntro = hold;
  }

  /** True while the intro is being held for GO. */
  get waitingForGo(): boolean {
    return this.holdIntro;
  }

  get inIntro(): boolean {
    return this.bar < INTRO_BARS;
  }

  /** Cuts to the first main section right now, with its impact: the moment of GO. Once only. */
  go(): void {
    if (!this.holdIntro) return;
    this.holdIntro = false;
    this.jumpTo(INTRO_BARS);
  }

  /** Switches the final-lap arrangement on or off by restarting the current section at once. */
  setFinalLap(on: boolean): void {
    if (on === this.finalLap) return;
    this.finalLap = on;
    this.synth.finalLap = on;
    if (this.inIntro) this.loadBar();
    else this.jumpTo(sectionStart(this.bar), on ? FINAL_WIND_UP : 0);
  }

  private jumpTo(bar: number, windUp = 0): void {
    const now = this.mixer.ctx.currentTime + 0.04;
    this.synth.flush(now);
    if (windUp > 0) this.synth.windUp(now, windUp);
    this.bar = bar;
    this.step = 0;
    this.nextTime = now + windUp;
    this.loadBar();
    this.pump();
  }

  /** Schedules everything due before `until` (default: the look-ahead window). */
  pump(until = this.mixer.ctx.currentTime + LOOK_AHEAD): void {
    const now = this.mixer.ctx.currentTime;
    if (this.nextTime < now - MAX_LATE) this.nextTime = now + 0.02;
    const stepDur = stepSeconds(this.song, this.finalLap);
    while (this.nextTime < until) {
      while (this.cursor < this.events.length && (this.events[this.cursor] as NoteEvent).step <= this.step) {
        const ev = this.events[this.cursor] as NoteEvent;
        if (!this.solo || this.solo.includes(ev.layer)) this.synth.play(ev, this.nextTime, stepDur);
        this.cursor++;
      }
      this.nextTime += stepDur;
      this.step++;
      if (this.step >= STEPS_PER_BAR) {
        this.step = 0;
        this.bar++;
        if (this.holdIntro && this.bar >= INTRO_BARS) this.bar = 0;
        this.loadBar();
      }
    }
  }

  stop(fadeSeconds: number): void {
    this.synth.fadeOutAndStop(this.mixer.ctx.currentTime, fadeSeconds);
  }
}
