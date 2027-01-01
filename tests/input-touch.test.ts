import { describe, expect, it } from 'vitest';
import { TILT_FULL_LOCK, TiltEstimator, rollFromGravity, tiltSteer, toScreenAxes } from '@/input/tilt';
import {
  EDGE_MARGIN,
  SLIDER_RANGE,
  TouchState,
  clampSliderOrigin,
  inRect,
  sliderSteer,
  steerZone,
} from '@/input/touch-state';

const G = 9.81;
const deg = (d: number): number => (d * Math.PI) / 180;

/**
 * Gravity reading (standard convention: the reaction to gravity, in device axes) for a phone whose
 * screen shows at `angle`, held at `pitch` (0 = flat and face-up, 90 = upright) and rolled by
 * `roll` degrees (positive = the screen's right side dips).
 */
function reading(angle: number, pitchDeg: number, rollDeg: number): [number, number, number] {
  // In screen axes: "up" has no left-right part when level; rolling tips it towards screen-left.
  const sx = -G * Math.sin(deg(rollDeg));
  const rest = G * Math.cos(deg(rollDeg));
  const sy = rest * Math.sin(deg(pitchDeg));
  const z = rest * Math.cos(deg(pitchDeg));
  // Screen axes back to device axes: the inverse of the rotation in toScreenAxes.
  const a = deg(angle);
  return [sx * Math.cos(a) + sy * Math.sin(a), -sx * Math.sin(a) + sy * Math.cos(a), z];
}

describe('tilt maths', () => {
  it('turns device axes into screen axes for each screen orientation', () => {
    const out: [number, number] = [0, 0];
    expect(toScreenAxes(1, 2, 0, out)).toEqual([1, 2]);
    // Landscape with the device turned a quarter turn: device x points up the screen.
    toScreenAxes(5, 0, 90, out);
    expect(out[0]).toBeCloseTo(0);
    expect(out[1]).toBeCloseTo(5);
    toScreenAxes(0, 5, 270, out);
    expect(out[0]).toBeCloseTo(5);
    expect(out[1]).toBeCloseTo(0);
  });

  it('reads the same roll in every orientation, upright or nearly flat', () => {
    for (const angle of [0, 90, 180, 270]) {
      for (const pitch of [15, 45, 80, 100]) {
        for (const roll of [-30, -10, 0, 10, 30]) {
          const [x, y, z] = reading(angle, pitch, roll);
          expect(rollFromGravity(x, y, z, angle)).toBeCloseTo(deg(roll), 6);
        }
      }
    }
  });

  it('is zero for an empty reading and flips with the sign convention', () => {
    expect(rollFromGravity(0, 0, 0, 0)).toBe(0);
    const [x, y, z] = reading(90, 60, 20);
    expect(rollFromGravity(-x, -y, -z, 90, -1)).toBeCloseTo(deg(20), 6);
  });

  it('has a dead zone around level and full lock at about 25 degrees', () => {
    expect(tiltSteer(0)).toBe(0);
    expect(tiltSteer(deg(2))).toBe(0);
    expect(tiltSteer(deg(-2))).toBe(0);
    expect(tiltSteer(TILT_FULL_LOCK)).toBe(1);
    expect(tiltSteer(-1)).toBe(-1);
    expect(tiltSteer(deg(12))).toBeGreaterThan(0.3);
    expect(tiltSteer(deg(12))).toBeLessThan(0.6);
  });

  it('steers right when the right side dips, under either sign convention', () => {
    for (const flip of [1, -1]) {
      const tilt = new TiltEstimator();
      const [x, y, z] = reading(90, 55, 20);
      expect(tilt.active).toBe(false);
      for (let i = 0; i < 30; i++) tilt.update(x * flip, y * flip, z * flip, 90, 1 / 60);
      expect(tilt.active).toBe(true);
      expect(tilt.steer).toBeGreaterThan(0.6);
      const [lx, ly, lz] = reading(90, 55, -20);
      for (let i = 0; i < 30; i++) tilt.update(lx * flip, ly * flip, lz * flip, 90, 1 / 60);
      expect(tilt.steer).toBeLessThan(-0.6);
    }
  });

  it('smooths a noisy reading and ignores broken ones', () => {
    const tilt = new TiltEstimator();
    const level = reading(0, 60, 0);
    tilt.update(...level, 0, 1 / 60);
    const jolt = reading(0, 60, 30);
    tilt.update(...jolt, 0, 1 / 60);
    expect(tilt.steer).toBeLessThan(0.5); // one frame of a 30 degree spike is not full lock
    const before = tilt.steer;
    expect(tilt.update(NaN, 0, 0, 0, 1 / 60)).toBe(before);
    tilt.reset();
    expect(tilt.steer).toBe(0);
    expect(tilt.active).toBe(false);
  });
});

