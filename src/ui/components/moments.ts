/**
 * Small pure decisions about WHEN the UI says something: kept apart from the DOM so they can be
 * tested in Node.
 */
import type { AppState } from '@/core/app';
import type { RoomPhase } from '@/core/net';

type HowToView = Pick<AppState, 'screen' | 'overlay' | 'canControl'> & { settings: { seenHowTo: boolean } };

/**
 * True when the first-run how-to card may open by itself. It must never stand between a host and
 * the Share button (home → copied link is two taps): on the solo setup screen and for a guest, who
 * can only wait, it comes at once; for a host only after the link has gone out.
 */
export function howToIsDue(state: HowToView, hostShared: boolean): boolean {
  if (state.settings.seenHowTo || state.overlay !== 'none') return false;
  if (state.screen === 'setup') return true;
  return state.screen === 'lobby' && (!state.canControl || hostShared);
}

/**
 * Which message from the game to flash now, or null for none. A message that stays in the state
 * (until its time is up) must be shown once, not again at every later change of the state.
 */
export function toastToShow(previous: string | null, current: string | null): string | null {
  return current !== null && current !== previous ? current : null;
}

/** What a guest reads under the spinner in the lobby. Someone who arrives mid-race waits there. */
export function guestWaitingText(phase: RoomPhase): string {
  return phase === 'lobby' ? 'Waiting for the host to start…' : 'A race is on. You are in the next one!';
}

export const TOAST_MS = 2600;
export const TOAST_THROWN_OUT_MS = 8000;

/** True when this change of state is a room ending under the player or being left. */
export function leftRoom(previousMode: AppState['mode'], mode: AppState['mode']): boolean {
  return (previousMode === 'host' || previousMode === 'guest') && mode === null;
}

/**
 * How long a message from the game stays up. One that arrives as a room ends under the player (the
 * host left, the host removed them, the connection dropped) explains why they are suddenly on the
 * home screen: it has to survive a glance away from the phone. The game sends it just after the
 * room is gone, so "as the room ends" means within a moment of it.
 */
export function toastTime(msSinceLeftRoom: number | null): number {
  return msSinceLeftRoom !== null && msSinceLeftRoom >= 0 && msSinceLeftRoom < 1000
    ? TOAST_THROWN_OUT_MS
    : TOAST_MS;
}

/** 'https://host/path?r=CODE' → ['https://', 'host/path?r=CODE']; no scheme → ['', text]. */
export function splitLink(url: string): [scheme: string, rest: string] {
  const match = /^[a-z][a-z0-9+.-]*:\/\//i.exec(url);
  return match ? [match[0], url.slice(match[0].length)] : ['', url];
}
