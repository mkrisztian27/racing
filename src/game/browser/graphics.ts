/**
 * What the player is told when the browser takes the graphics away (a lost WebGL context). The
 * renderer rebuilds itself when the browser hands them back, which it normally does within a
 * moment: so first a calm note, and a card with Reload only when they have stayed away.
 */

/** How long the graphics may stay away, with the page in view, before Reload is offered. */
export const GRAPHICS_PATIENCE_MS = 8000;

export interface GraphicsWatchDeps {
  /** Puts up (true) or takes down (false) the "restarting" note. */
  note(on: boolean): void;
  /** The graphics have not come back in time: offer a reload. */
  gaveUp(): void;
  /** The graphics are back: take down whatever gaveUp put up. */
  recovered(): void;
  /** Runs `fn` after `ms`; returns how to cancel it. */
  after(fn: () => void, ms: number): () => void;
  patienceMs?: number;
}

export interface GraphicsWatch {
  lost(): void;
  restored(): void;
  /** The page came into view or left it. Browsers do not restore graphics for a page nobody sees. */
  visible(inView: boolean): void;
  readonly isLost: boolean;
}

export function watchGraphics(deps: GraphicsWatchDeps, inView = true): GraphicsWatch {
  const patience = deps.patienceMs ?? GRAPHICS_PATIENCE_MS;
  let lost = false;
  let gaveUp = false;
  let cancel: (() => void) | null = null;

  const disarm = (): void => {
    cancel?.();
    cancel = null;
  };
  const arm = (): void => {
    disarm();
    if (!lost || gaveUp || !inView) return;
    cancel = deps.after(() => {
      cancel = null;
      if (!lost) return;
      gaveUp = true;
      deps.note(false);
      deps.gaveUp();
    }, patience);
  };

  return {
    get isLost() {
      return lost;
    },
    lost() {
      if (lost) return;
      lost = true;
      gaveUp = false;
      deps.note(true);
      arm();
    },
    restored() {
      if (!lost) return;
      lost = false;
      disarm();
      deps.note(false);
      if (gaveUp) deps.recovered();
      gaveUp = false;
    },
    visible(now) {
      inView = now;
      // The wait only counts while the page can be seen, and starts afresh when it comes back.
      arm();
    },
  };
}
