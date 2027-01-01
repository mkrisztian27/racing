/**
 * The race HUD (position, lap, item, minimap, messages …). PLACEHOLDER: shows nothing.
 * The real HUD (design §5.3) replaces the body; keep the factory. `ui/index.ts` creates one HUD
 * inside its root and shows it while the screen is 'race'.
 */
import type { HudFrame } from '@/core/app';
import type { TrackRuntime } from '@/core/track';

export interface Hud {
  /** Called when a race loads, so the minimap can draw the track outline. */
  setTrack(track: TrackRuntime | null): void;
  setVisible(visible: boolean): void;
  /** Per-frame update. Must be cheap: touch the DOM only when a value changed. */
  update(frame: HudFrame): void;
  /** A line in the message feed. */
  message(text: string): void;
  dispose(): void;
}

export function createHud(_root: HTMLElement): Hud {
  return {
    setTrack() {},
    setVisible() {},
    update() {},
    message() {},
    dispose() {},
  };
}
