/** What a phone gets: the lighter mix, and its sounds rendered before the first tap. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isLightDevice } from '@/audio/device';
import { createMixer } from '@/audio/mixer';
import { prepareAudio, takePrepared } from '@/audio/prepare';
import * as samples from '@/audio/samples';

describe('light devices', () => {
  afterEach(() => vi.unstubAllGlobals());
  const ask = (nav: object, coarse: boolean) => {
    vi.stubGlobal('navigator', nav);
    vi.stubGlobal('matchMedia', () => ({ matches: coarse }));
    return isLightDevice();
  };

  it('are phones and small computers, not fast laptops with a touch screen', () => {
    expect(ask({ hardwareConcurrency: 8, maxTouchPoints: 5 }, true)).toBe(true);
    expect(ask({ hardwareConcurrency: 4, maxTouchPoints: 0 }, false)).toBe(true);
    expect(ask({ hardwareConcurrency: 12, maxTouchPoints: 10 }, false)).toBe(false);
    expect(ask({ hardwareConcurrency: 12, maxTouchPoints: 0 }, false)).toBe(false);
    // A browser that tells nothing.
    expect(ask({}, false)).toBe(false);
    vi.stubGlobal('navigator', { maxTouchPoints: 5 });
    vi.stubGlobal('matchMedia', undefined);
    expect(isLightDevice()).toBe(false);
  });
});

describe('rendering ahead', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    takePrepared();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('hands over finished sounds without rendering them again, one piece per pause', () => {
    const drum = vi.spyOn(samples, 'renderSample');
    const hall = vi.spyOn(samples, 'renderReverb');
    prepareAudio(true);
    expect(drum).not.toHaveBeenCalled();
    vi.advanceTimersByTime(400);
    expect(drum).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30);
    expect(drum).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1000);
    drum.mockClear();
    hall.mockClear();
    const ready = takePrepared();
    for (const name of samples.SAMPLE_NAMES) expect(ready.sample(name, 48000).rate).toBe(48000);
    const [left, right] = ready.hall(true, 48000);
    expect(left.length).toBe(48000 * 1.4);
    expect(right.length).toBe(left.length);
    expect(drum).not.toHaveBeenCalled();
    expect(hall).not.toHaveBeenCalled();
    // Gone after one use: the audio buffers hold their own copies.
    takePrepared().sample('hat', 48000);
    expect(drum).toHaveBeenCalledTimes(1);
  });

  it('never makes an early tap wait, and keeps the hall at the rate of the device', () => {
    const drum = vi.spyOn(samples, 'renderSample');
    prepareAudio(true);
    vi.advanceTimersByTime(430);
    const ready = takePrepared();
    drum.mockClear();
    // Ready at its own rate (the browser converts); the rest is rendered now, at the device's.
    expect(ready.sample('taiko', 44100).rate).toBe(48000);
    expect(drum).not.toHaveBeenCalled();
    expect(ready.sample('hat', 44100).rate).toBe(44100);
    expect(ready.hall(true, 44100)[0].length).toBe(Math.floor(44100 * 1.4));
    expect(ready.hall(false, 8000)[0].length).toBe(8000 * 2.8);
    // The background work has stopped.
    drum.mockClear();
    vi.advanceTimersByTime(5000);
    expect(drum).not.toHaveBeenCalled();
  });

  it('opens the hall just after the tap in the game, at once when rendering offline', () => {
    const hall = vi.spyOn(samples, 'renderReverb').mockImplementation(() => [new Float32Array(8), new Float32Array(8)]);
    const node: object = new Proxy(
      {},
      { get: (_t, key) => (key === 'connect' ? (to: object) => to : { value: 0, setTargetAtTime() {} }), set: () => true },
    );
    const make = (extra: object) => {
      const buffer = () => ({ getChannelData: () => ({ set() {} }) });
      const ctx = new Proxy({ sampleRate: 8000, currentTime: 0, createBuffer: buffer, ...extra } as Record<string, unknown>, {
        get: (target, key) => (key in target ? target[key as string] : () => node),
      });
      createMixer(ctx as unknown as BaseAudioContext, true);
    };
    make({ startRendering() {} });
    expect(hall).toHaveBeenCalledTimes(1);
    make({});
    expect(hall).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(hall).toHaveBeenCalledTimes(2);
    expect(hall).toHaveBeenLastCalledWith(8000, 1.4);
  });
});
