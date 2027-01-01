/**
 * Estimates the host's clock from ping round trips (design §9.3, §18.5): each reply gives one
 * guess, and the guess from the quickest of the last few round trips wins, because a quick round
 * trip had the least room to be lopsided.
 */
import { NET } from '../tuning';

interface Sample {
  rtt: number;
  offset: number;
}

export class ClockSync {
  /** Add this to the local clock to get the host clock. */
  offset = 0;
  /** Round trip of the sample in use, ms. */
  rtt = 0;
  private samples: Sample[] = [];
  private sent = new Map<number, number>();
  private nextId = 1;

  /** First rough guess from the host time in the welcome (late by one trip; pings refine it). */
  seed(hostTime: number, localNow: number): void {
    if (this.samples.length === 0) this.offset = hostTime - localNow;
  }

  /** Starts a ping; returns the number to send. */
  ping(localNow: number): number {
    const id = this.nextId++;
    this.sent.set(id, localNow);
    // Unanswered pings are forgotten once a few newer ones are out.
    for (const key of this.sent.keys()) {
      if (key > id - 16) break;
      this.sent.delete(key);
    }
    return id;
  }

  /** The host answered ping `id` with its clock reading. Returns false if the ping is unknown. */
  pong(id: number, hostTime: number, localNow: number): boolean {
    const sentAt = this.sent.get(id);
    if (sentAt === undefined) return false;
    this.sent.delete(id);
    const rtt = localNow - sentAt;
    if (!(rtt >= 0)) return false;
    this.samples.push({ rtt, offset: hostTime + rtt / 2 - localNow });
    if (this.samples.length > NET.syncSamples) this.samples.shift();
    let best = this.samples[0]!;
    for (const s of this.samples) if (s.rtt < best.rtt) best = s;
    this.offset = best.offset;
    this.rtt = best.rtt;
    return true;
  }

  get sampleCount(): number {
    return this.samples.length;
  }

  /** Forget everything measured on a link that is gone (the offset is kept until new pings land). */
  reset(): void {
    this.samples = [];
    this.sent.clear();
  }
}
