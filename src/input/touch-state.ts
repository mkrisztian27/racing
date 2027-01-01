/**
 * What the fingers on the screen are doing, free of the DOM so it runs in tests. Each finger
 * (pointer id) owns at most one control from the moment it lands until it lifts or is cancelled.
 */
import { PressLatch } from './latch';

export type TouchControl = 'steer' | 'left' | 'right' | 'drift' | 'item' | 'brake' | 'accel';

/** Thumb travel (CSS px) from the slider's centre to full lock. */
export const SLIDER_RANGE = 56;
/** Fraction of the range around the centre that steers nothing, so a resting thumb drives straight. */
export const SLIDER_DEAD_ZONE = 0.1;
/** Controls keep this far (CSS px) from the screen's side edges: system gestures live there. */
export const EDGE_MARGIN = 24;

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The part of the screen where a thumb can land to steer in the "pad" scheme: the left half, below
 * the HUD's top row. Upright phones keep it to the lower part, where a thumb reaches.
 */
export function steerZone(viewWidth: number, viewHeight: number): Rect {
  const portrait = viewHeight > viewWidth;
  const top = portrait ? Math.round(viewHeight * 0.45) : Math.min(Math.round(viewHeight * 0.3), 140);
  return { left: 0, top, width: Math.round(viewWidth * 0.5), height: viewHeight - top };
}

export function inRect(rect: Rect, x: number, y: number): boolean {
  return x >= rect.left && x < rect.left + rect.width && y >= rect.top && y < rect.top + rect.height;
}

/**
 * Where the slider's centre goes for a thumb landing at `x`: under the thumb, but shifted so the
 * whole slider stays inside the zone and clear of the screen edge.
 */
export function clampSliderOrigin(
  x: number,
  zoneLeft: number,
  zoneRight: number,
  range = SLIDER_RANGE,
): number {
  const min = zoneLeft + EDGE_MARGIN + range;
  const max = zoneRight - range;
  if (max < min) return (zoneLeft + zoneRight) / 2;
  return Math.max(min, Math.min(max, x));
}

/** Thumb offset from the slider's centre to steering, -1..1. */
export function sliderSteer(offset: number, range = SLIDER_RANGE, deadZone = SLIDER_DEAD_ZONE): number {
  const t = Math.max(-1, Math.min(1, offset / range));
  const size = Math.abs(t);
  if (size <= deadZone) return 0;
  return (Math.sign(t) * (size - deadZone)) / (1 - deadZone);
}

export class TouchState {
  private readonly owners = new Map<number, TouchControl>();
  private sliderPointer: number | null = null;
  /** Item and Drift act on the press itself, so a tap shorter than a frame must still be seen. */
  private readonly taps = new PressLatch<TouchControl>();
  /** Screen x of the slider's centre and of the thumb on it. */
  sliderOrigin = 0;
  sliderX = 0;

  get sliderActive(): boolean {
    return this.sliderPointer !== null;
  }

  /**
   * A finger landed on a control. For 'steer', `x` is where the slider's centre should be (already
   * clamped by the caller). Returns false if the finger was ignored: the slider takes one thumb.
   */
  press(pointerId: number, control: TouchControl, x = 0): boolean {
    if (control === 'steer') {
      if (this.sliderPointer !== null && this.sliderPointer !== pointerId) return false;
      this.sliderPointer = pointerId;
      this.sliderOrigin = x;
      this.sliderX = x;
    }
    if (control === 'item' || control === 'drift') this.taps.press(control);
    this.owners.set(pointerId, control);
    return true;
  }

  /**
   * The thumb on the slider moved. Past full lock the slider is dragged along, so that turning
   * back takes effect at once instead of after travelling all the way back.
   */
  move(pointerId: number, x: number, range = SLIDER_RANGE): void {
    if (pointerId !== this.sliderPointer) return;
    this.sliderX = x;
    if (x - this.sliderOrigin > range) this.sliderOrigin = x - range;
    else if (this.sliderOrigin - x > range) this.sliderOrigin = x + range;
  }

  /**
   * The finger moved while it holds a steering arrow: the two arrows are one control, and the finger
   * steers the way it is now on. Returns true if that changed anything.
   */
  slide(pointerId: number, to: 'left' | 'right'): boolean {
    const control = this.owners.get(pointerId);
    if ((control !== 'left' && control !== 'right') || control === to) return false;
    this.owners.set(pointerId, to);
    return true;
  }

  /** The finger lifted, or the browser took it away (pointercancel): both let go of the control. */
  release(pointerId: number): TouchControl | undefined {
    const control = this.owners.get(pointerId);
    this.owners.delete(pointerId);
    if (pointerId === this.sliderPointer) this.sliderPointer = null;
    return control;
  }

  releaseAll(): void {
    this.owners.clear();
    this.sliderPointer = null;
    this.taps.clear();
  }

  isDown(control: TouchControl): boolean {
    for (const owner of this.owners.values()) if (owner === control) return true;
    return false;
  }

  /**
   * What the game should act on: a finger is on the control, or tapped it so briefly that it has
   * already lifted (see PressLatch). The buttons' pressed look follows `isDown`, not this.
   */
  held(control: TouchControl): boolean {
    return this.isDown(control) || this.taps.active(control);
  }

  /** Call once per frame after reading, with the time since the previous frame. */
  advance(dt: number): void {
    this.taps.advance(dt);
  }

  /** Steering from the slider if a thumb is on it, else from the arrow buttons. */
  steer(range = SLIDER_RANGE): number {
    if (this.sliderPointer !== null) return sliderSteer(this.sliderX - this.sliderOrigin, range);
    return (this.isDown('right') ? 1 : 0) - (this.isDown('left') ? 1 : 0);
  }
}
