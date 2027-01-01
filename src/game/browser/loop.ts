/**
 * The main loop's heartbeat. While the page is visible it is requestAnimationFrame. A hidden page
 * gets no animation frames and its timers drop to one a second (then to none), so a multiplayer
 * race is then driven from a Web Worker timer, which keeps its rate (design §18.5).
 */

/** Longest real time one tick may report: a longer gap is a pause, not a frame. */
const MAX_FRAME_SECONDS = 0.25;

const WORKER_SOURCE = `
  let timer = 0;
  onmessage = (e) => {
    clearInterval(timer);
    if (e.data > 0) timer = setInterval(() => postMessage(0), e.data);
  };
`;

/** setInterval that is not throttled in a hidden page. Falls back to the page's own timer. */
class BackgroundTimer {
  private worker: Worker | null = null;
  private workerBroken = false;
  private fallback = 0;
  private every = 0;

  constructor(private readonly onTick: () => void) {}

  /** `ms` between ticks; 0 stops the timer. */
  set(ms: number): void {
    if (ms === this.every) return;
    this.every = ms;
    if (ms > 0 && !this.worker && !this.workerBroken) this.startWorker();
    if (this.worker) {
      this.worker.postMessage(ms);
    } else {
      window.clearInterval(this.fallback);
      this.fallback = ms > 0 ? window.setInterval(this.onTick, ms) : 0;
    }
  }

  private startWorker(): void {
    try {
      // The blob URL is never revoked: some browsers fetch the script after this returns, and it is tiny.
      const worker = new Worker(URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' })));
      worker.onmessage = this.onTick;
      // If the worker cannot run (a strict content policy), the page's own timer is better than nothing.
      worker.onerror = (event) => {
        event.preventDefault();
        worker.terminate();
        this.worker = null;
        this.workerBroken = true;
        const ms = this.every;
        this.every = 0;
        this.set(ms);
      };
      this.worker = worker;
    } catch {
      this.workerBroken = true;
    }
  }

  dispose(): void {
    this.set(0);
    this.worker?.terminate();
    this.worker = null;
  }
}

export interface Loop {
  stop(): void;
}

/**
 * Calls `tick(dt, hidden)` every animation frame, and while the page is hidden every
 * `backgroundMs()` milliseconds (asked again on each tick; 0 = no ticks while hidden).
 */
export function startLoop(tick: (dt: number, hidden: boolean) => void, backgroundMs: () => number): Loop {
  let last = performance.now();
  let frameId = 0;
  let stopped = false;

  const run = (hidden: boolean): void => {
    const now = performance.now();
    const dt = Math.min(MAX_FRAME_SECONDS, Math.max(0, (now - last) / 1000));
    last = now;
    tick(dt, hidden);
  };

  const background = new BackgroundTimer(() => {
    if (stopped || !document.hidden) return;
    run(true);
    background.set(backgroundMs());
  });

  const onFrame = (): void => {
    if (stopped) return;
    // Asked for first, so that an error thrown by one frame cannot stop the loop.
    frameId = requestAnimationFrame(onFrame);
    // A frame can still arrive just after the page was hidden; from then on the timer is in charge.
    if (!document.hidden) run(false);
  };

  const onVisibility = (): void => {
    background.set(document.hidden ? backgroundMs() : 0);
    last = performance.now();
  };

  document.addEventListener('visibilitychange', onVisibility);
  frameId = requestAnimationFrame(onFrame);

  return {
    stop() {
      stopped = true;
      cancelAnimationFrame(frameId);
      document.removeEventListener('visibilitychange', onVisibility);
      background.dispose();
    },
  };
}