describe('steering slider', () => {
  it('maps thumb travel to steering with a dead zone and a clamp', () => {
    expect(sliderSteer(0)).toBe(0);
    expect(sliderSteer(3)).toBe(0);
    expect(sliderSteer(SLIDER_RANGE)).toBe(1);
    expect(sliderSteer(-SLIDER_RANGE * 3)).toBe(-1);
    expect(sliderSteer(SLIDER_RANGE / 2)).toBeGreaterThan(0.35);
    expect(sliderSteer(SLIDER_RANGE / 2)).toBeLessThan(0.5);
    expect(sliderSteer(-20)).toBeCloseTo(-sliderSteer(20), 10);
  });

  it('keeps the whole slider inside the zone and off the screen edge', () => {
    expect(clampSliderOrigin(5, 0, 375)).toBe(EDGE_MARGIN + SLIDER_RANGE);
    expect(clampSliderOrigin(370, 0, 375)).toBe(375 - SLIDER_RANGE);
    expect(clampSliderOrigin(200, 0, 375)).toBe(200);
    expect(clampSliderOrigin(10, 0, 100)).toBe(50); // a zone too narrow for the slider: centre it
  });

  it('puts the steering zone on the left, below the top row of the HUD', () => {
    const wide = steerZone(750, 340);
    expect(wide.left).toBe(0);
    expect(wide.width).toBe(375);
    expect(wide.top).toBeGreaterThanOrEqual(90);
    expect(wide.top + wide.height).toBe(340);
    expect(inRect(wide, 100, 300)).toBe(true);
    expect(inRect(wide, 100, 40)).toBe(false);
    expect(inRect(wide, 500, 300)).toBe(false);

    const tall = steerZone(390, 664);
    expect(tall.top).toBeGreaterThan(664 * 0.4);
    expect(inRect(tall, 80, 600)).toBe(true);
    expect(inRect(tall, 80, 200)).toBe(false);
    expect(inRect(tall, 300, 600)).toBe(false);
  });
});

describe('touch state', () => {
  it('steers from where the thumb landed', () => {
    const touch = new TouchState();
    touch.press(1, 'steer', 200);
    expect(touch.sliderActive).toBe(true);
    expect(touch.steer()).toBe(0);
    touch.move(1, 200 + SLIDER_RANGE);
    expect(touch.steer()).toBe(1);
    touch.move(1, 200 - SLIDER_RANGE / 2);
    expect(touch.steer()).toBeLessThan(-0.35);
  });

  it('drags the slider along past full lock so that turning back is immediate', () => {
    const touch = new TouchState();
    touch.press(1, 'steer', 200);
    touch.move(1, 200 + SLIDER_RANGE * 2);
    expect(touch.steer()).toBe(1);
    expect(touch.sliderOrigin).toBe(200 + SLIDER_RANGE);
    touch.move(1, 200 + SLIDER_RANGE);
    expect(touch.steer()).toBe(0);
    touch.move(1, 200);
    expect(touch.steer()).toBe(-1);
  });

  it('tracks each finger separately', () => {
    const touch = new TouchState();
    touch.press(1, 'steer', 100);
    touch.move(1, 100 + SLIDER_RANGE);
    touch.press(2, 'drift');
    touch.press(3, 'item');
    expect(touch.isDown('drift')).toBe(true);
    expect(touch.isDown('item')).toBe(true);
    expect(touch.release(3)).toBe('item');
    expect(touch.isDown('item')).toBe(false);
    expect(touch.isDown('drift')).toBe(true);
    expect(touch.steer()).toBe(1);
    // Lifting the steering thumb centres the steering and leaves Drift held.
    expect(touch.release(1)).toBe('steer');
    expect(touch.steer()).toBe(0);
    expect(touch.sliderActive).toBe(false);
    expect(touch.isDown('drift')).toBe(true);
  });

  it('gives the slider to one thumb only, and ignores moves from other fingers', () => {
    const touch = new TouchState();
    expect(touch.press(1, 'steer', 100)).toBe(true);
    expect(touch.press(2, 'steer', 300)).toBe(false);
    touch.move(2, 400);
    expect(touch.steer()).toBe(0);
    touch.release(2);
    expect(touch.sliderActive).toBe(true);
  });

  it('keeps a button held while any finger is still on it', () => {
    const touch = new TouchState();
    touch.press(1, 'brake');
    touch.press(2, 'brake');
    touch.release(1);
    expect(touch.isDown('brake')).toBe(true);
    touch.release(2);
    expect(touch.isDown('brake')).toBe(false);
    expect(touch.release(2)).toBeUndefined();
  });

  it('steers with the arrow buttons when no thumb is on the slider', () => {
    const touch = new TouchState();
    touch.press(1, 'left');
    expect(touch.steer()).toBe(-1);
    touch.press(2, 'right');
    expect(touch.steer()).toBe(0);
    touch.release(1);
    expect(touch.steer()).toBe(1);
    touch.releaseAll();
    expect(touch.steer()).toBe(0);
  });
});
