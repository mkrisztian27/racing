import type { AppActions, AppState } from '@/core/app';

/** What a screen or overlay gets to work with. */
export interface UiContext {
  actions: AppActions;
  /** The latest state (for event handlers; `update` receives it directly). */
  get(): AppState;
  /** Flashes a short message that the UI produced itself ("Link copied"). */
  toast(text: string): void;
  /** The host has just shared (or tried to share) the link: a quiet moment to offer the how-to card. */
  shared?(): void;
}

/**
 * A screen or overlay. Built once when it appears; `update` is called on every state change and
 * patches only what differs. Nothing here may rebuild a focused input.
 */
export interface View {
  el: HTMLElement;
  update(state: AppState): void;
  /** The element Enter should press when nothing else has focus. */
  primary?(): HTMLElement | null;
  /** Esc / gamepad B. */
  back?(): void;
  dispose?(): void;
}

export type ViewFactory = (ctx: UiContext) => View;
