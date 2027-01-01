/**
 * Keeps a quick press alive long enough to be noticed. A key or a finger can go down and up between
 * two frames (easily so on a slow phone), and on a fast screen a frame may run no simulation tick at
 * all, so a press is reported as held for a minimum time after it began. Free of the DOM.
 */

/** Seconds a press counts as held at the least: three simulation ticks. */
export const MIN_PRESS_S = 0.05;

export class PressLatch<T> {
  private readonly left = new Map<T, number>();

  press(action: T): void {
    this.left.set(action, MIN_PRESS_S);
  }

  /** True until MIN_PRESS_S of `advance` time has passed since the press. */
  active(action: T): boolean {
    return this.left.has(action);
  }

  /** Call after each read, with the time since the previous one. */
  advance(dt: number): void {
    for (const [action, left] of this.left) {
      if (left - dt > 0) this.left.set(action, left - dt);
      else this.left.delete(action);
    }
  }

  clear(): void {
    this.left.clear();
  }
}
