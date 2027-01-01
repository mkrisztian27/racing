/**
 * Renders a stretch of the score into a buffer, faster than real time, through exactly the graph
 * the game uses. For the preview page and the browser tests, which measure what they cannot hear.
 */
import type { MusicDef } from '@/core/track';
import { createMixer } from './mixer';
import { INTRO_BARS, type Layer } from './music/compose';
import { MusicPlayer } from './music/player';
import { songFor } from './music/song';

export interface OfflineOptions {
  finalLap?: boolean;
  intensity?: number;
  /** Start at the first main section instead of the intro. */
  skipIntro?: boolean;
  sampleRate?: number;
  /** Mixing aid: render only these layers. */
  solo?: readonly Layer[];
}

export function renderMusicOffline(music: MusicDef | 'menu', seconds: number, options: OfflineOptions = {}): Promise<AudioBuffer> {
  const sampleRate = options.sampleRate ?? 44100;
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const mixer = createMixer(ctx);
  const player = new MusicPlayer(mixer, songFor(music), 0.05, options.skipIntro ? INTRO_BARS : 0);
  player.solo = options.solo ?? null;
  player.setIntensity(options.intensity ?? 0);
  if (options.finalLap) player.setFinalLap(true);
  player.pump(seconds + 0.5);
  return ctx.startRendering();
}
