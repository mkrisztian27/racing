/** The app store: one immutable AppState, replaced on every change, with change listeners. */
import type { AppState, AppStore } from '@/core/app';

export interface WritableStore extends AppStore {
  /** Applies the fields that differ; listeners run only when something really changed. */
  update(patch: Partial<AppState>): void;
}

export function createStore(initial: AppState): WritableStore {
  let state = initial;
  const listeners = new Set<(state: AppState) => void>();

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update(patch) {
      let next: AppState | null = null;
      for (const key of Object.keys(patch) as (keyof AppState)[]) {
        const value = patch[key];
        if (value === undefined || Object.is(state[key], value)) continue;
        next ??= { ...state };
        (next as unknown as Record<string, unknown>)[key] = value;
      }
      if (!next) return;
      state = next;
      // A listener may unsubscribe (or subscribe) while being called: iterate over a copy.
      for (const listener of [...listeners]) listener(state);
    },
  };
}
