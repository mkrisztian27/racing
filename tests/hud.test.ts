import { describe, expect, it } from 'vitest';
import { ITEMS } from '@/core/catalog';
import { itemIconSvg } from '@/core/item-icons';
import { Item, ROLLABLE_ITEMS } from '@/core/types';
import {
  Feed,
  formatTime,
  isNewBest,
  lapText,
  meterPercent,
  ordinal,
  ordinalSuffix,
  speedText,
  warningStep,
} from '@/ui/hud/format';
import { fitOutline, dotsKey } from '@/ui/hud/minimap-math';

describe('ordinals', () => {
  it('handles the first eight places', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '5th',
      '6th',
      '7th',
      '8th',
    ]);
  });

  it('handles the teens and beyond', () => {
    expect(ordinal(11)).toBe('11th');
    expect(ordinal(12)).toBe('12th');
    expect(ordinal(13)).toBe('13th');
    expect(ordinal(21)).toBe('21st');
    expect(ordinal(22)).toBe('22nd');
    expect(ordinal(103)).toBe('103rd');
    expect(ordinal(111)).toBe('111th');
    expect(ordinalSuffix(0)).toBe('th');
  });
});

describe('times', () => {
  it('formats minutes, seconds and hundredths', () => {
    expect(formatTime(0)).toBe('0:00.00');
    expect(formatTime(5.5)).toBe('0:05.50');
    expect(formatTime(59.99)).toBe('0:59.99');
    expect(formatTime(60)).toBe('1:00.00');
    expect(formatTime(83.456)).toBe('1:23.45');
    expect(formatTime(600.01)).toBe('10:00.01');
  });

  it('truncates instead of rounding up, and survives float error', () => {
    expect(formatTime(59.999)).toBe('0:59.99');
    expect(formatTime(0.29)).toBe('0:00.29'); // 0.29 * 100 is 28.999999999999996
    expect(formatTime(1.15)).toBe('0:01.15');
  });

  it('shows a blank clock for anything that is not a time', () => {
    expect(formatTime(-1)).toBe('-:--.--');
    expect(formatTime(NaN)).toBe('-:--.--');
    expect(formatTime(Infinity)).toBe('-:--.--');
  });

  it('spots a new best lap, but not on the first lap', () => {
    expect(isNewBest(40, 41)).toBe(true);
    expect(isNewBest(41, 40)).toBe(false);
    expect(isNewBest(40, 0)).toBe(false);
    expect(isNewBest(40, -1)).toBe(false);
    expect(isNewBest(0, 40)).toBe(false);
  });
});

describe('lap, speed and warning', () => {
  it('keeps the lap counter inside 1..laps', () => {
    expect(lapText(0, 3)).toBe('1/3');
    expect(lapText(2, 3)).toBe('2/3');
    expect(lapText(4, 3)).toBe('3/3');
    expect(lapText(1, 0)).toBe('1/1');
  });

  it('shows speed in km/h', () => {
    expect(speedText(0)).toBe('0');
    expect(speedText(29)).toBe('104');
    expect(speedText(-3)).toBe('0');
    expect(speedText(NaN)).toBe('0');
  });

  it('fills the meter to 80% at top speed and to the end when boosting past it', () => {
    expect(meterPercent(0, 29)).toBe(0);
    expect(meterPercent(29, 29)).toBe(80);
    expect(meterPercent(29 * 1.25, 29)).toBe(100);
    expect(meterPercent(100, 29)).toBe(100);
    expect(meterPercent(-5, 29)).toBe(0);
    expect(meterPercent(10, 0)).toBe(0);
  });

  it('turns the warning level into five steps', () => {
    expect(warningStep(0)).toBe(0);
    expect(warningStep(0.19)).toBe(0);
    expect(warningStep(0.5)).toBe(2);
    expect(warningStep(0.99)).toBe(4);
    expect(warningStep(1)).toBe(4);
    expect(warningStep(7)).toBe(4);
    expect(warningStep(-1)).toBe(0);
    expect(warningStep(NaN)).toBe(0);
  });
});

