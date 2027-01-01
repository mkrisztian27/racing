/** Lost graphics: a calm note first; Reload is only offered when they stay away. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GRAPHICS_PATIENCE_MS, watchGraphics } from '@/game/browser/graphics';

function rig(inView = true) {
  const log: string[] = [];
  const watch = watchGraphics(
    {
      note: (on) => log.push(on ? 'note on' : 'note off'),
      gaveUp: () => log.push('card'),
      recovered: () => log.push('card off'),
      after: (fn, ms) => {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
    },
    inView,
  );
  return { log, watch };
}

describe('lost graphics', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows only a note when the graphics come back by themselves', () => {
    const { log, watch } = rig();
    watch.lost();
    expect(log).toEqual(['note on']);
    vi.advanceTimersByTime(3000);
    watch.restored();
    vi.advanceTimersByTime(60_000);
    expect(log).toEqual(['note on', 'note off']);
  });

  it('offers a reload when they have not come back after about 8 s', () => {
    const { log, watch } = rig();
    watch.lost();
    vi.advanceTimersByTime(GRAPHICS_PATIENCE_MS - 1);
    expect(log).toEqual(['note on']);
    vi.advanceTimersByTime(1);
    expect(log).toEqual(['note on', 'note off', 'card']);
  });

  it('takes the card down again when they come back late', () => {
    const { log, watch } = rig();
    watch.lost();
    vi.advanceTimersByTime(GRAPHICS_PATIENCE_MS);
    watch.restored();
    expect(log.slice(-2)).toEqual(['note off', 'card off']);
    // And the next loss starts from the beginning.
    watch.lost();
    vi.advanceTimersByTime(1000);
    watch.restored();
    expect(log.slice(-2)).toEqual(['note on', 'note off']);
  });

  it('does not count time the page spent out of view', () => {
    const { log, watch } = rig(false);
    watch.lost();
    vi.advanceTimersByTime(60_000);
    expect(log).toEqual(['note on']);
    watch.visible(true);
    vi.advanceTimersByTime(GRAPHICS_PATIENCE_MS - 1);
    watch.visible(false);
    vi.advanceTimersByTime(60_000);
    watch.visible(true);
    vi.advanceTimersByTime(GRAPHICS_PATIENCE_MS - 1);
    expect(log).toEqual(['note on']);
    watch.restored();
    expect(log).toEqual(['note on', 'note off']);
  });
});
