/** Browser glue for tilt steering: permission, the motion listener, and the screen's rotation. */
import { TiltEstimator } from './tilt';

type PermissionRequest = () => Promise<'granted' | 'denied' | 'default'>;

/** iOS (and newer Chrome) gate motion data behind a prompt that must be opened from a tap. */
function permissionRequest(): PermissionRequest | null {
  const motion = (globalThis as { DeviceMotionEvent?: { requestPermission?: PermissionRequest } })
    .DeviceMotionEvent;
  return typeof motion?.requestPermission === 'function' ? motion.requestPermission.bind(motion) : null;
}

function screenAngle(): number {
  const angle = screen.orientation?.angle;
  if (typeof angle === 'number') return angle;
  // Older iOS: window.orientation is 0, 90, -90 or 180.
  const legacy = (window as { orientation?: number }).orientation;
  return typeof legacy === 'number' ? (legacy + 360) % 360 : 0;
}

export class TiltSensor {
  readonly estimator = new TiltEstimator();
  private listening = false;
  private granted = permissionRequest() === null;
  private lastStamp = 0;
  private denied = false;
  /** Called when readings start arriving or the permission state changes. */
  onChange: (() => void) | null = null;

  /**
   * True when the player still has to tap to allow motion data. Readings that arrive anyway (the
   * browser allows them by default, or was allowed earlier) settle it without a tap.
   */
  get needsPermission(): boolean {
    return !this.granted && !this.estimator.active;
  }

  /** The player said no. The browser remembers that and will not ask again: the arrows steer instead. */
  get refused(): boolean {
    return this.denied && this.needsPermission;
  }

  /** True once real readings are arriving. */
  get active(): boolean {
    return this.listening && this.estimator.active;
  }

  get steer(): number {
    return this.active ? this.estimator.steer : 0;
  }

  /** Starts listening. Without permission nothing arrives, which is harmless. Safe to call repeatedly. */
  start(): void {
    if (this.listening || !('DeviceMotionEvent' in window)) return;
    this.listening = true;
    window.addEventListener('devicemotion', this.onMotion);
  }

  /** Asks for permission. Must be called from a `click` handler: browsers reject it otherwise. */
  async requestPermission(): Promise<boolean> {
    const request = permissionRequest();
    if (request && !this.granted) {
      try {
        const answer = await request();
        this.granted = answer === 'granted';
        this.denied = answer === 'denied';
      } catch {
        this.granted = false;
      }
    }
    this.onChange?.();
    return this.granted;
  }

  stop(): void {
    if (this.listening) window.removeEventListener('devicemotion', this.onMotion);
    this.listening = false;
    this.lastStamp = 0;
    this.estimator.reset();
  }

  private readonly onMotion = (event: DeviceMotionEvent): void => {
    const g = event.accelerationIncludingGravity;
    if (!g || g.x === null || g.y === null || g.z === null) return;
    const dt = this.lastStamp > 0 ? Math.min(0.1, (event.timeStamp - this.lastStamp) / 1000) : 0;
    this.lastStamp = event.timeStamp;
    const wasActive = this.estimator.active;
    this.estimator.update(g.x, g.y, g.z, screenAngle(), dt);
    if (!wasActive && this.estimator.active) this.onChange?.();
  };
}
