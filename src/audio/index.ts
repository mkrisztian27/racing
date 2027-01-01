/**
 * Audio entry point: the generated cinematic score and every effect, on the Web Audio API with no
 * audio files. Where the API is missing (tests in Node, very old browsers) the engine is silent.
 */
import type { AudioEngine } from '@/core/view';
import { isLightDevice } from './device';
import { createWebAudioEngine, type AudioDebug } from './engine';
import { prepareAudio } from './prepare';

/** Does nothing, successfully. */
export function createSilentAudio(): AudioEngine {
  return {
    unlock() {},
    setVolumes() {},
    playMusic() {},
    setFinalLap() {},
    ui() {},
    handleEvents() {},
    update() {},
    suspend() {},
    resume() {},
  };
}

type WithWebkit = typeof globalThis & { webkitAudioContext?: typeof AudioContext; __ndAudio?: AudioDebug };

export function createAudio(): AudioEngine {
  const scope = globalThis as WithWebkit;
  const ContextClass = typeof AudioContext !== 'undefined' ? AudioContext : scope.webkitAudioContext;
  if (typeof ContextClass !== 'function') return createSilentAudio();
  try {
    const engine = createWebAudioEngine(ContextClass);
    // For the browser tests: the only way to tap the master output of the running game.
    scope.__ndAudio = engine.debug;
    prepareAudio(isLightDevice());
    return engine;
  } catch {
    return createSilentAudio();
  }
}