describe('message feed', () => {
  it('keeps the newest three lines, oldest first', () => {
    const feed = new Feed(3, 5);
    for (const text of ['a', 'b', 'c', 'd']) feed.push(text, 0);
    expect(feed.current().map((line) => line.text)).toEqual(['b', 'c', 'd']);
  });

  it('drops lines when their time is up', () => {
    const feed = new Feed(3, 5);
    feed.push('a', 0);
    feed.push('b', 2);
    expect(feed.expire(4.9)).toBe(false);
    expect(feed.expire(5)).toBe(true);
    expect(feed.current().map((line) => line.text)).toEqual(['b']);
    expect(feed.expire(7.1)).toBe(true);
    expect(feed.current()).toEqual([]);
    expect(feed.expire(100)).toBe(false);
  });

  it('gives every line its own id', () => {
    const feed = new Feed();
    const a = feed.push('same', 0);
    const b = feed.push('same', 0);
    expect(a).not.toBe(b);
    feed.clear();
    expect(feed.current()).toEqual([]);
  });
});

describe('item icons', () => {
  it('has a distinct icon for each of the nine items and none for an empty slot', () => {
    expect(ROLLABLE_ITEMS).toHaveLength(9);
    const icons = ROLLABLE_ITEMS.map(itemIconSvg);
    for (const icon of icons) {
      expect(icon.startsWith('<svg viewBox="0 0 48 48"')).toBe(true);
      expect(icon.endsWith('</svg>')).toBe(true);
      expect(icon).not.toMatch(/<script|href|on\w+=/i);
    }
    expect(new Set(icons).size).toBe(9);
    expect(itemIconSvg(Item.None)).toBe('');
  });

  it('draws each icon in its item colour', () => {
    for (const item of ROLLABLE_ITEMS) {
      if (item === Item.TripleTurbo) continue; // three cells shaded from the Turbo colour to its own
      expect(itemIconSvg(item)).toContain(ITEMS[item].color);
    }
    expect(itemIconSvg(Item.TripleTurbo)).toContain(ITEMS[Item.TripleTurbo].color);
  });
});

describe('minimap maths', () => {
  it('fits the outlines into the canvas with a margin, keeping the aspect', () => {
    // A track twice as wide as tall, in the [0,1] space.
    const outline = new Float32Array([0, 0.25, 1, 0.25, 1, 0.75, 0, 0.75]);
    const fit = fitOutline([outline], 100, 10);
    const x = (v: number): number => fit.offsetX + v * fit.scale;
    const y = (v: number): number => fit.offsetY + v * fit.scale;
    expect(x(0)).toBeCloseTo(10);
    expect(x(1)).toBeCloseTo(90);
    expect(fit.scale).toBeCloseTo(80);
    // Centred vertically: 40 px tall in a 100 px canvas.
    expect(y(0.25)).toBeCloseTo(30);
    expect(y(0.75)).toBeCloseTo(70);
  });

  it('copes with no outline at all', () => {
    const fit = fitOutline([], 100, 10);
    expect(fit.scale).toBeCloseTo(80);
    expect(Number.isFinite(fit.offsetX)).toBe(true);
  });

  it('only asks for a redraw when a dot moved by a visible amount', () => {
    const dot = { x: 0.5, y: 0.5, seat: 0, me: true, human: true };
    const a = dotsKey([dot], 100);
    expect(dotsKey([{ ...dot, x: 0.5004 }], 100)).toBe(a);
    expect(dotsKey([{ ...dot, x: 0.52 }], 100)).not.toBe(a);
    expect(dotsKey([{ ...dot, seat: 1 }], 100)).not.toBe(a);
    expect(dotsKey([], 100)).not.toBe(a);
  });
});
