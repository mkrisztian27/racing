/**
 * An in-process Transport for tests: every transport() call is a separate "device", and the hub
 * plays the network between them with configurable latency, jitter and fast-channel loss.
 *
 * Time is the hub's own: nothing is delivered until advance() is called, which makes tests
 * deterministic (the random jitter and loss come from a seeded generator). Delivery is always
 * asynchronous — a send never calls the receiver before returning. Reliable messages arrive in
 * order and are never lost; fast messages can be delayed, reordered and dropped.
 */
import {
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  TransportError,
  type Channel,
  type HostPort,
  type Link,
  type Transport,
  type WireData,
} from '@/core/net';
import { generationSuffix } from './codes';

export interface MemoryConditions {
  /** One-way delay, ms. */
  latencyMs: number;
  /** Extra random one-way delay, 0..jitterMs. */
  jitterMs: number;
  /** Fraction of fast-channel messages that are lost, 0..1. */
  fastLoss: number;
}

/** One simulated device. */
export interface MemoryDevice extends Transport {
  /**
   * The device stops dead without telling anyone (a killed tab, a phone that went to sleep):
   * nothing it sent later or was sent later arrives, and no close event fires anywhere.
   */
  vanish(): void;
  readonly vanished: boolean;
  /**
   * A device that vanished comes back (a frozen page resumes, a phone is unlocked): it still holds
   * its rooms and the connections it had, though the other ends may have closed theirs unheard.
   */
  wake(): void;
  /**
   * One-way silence: on the connections the device has now, nothing reaches it any more (no
   * message, no close), while what it sends still arrives. If it closes such a connection the
   * other end does not find out. Connections it makes afterwards work normally.
   */
  deafen(): void;
}

export interface MemoryHub {
  transport(): MemoryDevice;
  /**
   * The registration of a device that vanished lapses (as a broker's does after a while): its
   * rooms no longer exist, and a knock on them is answered with "no such room".
   */
  expire(device: MemoryDevice): void;
  setConditions(conditions: Partial<MemoryConditions>): void;
  /** The hub's clock, ms. */
  now(): number;
  /** Moves the clock forward and delivers everything that falls due, in time order. */
  advance(ms: number): void;
  /** Messages and events still in flight. */
  readonly pending: number;
  /** Runs `fn` when the hub's clock has moved on by `ms`; returns a way to call it off. */
  after(ms: number, fn: () => void): () => void;
}

export interface MemoryHubOptions {
  seed?: number;
  /** Run on real timers instead of advance(): for manual experiments, not for tests. */
  realTime?: boolean;
}

interface Job {
  at: number;
  seq: number;
  run: () => void;
}

interface DeviceState {
  vanished: boolean;
  links: { deaf: boolean }[];
}

function copyData(data: WireData): WireData {
  return typeof data === 'string' ? data : data.slice(0);
}

