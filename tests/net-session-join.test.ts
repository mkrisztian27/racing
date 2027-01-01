import { describe, expect, it } from 'vitest';
import {
  TransportError,
  type NetSession,
  type NetStatus,
  type Transport,
  type TransportErrorKind,
} from '@/core/net';
import { cancelJoins, createGuestSession, createHostSession, type SessionOptions } from '@/net';
import { createMemoryHub, type MemoryHub } from '@/net/transport/memory';
import { NET } from '@/net/tuning';
import { createTestAuthority } from './helpers/net';

const CODE = 'ABCDE';

/** A device that wants into room ABCDE, on a network whose clock the test moves by hand. */
function knock(options: SessionOptions = {}): {
  hub: MemoryHub;
  attempts: () => number;
  statuses: NetStatus[];
  outcome: () => NetSession | Error | null;
  /** Moves time on, letting promises settle along the way. */
  pass: (ms: number) => Promise<void>;
  openRoom: () => Promise<NetSession>;
} {
  const hub = createMemoryHub({ seed: 3 });
  hub.setConditions({ latencyMs: 20 });
  const device = hub.transport();
  let attempts = 0;
  const transport: Transport = {
    host: (code, generation) => device.host(code, generation),
    // Knocks on the address in the link are what these tests count; the looks at later
    // generations of the room that go with them are covered in net-session-handover.test.ts.
    join: (code, generation) => {
      if (!generation) attempts++;
      return device.join(code, generation);
    },
  };
  const statuses: NetStatus[] = [];
  let outcome: NetSession | Error | null = null;
  createGuestSession(
    transport,
    CODE,
    { name: 'Ann', pilot: 'nova' },
    {
      now: hub.now,
      timer: (fn, ms) => hub.after(ms, fn),
      storage: null,
      onStatus: (status) => statuses.push({ ...status }),
      ...options,
    },
  ).then(
    (session) => (outcome = session),
    (error: Error) => (outcome = error),
  );
  const pass = async (ms: number): Promise<void> => {
    for (let t = 0; t < ms; t += 10) {
      hub.advance(10);
      for (let i = 0; i < 6; i++) await Promise.resolve();
    }
  };
  return {
    hub,
    attempts: () => attempts,
    statuses,
    outcome: () => outcome,
    pass,
    openRoom: () =>
      createHostSession(
        hub.transport(),
        createTestAuthority(CODE),
        { name: 'Hosty', pilot: 'pix' },
        {
          roomCode: CODE,
          now: hub.now,
        },
      ),
  };
}

