import { describe, expect, it } from 'vitest';
import {
  TOAST_MS,
  TOAST_THROWN_OUT_MS,
  guestWaitingText,
  howToIsDue,
  leftRoom,
  splitLink,
  toastIsAlert,
  toastTime,
  toastToShow,
} from '@/ui/components/moments';

const view = (patch: Partial<Parameters<typeof howToIsDue>[0]> = {}): Parameters<typeof howToIsDue>[0] => ({
  screen: 'lobby',
  overlay: 'none',
  canControl: true,
  settings: { seenHowTo: false },
  ...patch,
});

describe('the first-run how-to card', () => {
  it('does not cover the Share button of a host who has just opened a room', () => {
    expect(howToIsDue(view(), false)).toBe(false);
  });
  it('comes up for the host once the link has gone out', () => {
    expect(howToIsDue(view(), true)).toBe(true);
  });
  it('comes up at once for a guest, who can only wait, and on the solo setup screen', () => {
    expect(howToIsDue(view({ canControl: false }), false)).toBe(true);
    expect(howToIsDue(view({ screen: 'setup' }), false)).toBe(true);
  });
  it('never shows twice, never over another overlay, never on other screens', () => {
    expect(howToIsDue(view({ settings: { seenHowTo: true } }), true)).toBe(false);
    expect(howToIsDue(view({ overlay: 'settings' }), true)).toBe(false);
    for (const screen of ['home', 'join', 'loading', 'race', 'results', 'draft', 'podium'] as const) {
      expect(howToIsDue(view({ screen, canControl: false }), true)).toBe(false);
    }
  });
});

describe('messages from the game', () => {
  it('are flashed once, however often the state changes while they stay in it', () => {
    expect(toastToShow(null, 'Link copied')).toBe('Link copied');
    expect(toastToShow('Link copied', 'Link copied')).toBe(null);
    expect(toastToShow('Link copied', null)).toBe(null);
  });
  it('show again after they were cleared, and when the text changes', () => {
    expect(toastToShow(null, 'Link copied')).toBe('Link copied');
    expect(toastToShow('Link copied', 'The host left, so the race is over.')).toBe(
      'The host left, so the race is over.',
    );
  });
});

describe('a message that explains why the room is gone', () => {
  it('stays up much longer than an ordinary one', () => {
    expect(toastIsAlert(0)).toBe(true);
    expect(toastIsAlert(40)).toBe(true);
    expect(toastTime('The host left.', true)).toBe(TOAST_THROWN_OUT_MS);
    expect(TOAST_THROWN_OUT_MS).toBeGreaterThanOrEqual(2 * TOAST_MS);
  });
  it('is an ordinary message when no room has just ended', () => {
    expect(toastIsAlert(null)).toBe(false);
    expect(toastIsAlert(5000)).toBe(false);
    expect(toastTime('Link copied', false)).toBe(TOAST_MS);
  });
  it('a long ordinary message (a new host, a race called off) stays long enough to be read', () => {
    const handover =
      'You are hosting now. The race was called off because the host left. ' +
      'The cup standings are kept: Start runs this race again.';
    expect(toastTime(handover, false)).toBeGreaterThanOrEqual(7000);
    expect(toastTime(handover.repeat(5), false)).toBe(TOAST_THROWN_OUT_MS);
  });
  it('counts only a host or a guest losing the room, not the end of a solo game', () => {
    expect(leftRoom('guest', null)).toBe(true);
    expect(leftRoom('host', null)).toBe(true);
    expect(leftRoom('solo', null)).toBe(false);
    expect(leftRoom('guest', 'guest')).toBe(false);
    expect(leftRoom(null, null)).toBe(false);
    expect(leftRoom(null, 'host')).toBe(false);
  });
});

describe('a guest waiting in the lobby', () => {
  it('is told when a race is already under way', () => {
    expect(guestWaitingText('lobby')).toMatch(/Waiting for the host/);
    for (const phase of ['loading', 'racing', 'results', 'draft', 'podium'] as const) {
      expect(guestWaitingText(phase)).toMatch(/next one/);
    }
  });
});

describe('the link on show in the lobby', () => {
  it('is split after the scheme, and the two parts always add up to the whole link', () => {
    const url = 'https://someone.github.io/racing/?r=B6KPT';
    expect(splitLink(url)).toEqual(['https://', 'someone.github.io/racing/?r=B6KPT']);
    expect(splitLink('http://127.0.0.1:5173/?r=ABCDE').join('')).toBe('http://127.0.0.1:5173/?r=ABCDE');
    expect(splitLink('no-scheme/?r=ABCDE')).toEqual(['', 'no-scheme/?r=ABCDE']);
    expect(splitLink('')).toEqual(['', '']);
  });
});
