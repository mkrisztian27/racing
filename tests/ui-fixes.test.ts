/** Decisions of the menus that a player would notice when they go wrong (src/ui/components/moments.ts). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error Node's typings are not installed (see vite.config.ts); the tests do run in Node.
import { readFileSync, readdirSync } from 'node:fs';
import { keyAction } from '@/input/keyboard';
import { PAD, neutralPad, readPad } from '@/input/gamepad';
import { buildMods } from '@/sim/mods';
import {
  AFTER_RACE_HOLD_MS,
  cameFromRace,
  draftCardWorth,
  holdIsOver,
  howToText,
  STEER_HELP_HINT,
  turnHintIsDue,
} from '@/ui/components/moments';
import { defaultSettings } from '@/game/settings';
import { UPGRADE_IDS } from '@/core/types';

describe('the screen after a race', () => {
  it('holds back presses only when it follows a race', () => {
    expect(cameFromRace('race', 'results')).toBe(true);
    expect(cameFromRace('race', 'podium')).toBe(true);
    // Quitting from the pause menu is the player's own press: nothing is held back after it.
    expect(cameFromRace('race', 'setup')).toBe(false);
    expect(cameFromRace('race', 'home')).toBe(false);
    expect(cameFromRace('results', 'draft')).toBe(false);
    expect(cameFromRace('lobby', 'results')).toBe(false);
    expect(cameFromRace('race', 'race')).toBe(false);
  });
  it('takes no press for a moment, and not while Enter or Space from the race is still down', () => {
    expect(AFTER_RACE_HOLD_MS).toBeGreaterThanOrEqual(1000);
    expect(holdIsOver(0, 0)).toBe(false);
    expect(holdIsOver(AFTER_RACE_HOLD_MS - 1, 0)).toBe(false);
    expect(holdIsOver(AFTER_RACE_HOLD_MS, 0)).toBe(true);
    expect(holdIsOver(AFTER_RACE_HOLD_MS + 500, 1)).toBe(false);
  });
  it('never locks for good when a key-up got lost', () => {
    expect(holdIsOver(AFTER_RACE_HOLD_MS * 4, 2)).toBe(true);
  });
});

describe('the how-to card', () => {
  const keys = howToText({ isTouch: false, touchScheme: 'pad', autoAccel: 'auto', gamepad: false });
  const pad = howToText({ isTouch: false, touchScheme: 'pad', autoAccel: 'auto', gamepad: true });
  const touch = (touchScheme: 'pad' | 'buttons' | 'tilt', autoAccel: 'auto' | 'on' | 'off') =>
    howToText({ isTouch: true, touchScheme, autoAccel, gamepad: false });

  it('names the keys the keyboard really reads', () => {
    expect(keys.steer).toMatch(/← → or A D/);
    expect(keys.steer).toMatch(/↑ or W/);
    expect(keys.steer).toMatch(/↓ or S/);
    expect(keys.drift).toMatch(/Shift or Space/);
    expect(keys.items).toMatch(/E or Enter/);
    expect(keys.tip).toMatch(/Esc pauses, Q looks back/);
    const bound: [string, string][] = [
      ['ArrowLeft', 'left'],
      ['KeyA', 'left'],
      ['ArrowRight', 'right'],
      ['KeyD', 'right'],
      ['ArrowUp', 'accel'],
      ['KeyW', 'accel'],
      ['ArrowDown', 'brake'],
      ['KeyS', 'brake'],
      ['ShiftLeft', 'drift'],
      ['Space', 'drift'],
      ['KeyE', 'item'],
      ['Enter', 'item'],
      ['KeyQ', 'lookBack'],
      ['Escape', 'pause'],
    ];
    for (const [code, action] of bound) expect(keyAction(code, '')).toBe(action);
  });
  it('names the buttons a controller really uses', () => {
    expect(pad.steer).toMatch(/stick or d-pad/);
    expect(pad.steer).toMatch(/A or RT/);
    expect(pad.steer).toMatch(/B or LT/);
    expect(pad.drift).toMatch(/RB or X/);
    expect(pad.items).toMatch(/LB or Y/);
    expect(pad.tip).toMatch(/Start pauses/);
    const press = (...on: number[]) => ({
      axes: [0, 0],
      buttons: Array.from({ length: 16 }, (_, i) => ({
        pressed: on.includes(i),
        value: on.includes(i) ? 1 : 0,
      })),
    });
    expect(readPad(press(PAD.A), neutralPad()).throttle).toBe(1);
    expect(readPad(press(PAD.RT), neutralPad()).throttle).toBe(1);
    expect(readPad(press(PAD.B), neutralPad()).brake).toBe(1);
    expect(readPad(press(PAD.LT), neutralPad()).brake).toBe(1);
    expect(readPad(press(PAD.RB), neutralPad()).drift).toBe(true);
    expect(readPad(press(PAD.X), neutralPad()).drift).toBe(true);
    expect(readPad(press(PAD.LB), neutralPad()).item).toBe(true);
    expect(readPad(press(PAD.Y), neutralPad()).item).toBe(true);
    expect(readPad(press(PAD.START), neutralPad()).pause).toBe(true);
  });
  it('follows the touch scheme and auto-accelerate chosen in Settings', () => {
    expect(touch('pad', 'auto').steer).toMatch(/left thumb.*speeds up by itself/);
    expect(touch('buttons', 'auto').steer).toMatch(/arrow buttons.*speeds up by itself/);
    expect(touch('tilt', 'on').steer).toMatch(/Tilt your phone/);
    expect(touch('buttons', 'off').steer).toMatch(/arrow buttons.*Hold GO/);
    expect(touch('buttons', 'off').steer).not.toMatch(/by itself|left thumb/);
    expect(touch('pad', 'auto').items).toMatch(/tap ITEM/);
    expect(touch('pad', 'auto').drift).toMatch(/Hold DRIFT/);
  });
  it('explains the flying start with the control that gives it', () => {
    expect(keys.tip).toMatch(/press ↑ just as the countdown hits GO/);
    expect(touch('pad', 'auto').tip).toMatch(/tap DRIFT just as/);
    expect(touch('pad', 'off').tip).toMatch(/tap GO just as/);
    for (const text of [keys, pad, touch('pad', 'auto')]) expect(text.tip).toMatch(/Too early and you stall/);
  });
  it('can be read in ten seconds', () => {
    for (const text of [keys, pad, touch('pad', 'auto'), touch('tilt', 'off')]) {
      const words = [text.steer, text.drift, text.items, text.tip].join(' ').split(/\s+/).length;
      expect(words).toBeLessThanOrEqual(75);
    }
  });
});

describe('Steering help', () => {
  it('says in one short line what it does, the same in Settings and on the how-to card', () => {
    expect(STEER_HELP_HINT).toBe('New here? This keeps you on the road');
    // The how-to card is read in ten seconds: the switch adds a name and one line, no more.
    expect(STEER_HELP_HINT.split(/\s+/).length).toBeLessThanOrEqual(8);
    const source = (file: string): string => {
      const { pathname } = new URL(`../src/ui/screens/${file}`, import.meta.url);
      return readFileSync(decodeURIComponent(pathname), 'utf8');
    };
    for (const file of ['settings.ts', 'howto.ts']) {
      expect(source(file), file).toMatch(
        /toggle\('Steering help', \(on\) => [\w.]+\(\{ steerAssist: on \}\)\)/,
      );
      expect(source(file), file).toMatch(/STEER_HELP_HINT/);
      expect(source(file), file).toMatch(/help\.set\((state\.settings|s)\.steerAssist\)/);
    }
  });
  it('is off until the player asks for it', () => {
    expect(defaultSettings(() => 0).steerAssist).toBe(false);
    expect(defaultSettings(() => 0.99, true).steerAssist).toBe(false);
  });
});

describe('a draft card the player already owns', () => {
  it('is wasted exactly when a second copy changes nothing in the simulation', () => {
    for (const id of UPGRADE_IDS) {
      const once = JSON.stringify(buildMods('pix', [id]));
      const twice = JSON.stringify(buildMods('pix', [id, id]));
      expect(draftCardWorth(id, [id]), id).toBe(once === twice ? 'wasted' : 'more');
      expect(draftCardWorth(id, []), id).toBe('new');
    }
    expect(draftCardWorth('launchControl', ['launchControl'])).toBe('wasted');
    expect(draftCardWorth('spareShield', ['magnet', 'spareShield'])).toBe('wasted');
  });
});

describe('the "turn sideways" hint', () => {
  const upright = { isTouch: true, upright: true, seen: false };
  it('shows once, as a race begins on an upright phone', () => {
    expect(turnHintIsDue('loading', 'race', upright)).toBe(true);
    expect(turnHintIsDue('loading', 'race', { ...upright, seen: true })).toBe(false);
    expect(turnHintIsDue('loading', 'race', { ...upright, upright: false })).toBe(false);
    expect(turnHintIsDue('loading', 'race', { ...upright, isTouch: false })).toBe(false);
    expect(turnHintIsDue('race', 'race', upright)).toBe(false);
    expect(turnHintIsDue('home', 'lobby', upright)).toBe(false);
  });
});

describe('the size regimes in the style sheets', () => {
  const dir = new URL('../src/ui/styles/', import.meta.url);
  const names = (readdirSync(dir) as string[]).filter((name) => name.endsWith('.css'));
  const css = names.map((name) => readFileSync(new URL(name, dir), 'utf8') as string).join('\n');

  it('never switch to the side-by-side layouts on height alone', () => {
    // A narrow window that is also short (a small phone under browser bars, a split screen) must
    // not get layouts made for a phone held sideways.
    const queries = css.match(/@media[^{]+/g) ?? [];
    expect(queries.length).toBeGreaterThan(20);
    for (const query of queries) {
      for (const part of query.replace('@media', '').split(',')) {
        if (/max-height:\s*(480|599|699)px/.test(part)) expect(part, query).toMatch(/min-width:\s*\d+px/);
      }
    }
  });
  it('size nothing from 100vh without the visible height after it', () => {
    // On phones 100vh is the height with the browser bars away; this page never scrolls them away.
    const lines = css.split('\n');
    lines.forEach((line: string, i: number) => {
      if (!/\d(vh)\b/.test(line) || /dvh/.test(line) || /font-size/.test(line)) return;
      const after = lines.slice(i + 1, i + 14).join('\n');
      expect(after, `${line.trim()} has no dvh twin`).toMatch(/dvh/);
    });
  });
});
