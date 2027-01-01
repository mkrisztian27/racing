import { describe, expect, it, vi } from 'vitest';
import type { AppState } from '@/core/app';
import { defaultSettings } from '@/game/settings';
import { createStore } from '@/game/store';

function initial(): AppState {
  return {
    screen: 'home',
    overlay: 'none',
    mode: null,
    settings: defaultSettings(() => 0),
    bests: {},
    room: null,
    myPlayerId: null,
    shareUrl: null,
    joinCode: null,
    net: { state: 'offline', error: null, hostSilent: false, rttMs: 0 },
    results: null,
    loadingText: null,
    toast: null,
    isTouch: false,
    canControl: false,
  };
}

describe('app store', () => {
  it('replaces the state and tells listeners once per change', () => {
    const store = createStore(initial());
    const before = store.get();
    const seen = vi.fn();
    store.subscribe(seen);
    store.update({ screen: 'setup', mode: 'solo' });
    expect(seen).toHaveBeenCalledTimes(1);
    expect(store.get()).not.toBe(before);
    expect(store.get().screen).toBe('setup');
    expect(before.screen).toBe('home');
  });

  it('stays silent when nothing changes', () => {
    const store = createStore(initial());
    const seen = vi.fn();
    store.subscribe(seen);
    const before = store.get();
    store.update({ screen: 'home', toast: null });
    store.update({});
    expect(seen).not.toHaveBeenCalled();
    expect(store.get()).toBe(before);
  });

  it('can set a field back to null and ignores undefined', () => {
    const store = createStore(initial());
    store.update({ toast: 'hi' });
    store.update({ toast: undefined });
    expect(store.get().toast).toBe('hi');
    store.update({ toast: null });
    expect(store.get().toast).toBeNull();
  });

  it('stops calling a listener that unsubscribed, even during a notification', () => {
    const store = createStore(initial());
    const second = vi.fn();
    const stopFirst = store.subscribe(() => stopSecond());
    const stopSecond = store.subscribe(second);
    store.update({ screen: 'setup' });
    store.update({ screen: 'home' });
    stopFirst();
    // The second listener was removed by the first during the first notification; it may have
    // been called that once (it was already in line), but never again.
    expect(second.mock.calls.length).toBeLessThanOrEqual(1);
  });
});
