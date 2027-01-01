// Taps the audio of the running game from a test. The engine publishes its internals as window.__ndAudio
// (src/audio/index.ts); this installs meters on them that see every sample the game plays, plus a timeline
// of the race clock against the audio clock. Headless Chromium renders Web Audio to a null device, so the
// numbers are the real mix even though nobody hears it.

'use strict';

/** Runs in the page. Idempotent. */
function installTap() {
  if (window.__tap) return true;
  const debug = window.__ndAudio;
  if (!debug || !debug.context || !debug.mixer) return false;
  const ctx = debug.context;
  const mixer = debug.mixer;
  const BLOCK = 2048;

  /** Every block of `node` as [audio time, peak, mean square]. */
  function meter(node) {
    const blocks = [];
    const processor = ctx.createScriptProcessor(BLOCK, 2, 1);
    processor.onaudioprocess = (event) => {
      let peak = 0;
      let sum = 0;
      for (let ch = 0; ch < event.inputBuffer.numberOfChannels; ch++) {
        const data = event.inputBuffer.getChannelData(ch);
        for (let i = 0; i < data.length; i++) {
          const v = data[i];
          if (v > peak) peak = v;
          else if (-v > peak) peak = -v;
          sum += v * v;
        }
      }
      blocks.push([event.playbackTime, peak, sum / (BLOCK * event.inputBuffer.numberOfChannels)]);
    };
    node.connect(processor);
    // A ScriptProcessor only runs while it leads to the destination; it writes nothing, so adds silence.
    processor.connect(ctx.destination);
    return blocks;
  }

  const tap = {
    master: meter(mixer.output),
    music: meter(mixer.musicIn),
    sfx: meter(mixer.sfxIn),
    /** [audio time, race time or null, screen, glue dB, limiter dB, voices, bar, final lap, mood] */
    timeline: [],
    maxVoices: 0,
  };
  setInterval(() => {
    const race = window.__nd.race();
    const player = debug.player;
    const voices = typeof debug.voices === 'function' ? debug.voices() : -1;
    if (voices > tap.maxVoices) tap.maxVoices = voices;
    tap.timeline.push([
      ctx.currentTime,
      race ? race.time : null,
      window.__nd.phase,
      mixer.glue.reduction,
      mixer.limiter.reduction,
      voices,
      player ? player.position.bar : -1,
      player ? player.position.finalLap : false,
      player ? player.song.mood : '',
      ctx.state,
    ]);
  }, 50);
  window.__tap = tap;
  return true;
}

/** Runs in the page: level statistics of one meter between two audio times. */
function statsBetween([name, from, to]) {
  const blocks = window.__tap[name].filter((b) => b[0] >= from && b[0] < to);
  let peak = 0;
  let sum = 0;
  let quietest = Infinity;
  let loudest = 0;
  // Half-second windows: "never silent" means every one of them carries signal.
  const windows = new Map();
  for (const [t, p, ms] of blocks) {
    if (p > peak) peak = p;
    sum += ms;
    const key = Math.floor(t * 2);
    const w = windows.get(key) || { sum: 0, n: 0 };
    w.sum += ms;
    w.n += 1;
    windows.set(key, w);
  }
  for (const w of windows.values()) {
    if (w.n < 5) continue;
    const rms = Math.sqrt(w.sum / w.n);
    if (rms < quietest) quietest = rms;
    if (rms > loudest) loudest = rms;
  }
  return {
    blocks: blocks.length,
    peak,
    rms: blocks.length ? Math.sqrt(sum / blocks.length) : 0,
    quietestHalfSecond: quietest === Infinity ? 0 : quietest,
    loudestHalfSecond: loudest,
  };
}

/** Runs in the page: the current audio-clock time. */
function audioNow() {
  return window.__ndAudio.context.currentTime;
}

module.exports = { installTap, statsBetween, audioNow };