export function createMemoryHub(options: MemoryHubOptions = {}): MemoryHub {
  const conditions: MemoryConditions = { latencyMs: 0, jitterMs: 0, fastLoss: 0 };
  const queue: Job[] = [];
  const rooms = new Map<string, { device: DeviceState; accept: (link: MemoryLink) => void }>();
  const devices = new Map<MemoryDevice, DeviceState>();
  let time = 0;
  let seq = 0;
  let linkCount = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const startedAt = options.realTime ? performance.now() : 0;

  // mulberry32: small, seedable, good enough to scatter jitter and loss.
  let rngState = (options.seed ?? 1) >>> 0;
  const random = (): number => {
    rngState = (rngState + 0x6d2b79f5) >>> 0;
    let t = rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const now = (): number => (options.realTime ? performance.now() - startedAt : time);
  const delay = (): number => conditions.latencyMs + conditions.jitterMs * random();

  const runDue = (until: number): void => {
    while (queue.length > 0 && queue[0]!.at <= until) {
      const job = queue.shift()!;
      if (job.at > time) time = job.at;
      job.run();
    }
    if (until > time) time = until;
  };

  const arm = (): void => {
    if (!options.realTime) return;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (queue.length === 0) return;
    timer = setTimeout(
      () => {
        timer = null;
        runDue(now());
        arm();
      },
      Math.max(0, queue[0]!.at - now()),
    );
  };

  const schedule = (at: number, run: () => void): void => {
    const job: Job = { at, seq: seq++, run };
    let lo = 0;
    let hi = queue.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const other = queue[mid]!;
      if (other.at < job.at || (other.at === job.at && other.seq < job.seq)) lo = mid + 1;
      else hi = mid;
    }
    queue.splice(lo, 0, job);
    arm();
  };

  class MemoryLink implements Link {
    readonly id: string;
    open = true;
    private messageHandler: ((channel: Channel, data: WireData) => void) | null = null;
    /** What arrived before anybody listened: kept, like the real links keep it. */
    private waiting: [Channel, WireData][] = [];
    onClose: ((reason: string) => void) | null = null;
    peer!: MemoryLink;
    /** Nothing arrives at this end any more, and the other end does not hear it close. */
    deaf = false;
    /** Arrival time of the last reliable message sent from this end: later ones never overtake it. */
    private lastReliableAt = 0;

    constructor(
      id: string,
      readonly device: DeviceState,
    ) {
      this.id = id;
      device.links.push(this);
    }

    get onMessage(): ((channel: Channel, data: WireData) => void) | null {
      return this.messageHandler;
    }

    set onMessage(handler: ((channel: Channel, data: WireData) => void) | null) {
      this.messageHandler = handler;
      if (!handler) return;
      for (const [channel, data] of this.waiting.splice(0)) handler(channel, data);
    }

    private deliver(channel: Channel, data: WireData): void {
      if (this.messageHandler) this.messageHandler(channel, data);
      else this.waiting.push([channel, data]);
    }

    send(channel: Channel, data: WireData): void {
      const peer = this.peer;
      if (!this.open || !peer.open || this.device.vanished || peer.device.vanished) return;
      let at = now() + delay();
      if (channel === 'fast') {
        if (random() < conditions.fastLoss) return;
      } else {
        at = Math.max(at, this.lastReliableAt);
        this.lastReliableAt = at;
      }
      const payload = copyData(data);
      schedule(at, () => {
        if (peer.open && !peer.deaf && !peer.device.vanished && !this.device.vanished) {
          peer.deliver(channel, payload);
        }
      });
    }

    close(): void {
      if (!this.open) return;
      const peer = this.peer;
      // The other end hears about it after everything already sent to it has arrived.
      const at = Math.max(now() + delay(), this.lastReliableAt);
      this.shut('closed');
      if (this.device.vanished || this.deaf) return;
      schedule(at, () => {
        if (!peer.device.vanished && !peer.deaf) peer.shut('peer closed');
      });
    }

    /** Marks this end closed and reports it (once, asynchronously). */
    shut(reason: string): void {
      if (!this.open) return;
      this.open = false;
      schedule(now(), () => {
        if (!this.device.vanished) this.onClose?.(reason);
      });
    }
  }

  const pickCode = (): string => {
    for (;;) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++)
        code += ROOM_CODE_ALPHABET[Math.floor(random() * ROOM_CODE_ALPHABET.length)];
      if (!rooms.has(code)) return code;
    }
  };

  const makeDevice = (): MemoryDevice => {
    const device: DeviceState = { vanished: false, links: [] };
    const name = `dev${++linkCount}`;
    const made: MemoryDevice = {
      get vanished() {
        return device.vanished;
      },
      vanish() {
        device.vanished = true;
      },
      wake() {
        device.vanished = false;
      },
      deafen() {
        for (const link of device.links) link.deaf = true;
      },

      host(roomCode?: string, generation?: number): Promise<HostPort> {
        if (device.vanished) return new Promise<HostPort>(() => {});
        const code = roomCode ?? pickCode();
        const key = code + (roomCode !== undefined ? generationSuffix(generation) : '');
        if (roomCode !== undefined && rooms.has(key)) {
          return Promise.reject(new TransportError('closed', `Room ${key} is already open.`));
        }
        const links: MemoryLink[] = [];
        let closed = false;
        /** Guests who knocked before anybody listened: kept, like the real transports keep them. */
        const waiting: MemoryLink[] = [];
        let onGuest: HostPort['onGuest'] = null;
        const port: HostPort = {
          roomCode: code,
          get onGuest() {
            return onGuest;
          },
          set onGuest(handler) {
            onGuest = handler;
            if (handler) for (const link of waiting.splice(0)) handler(link);
          },
          onError: null,
          close() {
            if (closed) return;
            closed = true;
            if (rooms.get(key)?.device === device) rooms.delete(key);
            for (const link of links) link.close();
          },
        };
        rooms.set(key, {
          device,
          accept(link) {
            links.push(link);
            if (onGuest) onGuest(link);
            else waiting.push(link);
          },
        });
        return Promise.resolve(port);
      },

      join(bareCode: string, generation?: number): Promise<Link> {
        const roomCode = bareCode + generationSuffix(generation);
        const room = rooms.get(roomCode);
        if (!room) return Promise.reject(new TransportError('room-not-found', `No room ${roomCode}.`));
        // A host that died without a word still looks registered: the attempt just hangs.
        if (room.device.vanished || device.vanished) return new Promise<Link>(() => {});
        const n = ++linkCount;
        const mine = new MemoryLink(`${name}>${roomCode}#${n}`, device);
        const theirs = new MemoryLink(`${roomCode}<${name}#${n}`, room.device);
        mine.peer = theirs;
        theirs.peer = mine;
        return new Promise<Link>((resolve) => {
          schedule(now() + delay(), () => {
            if (room.device.vanished || rooms.get(roomCode) !== room) return;
            room.accept(theirs);
            resolve(mine);
          });
        });
      },
    };
    devices.set(made, device);
    return made;
  };

  return {
    transport: makeDevice,
    expire(which) {
      const state = devices.get(which);
      for (const [key, room] of rooms) if (room.device === state) rooms.delete(key);
    },
    setConditions(patch) {
      Object.assign(conditions, patch);
    },
    now,
    advance(ms) {
      runDue((options.realTime ? now() : time) + Math.max(0, ms));
    },
    get pending() {
      return queue.length;
    },
    after(ms, fn) {
      let live = true;
      schedule(now() + Math.max(0, ms), () => {
        if (live) fn();
      });
      return () => {
        live = false;
      };
    },
  };
}
