/**
 * Test-only: several whole apps (shell, sessions, race runner) talking through the in-memory
 * network, on one simulated clock. Nothing in the game imports this file.
 */
import { vi } from 'vitest';
import { createGuestSession, createHostSession, createSoloSession } from '@/net';
import { memoryTokenStore } from '@/net/session/handover';
import type { TokenStore } from '@/net/session/token';
import { createMemoryHub, type MemoryDevice, type MemoryHub } from '@/net/transport/memory';
import type { HostPort, Link, Transport } from '@/core/net';
import type { AppDeps, NetFactories } from '../app';
import { rig, settle, type Rig } from './rig';

export const FRAME_MS = 1000 / 60;

export interface NetDevice extends Rig {
  transport: MemoryDevice;
  /** The rejoin tokens of this "browser": pass it to a new device to reload the page. */
  store: TokenStore;
  /** A frozen device runs no frames (a locked phone, a blocked main thread). */
  frozen: boolean;
  /** Taken out of the loop for good (the page was closed or killed). */
  gone: boolean;
  /** Set to make the next track load take this long, with the main thread blocked meanwhile. */
  loadBlockMs: number;
  /** After a freeze, handle what arrived before the first frame instead of after it. */
  messagesFirst: boolean;
  /** What arrived while the device was frozen, still to be handled. */
  queue: (() => void)[];
}

export interface NetRig {
  hub: MemoryHub;
  devices: NetDevice[];
  device(query?: string, store?: TokenStore, extra?: Partial<AppDeps>): NetDevice;
  /** Opens a room on a new device and returns it with the room code. */
  host(query?: string): Promise<{ host: NetDevice; code: string }>;
  join(code: string, query?: string, store?: TokenStore): Promise<NetDevice>;
  run(ms: number): Promise<void>;
  runUntil(done: () => boolean, maxMs: number): Promise<boolean>;
}

/**
 * What a blocked main thread does to a connection: everything that arrives waits, in order, and
 * is handled when the thread is free again. (What the device sends is sent by code, which does
 * not run either.)
 */
function gated(inner: Transport, held: () => boolean, queue: (() => void)[]): Transport {
  const pass = (fn: () => void): void => {
    if (held() || queue.length > 0) queue.push(fn);
    else fn();
  };
  const wrapLink = (l: Link): Link => {
    const w: Link = {
      id: l.id,
      get open() {
        return l.open;
      },
      send: (channel, data) => l.send(channel, data),
      onMessage: null,
      onClose: null,
      close: () => l.close(),
    };
    l.onMessage = (channel, data) => pass(() => w.onMessage?.(channel, data));
    l.onClose = (reason) => pass(() => w.onClose?.(reason));
    return w;
  };
  const wrapPort = (port: HostPort): HostPort => {
    let onGuest: ((link: Link) => void) | null = null;
    const w: HostPort = {
      roomCode: port.roomCode,
      get onGuest() {
        return onGuest;
      },
      set onGuest(fn) {
        onGuest = fn;
        // The connection listens from the start: what is said on it before the device gets
        // round to greeting it waits in the same queue.
        port.onGuest = fn
          ? (link) => {
              const wrapped = wrapLink(link);
              pass(() => onGuest?.(wrapped));
            }
          : null;
      },
      onError: null,
      onRestored: null,
      close: () => port.close(),
    };
    port.onError = (error) => pass(() => w.onError?.(error));
    return w;
  };
  return {
    host: (code, generation) => inner.host(code, generation).then(wrapPort),
    join: (code, generation) => inner.join(code, generation).then(wrapLink),
  };
}

export function netRig(seed = 3): NetRig {
  const hub = createMemoryHub({ seed });
  const devices: NetDevice[] = [];
  const timer = (fn: () => void, ms: number): (() => void) => hub.after(ms, fn);

  const device = (query = '', store: TokenStore = memoryTokenStore(), extra: Partial<AppDeps> = {}): NetDevice => {
    const transport = hub.transport();
    const queue: (() => void)[] = [];
    const wire = gated(transport, () => d.frozen || d.gone, queue);
    const net: NetFactories = {
      createSoloSession,
      createTransport: () => wire,
      createHostSession: (t, a, p, o) => createHostSession(t, a, p, { ...o, storage: store, timer }),
      createGuestSession: (t, c, p, o) => createGuestSession(t, c, p, { ...o, storage: store, timer }),
    };
    const made = rig(query, { net, ...extra });
    const d: NetDevice = { ...made, transport, store, frozen: false, gone: false, loadBlockMs: 0, queue, messagesFirst: false };
    // A load that blocks the device: nothing runs on it until the load is over.
    const load = made.r.renderer.loadRace.bind(made.r.renderer);
    made.r.renderer.loadRace = (track, world, kart) => {
      const block = d.loadBlockMs;
      if (block <= 0) return load(track, world, kart);
      d.loadBlockMs = 0;
      d.frozen = true;
      return new Promise<void>((resolve) => {
        hub.after(block, () => {
          d.frozen = false;
          void load(track, world, kart).then(resolve);
        });
      });
    };
    devices.push(d);
    return d;
  };

  const run = async (ms: number): Promise<void> => {
    for (let t = 0; t < ms; t += FRAME_MS) {
      vi.advanceTimersByTime(FRAME_MS);
      hub.advance(FRAME_MS);
      await settle();
      for (const d of devices) {
        if (d.frozen || d.gone) continue;
        // Back from a freeze: the frame comes first or the messages do, as the browser pleases.
        // The frame first is the harder case (the device judges silence before it has listened).
        const waiting = d.queue.splice(0);
        if (!d.messagesFirst) d.app.frame(FRAME_MS / 1000, false);
        for (const fn of waiting) fn();
        if (d.messagesFirst) d.app.frame(FRAME_MS / 1000, false);
      }
      await settle();
    }
  };
  const runUntil = async (done: () => boolean, maxMs: number): Promise<boolean> => {
    for (let t = 0; t < maxMs && !done(); t += FRAME_MS) await run(FRAME_MS);
    return done();
  };

  return {
    hub,
    devices,
    device,
    run,
    runUntil,
    async host(query = '?skipintro=1&laps=1&cpu=0') {
      const host = device(query);
      host.app.actions.createRoom();
      await runUntil(() => host.app.store.get().screen === 'lobby', 3000);
      const code = host.app.store.get().room?.roomCode ?? '';
      return { host, code };
    },
    async join(code, query = '?skipintro=1', store) {
      const guest = device(query, store);
      guest.app.actions.joinRoom(code);
      await runUntil(() => guest.app.store.get().mode === 'guest', 5000);
      // Let the first burst of clock pings finish.
      await run(300);
      return guest;
    },
  };
}
