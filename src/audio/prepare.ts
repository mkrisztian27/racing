/**
 * Renders the drum hits and the hall before the first tap, one at a time with pauses in between.
 * Done all at once inside the tap this is a visible hitch on a phone. Whatever is not ready when
 * the sound starts is rendered on the spot, so nothing ever waits for this.
 */
import { renderReverb, renderSample, SAMPLE_NAMES, type SampleName } from './samples';

/**
 * The rate the device will use is not known before the tap. Nearly every phone and most computers
 * run at this one; on the others the browser converts the hits as it plays them, and only the hall
 * (which has to match) is rendered again.
 */
const LIKELY_RATE = 48000;
/** The full hall, and the shorter one for phones: its last audible second costs half the work. */
const HALL_SECONDS = 2.8;
const HALL_SECONDS_LIGHT = 1.4;
/** Milliseconds before the first piece, and between two: the page is busy starting up. */
const FIRST_DELAY = 400;
const PAUSE = 30;

type Hall = ReturnType<typeof renderReverb>;

const samples = new Map<SampleName, Float32Array>();
let hall: { light: boolean; data: Hall } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Starts rendering in the background. */
export function prepareAudio(light: boolean): void {
  clearTimeout(timer);
  const jobs = SAMPLE_NAMES.map((name) => () => void samples.set(name, renderSample(name, LIKELY_RATE)));
  jobs.push(() => {
    hall = { light, data: renderReverb(LIKELY_RATE, hallSeconds(light)) };
  });
  const next = () => {
    jobs.shift()?.();
    if (jobs.length > 0) timer = setTimeout(next, PAUSE);
  };
  timer = setTimeout(next, FIRST_DELAY);
}

const hallSeconds = (light: boolean) => (light ? HALL_SECONDS_LIGHT : HALL_SECONDS);

/** The sound is starting: hand over what is ready (once, to free the memory) and stop rendering ahead. */
export function takePrepared(): { sample(name: SampleName, rate: number): { data: Float32Array; rate: number }; hall(light: boolean, rate: number): Hall } {
  clearTimeout(timer);
  const ready = new Map(samples);
  const readyHall = hall;
  samples.clear();
  hall = null;
  return {
    sample(name, rate) {
      const data = ready.get(name);
      return data ? { data, rate: LIKELY_RATE } : { data: renderSample(name, rate), rate };
    },
    hall: (light, rate) => (readyHall && readyHall.light === light && rate === LIKELY_RATE ? readyHall.data : renderReverb(rate, hallSeconds(light))),
  };
}
