/**
 * Audio entry point: the generated cinematic score and every effect, on the Web Audio API with no
 * audio files. Where the API is missing (tests in Node, very old browsers) the engine is silent.
 */
import type { AudioEngine } from '@/core/view';
import { createWebAudioEngine } from './engine';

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

type WithWebkit = typeof globalThis & { webkitAudioContext?: typeof AudioContext };

export function createAudio(): AudioEngine {
  const scope = globalThis as WithWebkit;
  const ContextClass = typeof AudioContext !== 'undefined' ? AudioContext : scope.webkitAudioContext;
  if (typeof ContextClass !== 'function') return createSilentAudio();
  try {
    return createWebAudioEngine(ContextClass);
  } catch {
    return createSilentAudio();
  }
}
