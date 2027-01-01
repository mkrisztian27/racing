/**
 * Tilt steering maths. The browser reports gravity along the device's own axes, which stay fixed
 * to the hardware (x to the right and y to the top of the screen as held upright), so the reading
 * is first turned into screen axes using `screen.orientation.angle`.
 */

/** Tilt (radians) that gives full steering lock: about 25 degrees. */
export const TILT_FULL_LOCK = 0.44;
/** Tilt (radians) around level that steers nothing: about 2.5 degrees. */
export const TILT_DEAD_ZONE = 0.045;
/** Seconds of smoothing on the sensor reading (they are noisy at rest). */
const SMOOTHING_S = 0.06;
/** Gravity (m/s²) that must point out of the screen's face before the sign convention is trusted. */
const SIGN_CONFIDENCE = 3;

/** Gravity reading turned from device axes into screen axes (x right, y up on the screen as shown). */
export function toScreenAxes(
  gx: number,
  gy: number,
  angleDeg: number,
  out: [number, number],
): [number, number] {
  const a = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  out[0] = gx * cos - gy * sin;
  out[1] = gx * sin + gy * cos;
  return out;
}

/**
 * Roll of the screen in radians, positive when its right-hand side dips (steer right). Works both
 * held upright like a steering wheel and lying nearly flat, because it measures how far the
 * screen's left-right axis leans out of the horizontal rather than any single Euler angle (those
 * flip when the device passes through vertical).
 *
 * `sign` is +1 for browsers that report the reaction to gravity (the standard: flat and face-up
 * reads z = +9.8) and -1 for those that report gravity itself.
 */
export function rollFromGravity(gx: number, gy: number, gz: number, angleDeg: number, sign = 1): number {
  const size = Math.hypot(gx, gy, gz);
  if (!(size > 1e-6)) return 0;
  const [sx] = toScreenAxes(gx, gy, angleDeg, scratch);
  return Math.asin(Math.max(-1, Math.min(1, (-sign * sx) / size)));
}

const scratch: [number, number] = [0, 0];

/** Roll to steering: a small dead zone around level, then linear up to full lock. */
export function tiltSteer(roll: number, fullLock = TILT_FULL_LOCK, deadZone = TILT_DEAD_ZONE): number {
  const size = Math.abs(roll);
  if (size <= deadZone) return 0;
  return Math.sign(roll) * Math.min(1, (size - deadZone) / (fullLock - deadZone));
}

/** Turns a stream of gravity readings into a smoothed steering value. */
export class TiltEstimator {
  /** 0 until known. */
  private sign = 0;
  private roll = 0;
  private started = false;

  /** True once at least one usable reading has arrived. */
  get active(): boolean {
    return this.started;
  }

  get steer(): number {
    return this.started ? tiltSteer(this.roll) : 0;
  }

  reset(): void {
    this.sign = 0;
    this.roll = 0;
    this.started = false;
  }

  /**
   * Feeds one reading (m/s², device axes) taken `dt` seconds after the previous one.
   *
   * Which way the numbers point differs between browsers, and cannot be asked. It can be seen,
   * though: a player always has the screen facing them or the sky, so "up the screen" plus "out of
   * the screen" is positive under the standard convention and negative under the other.
   */
  update(gx: number, gy: number, gz: number, angleDeg: number, dt: number): number {
    if (!Number.isFinite(gx) || !Number.isFinite(gy) || !Number.isFinite(gz)) return this.steer;
    const [, sy] = toScreenAxes(gx, gy, angleDeg, scratch);
    const facing = sy + gz;
    if (Math.abs(facing) > SIGN_CONFIDENCE) this.sign = facing > 0 ? 1 : -1;
    if (this.sign === 0) return 0;
    const roll = rollFromGravity(gx, gy, gz, angleDeg, this.sign);
    const blend = this.started ? 1 - Math.exp(-Math.max(0, dt) / SMOOTHING_S) : 1;
    this.roll += (roll - this.roll) * blend;
    this.started = true;
    return this.steer;
  }
}