describe('joining a room that is not there yet', () => {
  it('waits two minutes for a host who is in the chat app, knocking every 2 s', () => {
    expect(NET.joinRetryMs).toBe(2000);
    expect(NET.joinPatienceMs).toBe(120000);
  });

  it('keeps knocking, says it is waiting for the host, and gets in when the host arrives', async () => {
    const guest = knock();
    await guest.pass(5000);
    // Tried at 0, 2 and 4 s; nothing to show for it yet but "Waiting for the host…".
    expect(guest.attempts()).toBe(3);
    expect(guest.outcome()).toBeNull();
    expect(guest.statuses).toHaveLength(1);
    expect(guest.statuses[0]).toMatchObject({ state: 'connecting', waitingForHost: true });

    const host = await guest.openRoom();
    await guest.pass(1500);
    const session = guest.outcome() as NetSession;
    expect(session).not.toBeInstanceOf(Error);
    expect(guest.attempts()).toBe(4);
    expect(session.status).toMatchObject({ state: 'online', waitingForHost: false });
    expect(guest.statuses.at(-1)).toMatchObject({ state: 'online', waitingForHost: false });
    expect(session.room.players.map((p) => p.name)).toEqual(['Hosty', 'Ann']);
    expect(host.room.players).toHaveLength(2);

    // Nothing is left ticking: no further attempts once it is in.
    await guest.pass(10000);
    expect(guest.attempts()).toBe(4);
  });

  it('gives up when its time is over, with the reason', async () => {
    const guest = knock({ joinPatienceMs: 20000 });
    await guest.pass(19900);
    expect(guest.outcome()).toBeNull();
    expect(guest.attempts()).toBe(10);
    await guest.pass(200);
    const error = guest.outcome();
    expect(error).toBeInstanceOf(TransportError);
    expect((error as TransportError).kind).toBe('room-not-found');
    // The last knock was at 20 s.
    expect(guest.attempts()).toBe(11);
    expect(guest.statuses.at(-1)).toMatchObject({ state: 'failed', waitingForHost: false });
    await guest.pass(10000);
    expect(guest.attempts()).toBe(11);
  });

  it('gets in by itself when a host whose page was asleep for 90 s is back, and says what it waits for', async () => {
    const guest = knock();
    await guest.pass(5000);
    // A friend who is a few seconds early needs no explanation.
    expect(guest.statuses.at(-1)).toMatchObject({ waitingForHost: true, waitingWhy: null });
    await guest.pass(85000);
    expect(guest.outcome()).toBeNull();
    expect(guest.statuses.at(-1)).toMatchObject({ state: 'connecting', waitingForHost: true, waitingWhy: 'absent' });
    await guest.openRoom();
    await guest.pass(2500);
    const session = guest.outcome() as NetSession;
    expect(session.status).toMatchObject({ state: 'online', waitingForHost: false, waitingWhy: null });
  });

  it('says that the host is asleep when the room is there and does not react', async () => {
    const guest = knock();
    const hostDevice = guest.hub.transport();
    await hostDevice.host(CODE);
    hostDevice.vanish();
    await guest.pass(10500);
    expect(guest.statuses.at(-1)).toMatchObject({ waitingForHost: true, waitingWhy: 'asleep' });
  });

  /** A device whose every knock ends after `ms` the way `say` has it. */
  function refused(say: (t: number) => TransportErrorKind, ms: number, options: SessionOptions = {}) {
    const hub = createMemoryHub({ seed: 3 });
    const statuses: NetStatus[] = [];
    const seen = { error: null as unknown, at: 0, probes: 0 };
    let sleptFor = 0;
    const now = (): number => hub.now() + sleptFor;
    createGuestSession(
      {
        host: () => Promise.reject(new Error('not used')),
        join: (_code, generation) =>
          new Promise((_resolve, reject) => {
            if (generation) seen.probes++;
            hub.after(ms, () => reject(new TransportError(say(now()), 'x')));
          }),
      },
      CODE,
      { name: 'Ann', pilot: 'nova' },
      {
        now,
        timer: (fn, wait) => hub.after(wait, fn),
        storage: null,
        onStatus: (status) => statuses.push({ ...status }),
        ...options,
      },
    ).catch((error: unknown) => {
      seen.error = error;
      seen.at = now();
    });
    const pass = async (time: number): Promise<void> => {
      for (let t = 0; t < time; t += 50) {
        hub.advance(50);
        for (let i = 0; i < 6; i++) await Promise.resolve();
      }
    };
    return { statuses, seen, pass, sleep: (time: number) => void (sleptFor += time) };
  }

  it('does not make a player wait two minutes for a network that cannot work', async () => {
    for (const [kind, why] of [
      ['unreachable', 'network'],
      ['signaling', 'service'],
    ] as const) {
      const guest = refused(() => kind, 3000);
      await guest.pass(12000);
      expect(guest.statuses.at(-1)).toMatchObject({ waitingForHost: true, waitingWhy: why });
      expect(guest.seen.error).toBeNull();
      await guest.pass(13000);
      expect((guest.seen.error as TransportError).kind).toBe(kind);
    }
  });

  it('tells a device without a network at once', async () => {
    const guest = refused(() => 'offline', 100);
    await guest.pass(3000);
    expect((guest.seen.error as TransportError).kind).toBe('offline');
    expect(guest.statuses.some((s) => s.waitingForHost)).toBe(false);
  });

  it('gives the host and the network their own time: a long wait does not use up the tries after it', async () => {
    const guest = refused((t) => (t < 60000 ? 'room-not-found' : 'unreachable'), 1000);
    await guest.pass(70000);
    expect(guest.seen.error).toBeNull();
    await guest.pass(15000);
    expect((guest.seen.error as TransportError).kind).toBe('unreachable');
  });

  it('does not count the time in which this device was asleep itself', async () => {
    const guest = refused(() => 'room-not-found', 100);
    await guest.pass(10000);
    guest.sleep(300000); // in the chat app, asking the host to come back
    await guest.pass(60000);
    expect(guest.seen.error).toBeNull();
    await guest.pass(55000);
    expect((guest.seen.error as TransportError).kind).toBe('room-not-found');
  });

  it('looks at the other addresses of the room less often as time goes on', async () => {
    const guest = refused(() => 'room-not-found', 1000);
    await guest.pass(60000);
    const perMinute = guest.seen.probes / NET.probeSpan;
    expect(perMinute).toBeGreaterThanOrEqual(5);
    expect(perMinute).toBeLessThanOrEqual(10);
  });

  it('does not wait for a room that cannot exist', async () => {
    let error: unknown = null;
    createGuestSession(
      { host: () => Promise.reject(new Error('no')), join: () => Promise.reject(new TransportError('room-not-found', 'x')) },
      'ZZZZZ',
      { name: 'Ann', pilot: 'nova' },
      { storage: null, alsoTry: [] },
    ).catch((e: unknown) => (error = e));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((error as TransportError).kind).toBe('room-not-found');
  });

  it('stops knocking when the player gives up', async () => {
    const guest = knock();
    await guest.pass(5000);
    const before = guest.attempts();
    cancelJoins();
    const host = await guest.openRoom();
    await guest.pass(30000);
    expect(guest.attempts()).toBe(before);
    expect(guest.outcome()).toBeInstanceOf(TransportError);
    expect(host.room.players).toHaveLength(1);
    cancelJoins(); // nothing left to stop
  });

  it('takes the window it is given', async () => {
    const guest = knock({ joinRetryMs: 100, joinPatienceMs: 450 });
    await guest.pass(440);
    expect(guest.outcome()).toBeNull();
    expect(guest.attempts()).toBe(5);
    await guest.pass(20);
    // Five knocks 100 ms apart, and a last one when the 450 ms are up.
    expect(guest.outcome()).toBeInstanceOf(TransportError);
    expect(guest.attempts()).toBe(6);
    await guest.pass(1000);
    expect(guest.attempts()).toBe(6);

    const once = knock({ joinPatienceMs: 0 });
    await once.pass(50);
    expect(once.outcome()).toBeInstanceOf(TransportError);
    expect(once.attempts()).toBe(1);
    expect(once.statuses.some((s) => s.waitingForHost)).toBe(false);
  });

  it('does not wait for ever for a room that is registered but never answers', async () => {
    const guest = knock({ joinPatienceMs: 20000 });
    const hostDevice = guest.hub.transport();
    await hostDevice.host(CODE);
    hostDevice.vanish(); // the host's tab died: the room still looks open, and says nothing
    await guest.pass(19900);
    expect(guest.outcome()).toBeNull();
    expect(guest.statuses.some((s) => s.waitingForHost)).toBe(true);
    // The last attempt starts as the 20 s run out, and is not given long.
    await guest.pass(2200);
    const error = guest.outcome();
    expect(error).toBeInstanceOf(TransportError);
    expect((error as TransportError).kind).toBe('timeout');
    expect(guest.attempts()).toBe(3);
  });

  it('gives the reason the network gave, even when the last attempt ran out of time', async () => {
    // A real matchmaking service takes about 5 s to say that nobody holds a room's code.
    const hub = createMemoryHub({ seed: 3 });
    let attempts = 0;
    let outcome: unknown = null;
    const slow: Transport = {
      host: () => Promise.reject(new Error('not used')),
      join: (code, generation) => {
        if (!generation) attempts++;
        return new Promise((_resolve, reject) => {
          hub.after(5000, () => reject(new TransportError('room-not-found', `No room ${code}.`)));
        });
      },
    };
    createGuestSession(
      slow,
      CODE,
      { name: 'Ann', pilot: 'nova' },
      {
        now: hub.now,
        timer: (fn, ms) => hub.after(ms, fn),
        storage: null,
        joinPatienceMs: 20000,
      },
    ).catch((error: unknown) => (outcome = error));
    for (let t = 0; t < 21900; t += 10) {
      hub.advance(10);
      for (let i = 0; i < 6; i++) await Promise.resolve();
    }
    // Asked at 0, 7, 14 and 20 s; the last answer is still out when time is up.
    expect(attempts).toBe(4);
    expect(outcome).toBeNull();
    for (let t = 0; t < 300; t += 10) {
      hub.advance(10);
      for (let i = 0; i < 6; i++) await Promise.resolve();
    }
    expect(outcome).toBeInstanceOf(TransportError);
    expect((outcome as TransportError).kind).toBe('room-not-found');
  });

  it('does not knock again when the answer is no', async () => {
    const guest = knock();
    const host = await guest.openRoom();
    await guest.pass(2500);
    for (let i = 0; i < 6; i++) {
      void createGuestSession(
        guest.hub.transport(),
        CODE,
        { name: `G${i}`, pilot: 'nova' },
        {
          now: guest.hub.now,
          timer: (fn, ms) => guest.hub.after(ms, fn),
          storage: null,
        },
      );
      await guest.pass(100);
    }
    // Ann and seven more are in: the room is full. A ninth player is told so, and leaves it at that.
    expect(host.room.players).toHaveLength(8);
    let failure: Error | null = null;
    let tries = 0;
    const device = guest.hub.transport();
    void createGuestSession(
      { host: (c) => device.host(c), join: (c) => (tries++, device.join(c)) },
      CODE,
      { name: 'Late', pilot: 'nova' },
      { now: guest.hub.now, timer: (fn, ms) => guest.hub.after(ms, fn), storage: null },
    ).catch((e: Error) => (failure = e));
    await guest.pass(6000);
    expect(failure).not.toBeNull();
    expect(failure!.name).toBe('JoinRejected');
    expect(tries).toBe(1);
  });
});
