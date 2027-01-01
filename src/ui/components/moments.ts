/**
 * Small pure decisions about WHEN the UI says something: kept apart from the DOM so they can be
 * tested in Node.
 */
import type { AppState, Screen, Settings } from '@/core/app';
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
/** Reading time of a longer message: a quick glance per letter, for someone who was looking elsewhere. */
const TOAST_MS_PER_LETTER = 60;

/** True when this change of state is a room ending under the player or being left. */
export function leftRoom(previousMode: AppState['mode'], mode: AppState['mode']): boolean {
  return (previousMode === 'host' || previousMode === 'guest') && mode === null;
}

/**
 * True when a message from the game arrives as a room ends under the player (the host left, the
 * host removed them, the connection dropped): it explains why they are suddenly on the home screen.
 * The game sends it just after the room is gone, so "as the room ends" means within a moment of it.
 */
export function toastIsAlert(msSinceLeftRoom: number | null): boolean {
  return msSinceLeftRoom !== null && msSinceLeftRoom >= 0 && msSinceLeftRoom < 1000;
}

/**
 * How long a message from the game stays up: an alert has to survive a glance away from the phone;
 * any other message stays long enough to be read ("You are hosting now. The race was called off…").
 */
export function toastTime(message: string, alert: boolean): number {
  if (alert) return TOAST_THROWN_OUT_MS;
  return Math.min(TOAST_THROWN_OUT_MS, Math.max(TOAST_MS, message.length * TOAST_MS_PER_LETTER));
}

/** 'https://host/path?r=CODE' → ['https://', 'host/path?r=CODE']; no scheme → ['', text]. */
export function splitLink(url: string): [scheme: string, rest: string] {
  const match = /^[a-z][a-z0-9+.-]*:\/\//i.exec(url);
  return match ? [match[0], url.slice(match[0].length)] : ['', url];
}

/**
 * How long the results take no key press and no tap after a race. The race ends on the very tick
 * the last human crosses the line, and the keys and thumbs that were driving (Enter and Space are
 * Use item and Drift) would otherwise press "Race again" or start the upgrade draft for everyone
 * before the table has been seen.
 */
export const AFTER_RACE_HOLD_MS = 1200;

/**
 * True when this change of screen is a race ending under the player. Leaving a race by choice
 * (Quit in the pause menu) is not: the player pressed a button and expects the next press to count.
 */
export function cameFromRace(previous: Screen, next: Screen): boolean {
  return previous === 'race' && (next === 'results' || next === 'draft' || next === 'podium');
}

/**
 * True when the hold is over: the time is up AND no key that presses a button (Enter, Space) is
 * still down from the race (letting go of a held Space must not click whatever has the focus).
 */
export function holdIsOver(msSinceShown: number, pressKeysHeld: number): boolean {
  if (msSinceShown < AFTER_RACE_HOLD_MS) return false;
  // A key-up that never arrives (the key was let go in another window) must not lock the screen.
  return pressKeysHeld <= 0 || msSinceShown >= AFTER_RACE_HOLD_MS * 4;
}

/** How this player drives right now, as far as the how-to card needs to know. */
export interface HowToDevice {
  isTouch: boolean;
  touchScheme: Settings['touchScheme'];
  autoAccel: Settings['autoAccel'];
  /** A game controller is plugged in (and the device is not a touch one). */
  gamepad: boolean;
}

export interface HowToText {
  steer: string;
  drift: string;
  items: string;
  /** One more line under the three cards: the flying start, and the keys nobody guesses. */
  tip: string;
}

/**
 * The one line under the "Steering help" switch, in Settings and on the how-to card. It speaks to
 * beginners: it is they who finish last without it, above all on a phone.
 */
export const STEER_HELP_HINT = 'New here? This keeps you on the road';

const SPARKS = 'Sparks go blue, yellow, then pink. Let go for a boost!';

/**
 * The words of the how-to card for the controls that are really in use: the keys, the controller's
 * buttons, or the touch scheme chosen in Settings (and a GO button when auto-accelerate is off).
 * The names match src/input (keyboard.ts, gamepad.ts, touch.ts) and design section 18.2.
 */
export function howToText(device: HowToDevice): HowToText {
  if (device.isTouch) {
    const selfDriving = device.autoAccel !== 'off';
    const go = selfDriving ? 'Your kart speeds up by itself.' : 'Hold GO to drive.';
    const steer =
      device.touchScheme === 'buttons'
        ? `Steer with the two arrow buttons. ${go}`
        : device.touchScheme === 'tilt'
          ? `Tilt your phone like a steering wheel. ${go}`
          : `Slide your left thumb to steer. ${go}`;
    return {
      steer,
      drift: `Hold DRIFT in a corner. ${SPARKS}`,
      items: 'Drive through a glowing box, then tap ITEM to use what you got.',
      tip: `Flying start: tap ${selfDriving ? 'DRIFT' : 'GO'} just as the countdown hits GO. Too early and you stall!`,
    };
  }
  if (device.gamepad) {
    return {
      steer: 'Steer with the stick or d-pad. Go with A or RT, brake with B or LT.',
      drift: `Hold RB or X in a corner. ${SPARKS}`,
      items: 'Drive through a glowing box, then press LB or Y to use what you got.',
      tip: 'Flying start: press A just as the countdown hits GO. Too early and you stall! Start pauses.',
    };
  }
  const selfDriving = device.autoAccel === 'on';
  return {
    steer: selfDriving
      ? 'Steer with ← → or A D. Your kart speeds up by itself; brake with ↓ or S.'
      : 'Steer with ← → or A D. Go with ↑ or W, brake with ↓ or S.',
    drift: `Hold Shift or Space in a corner. ${SPARKS}`,
    items: 'Drive through a glowing box, then press E or Enter to use what you got.',
    tip: `Flying start: press ${selfDriving ? 'Space' : '↑'} just as the countdown hits GO. Too early and you stall! Esc pauses, Q looks back.`,
  };
}

/** The two upgrades that are switches: a second copy adds nothing (src/sim/mods.ts). */
const ONE_IS_ENOUGH: readonly string[] = ['launchControl', 'spareShield'];

/**
 * What a draft card means to a picker who already owns `owned`: 'new', 'more' (a second copy
 * stacks) or 'wasted' (a second copy does nothing, so the card is not offered to them).
 */
export function draftCardWorth(upgrade: string, owned: readonly string[]): 'new' | 'more' | 'wasted' {
  if (!owned.includes(upgrade)) return 'new';
  return ONE_IS_ENOUGH.includes(upgrade) ? 'wasted' : 'more';
}

export const TURN_HINT = 'Turn your phone sideways for a wider view';

/**
 * True when the "turn sideways" hint should show: once per device, as a race begins on a touch
 * device that is held upright. Nothing is blocked; racing upright is fine.
 */
export function turnHintIsDue(
  previous: Screen,
  next: Screen,
  device: { isTouch: boolean; upright: boolean; seen: boolean },
): boolean {
  return next === 'race' && previous !== 'race' && device.isTouch && device.upright && !device.seen;
}
