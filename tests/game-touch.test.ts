/** A device that turns out to have a finger on it: what the rest of the game does about it. */
import { describe, expect, it } from 'vitest';
import { rig, type Rig } from '@/game/testing/rig';

function finger(g: Rig, isTouch: boolean): void {
  Object.assign(g.i.input, { isTouch });
  g.i.input.onTouchChange?.(isTouch);
}

const lastOptions = (g: Rig): string => g.i.calls.filter((c) => c.startsWith('options:')).at(-1) ?? '';

describe('a phone that passes for a laptop', () => {
  it('gets the touch menus and a kart that goes by itself with the first finger', () => {
    const g = rig();
    expect(g.app.store.get().isTouch).toBe(false);
    expect(lastOptions(g)).toContain('"autoAccel":false');
    finger(g, true);
    expect(g.app.store.get().isTouch).toBe(true);
    expect(lastOptions(g)).toContain('"autoAccel":true');
  });

  it('a driving key on a laptop with a touch screen takes it back', () => {
    const g = rig();
    finger(g, true);
    finger(g, false);
    expect(g.app.store.get().isTouch).toBe(false);
    expect(lastOptions(g)).toContain('"autoAccel":false');
  });
});
