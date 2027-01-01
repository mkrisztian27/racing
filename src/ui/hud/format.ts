/** Text formatting for the HUD. Pure, so it runs in tests. */

/** "st", "nd", "rd" or "th" for a place number. */
export function ordinalSuffix(n: number): string {
  const lastTwo = Math.abs(Math.trunc(n)) % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return 'th';
  switch (lastTwo % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

export function ordinal(n: number): string {
  return `${Math.trunc(n)}${ordinalSuffix(n)}`;
}

/**
 * A race or lap time as "m:ss.cc". Truncated to hundredths, never rounded up: the clock must not
 * show a time that has not been reached yet. Anything that is not a time gives "-:--.--".
 */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '-:--.--';
  const hundredths = Math.floor(seconds * 100 + 1e-6);
  const minutes = Math.floor(hundredths / 6000);
  const secs = Math.floor((hundredths % 6000) / 100);
  const frac = hundredths % 100;
  return `${minutes}:${secs < 10 ? '0' : ''}${secs}.${frac < 10 ? '0' : ''}${frac}`;
}

/** Lap counter "2/3": never below 1 (on the grid) or above the total (after the finish). */
export function lapText(lap: number, laps: number): string {
  const total = Math.max(1, Math.trunc(laps));
  const current = Math.max(1, Math.min(total, Math.trunc(lap)));
  return `${current}/${total}`;
}

/** Speed shown on the meter, in km/h. */
export function speedText(metresPerSecond: number): string {
  if (!Number.isFinite(metresPerSecond)) return '0';
  return String(Math.max(0, Math.round(metresPerSecond * 3.6)));
}

/**
 * How full the speed bar is, in whole percent. The bar's full length is 125% of top speed so a
 * boost visibly pushes past the "top speed" mark at 80%.
 */
export function meterPercent(speed: number, topSpeed: number): number {
  if (!(topSpeed > 0) || !Number.isFinite(speed)) return 0;
  return Math.round(Math.max(0, Math.min(1, speed / (topSpeed * 1.25))) * 100);
}

/** Warning urgency 0..1 as one of five steps, so the pulse speed changes a few times, not every frame. */
export function warningStep(level: number): number {
  if (!Number.isFinite(level)) return 0;
  return Math.max(0, Math.min(4, Math.floor(level * 5)));
}

/** True when a just-finished lap beat the best before it (the first lap of a race is not a "best"). */
export function isNewBest(lastLap: number, previousBest: number): boolean {
  return lastLap > 0 && previousBest > 0 && lastLap < previousBest;
}

/** The message feed: the newest few lines, each gone after a while. */
export class Feed {
  private readonly lines: { id: number; text: string; until: number }[] = [];
  private nextId = 1;

  constructor(
    private readonly capacity = 3,
    private readonly lifetime = 5,
  ) {}

  /** Adds a line at time `now` (seconds). Returns its id. */
  push(text: string, now: number): number {
    const id = this.nextId++;
    this.lines.push({ id, text, until: now + this.lifetime });
    while (this.lines.length > this.capacity) this.lines.shift();
    return id;
  }

  /** Drops lines that have expired. Returns true if any line was removed. */
  expire(now: number): boolean {
    const before = this.lines.length;
    while (this.lines.length > 0 && (this.lines[0] as { until: number }).until <= now) this.lines.shift();
    return this.lines.length !== before;
  }

  /** Oldest first. */
  current(): readonly { id: number; text: string }[] {
    return this.lines;
  }

  clear(): void {
    this.lines.length = 0;
  }
}

/** From here down the "Race ends in" clock is emphasised. */
export const ENDS_SOON_SECONDS = 10;

/** Whole seconds left on the "Race ends in" clock (a second counts until it has run out); -1 for no clock. */
export function endsInSeconds(endsIn: number | null | undefined): number {
  if (typeof endsIn !== 'number' || !Number.isFinite(endsIn)) return -1;
  return Math.max(0, Math.ceil(endsIn - 1e-6));
}

/** "Race ends in 0:27". */
export function endsInText(endsIn: number): string {
  const seconds = Math.max(0, endsInSeconds(endsIn));
  const secs = seconds % 60;
  return `Race ends in ${Math.floor(seconds / 60)}:${secs < 10 ? '0' : ''}${secs}`;
}
