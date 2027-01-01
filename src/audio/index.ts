/**
 * Audio entry point. PLACEHOLDER: silent. The real engine (design §11 — generated cinematic score
 * and effects on the Web Audio API) replaces this file's body; keep the factory.
 */
import type { AudioEngine } from '@/core/view';

export function createAudio(): AudioEngine {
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
