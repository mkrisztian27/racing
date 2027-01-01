import { describe, expect, it } from 'vitest';
import { TransportError, type NetSession, type NetStatus, type Transport } from '@/core/net';
import { createGuestSession, createHostSession, type SessionOptions } from '@/net';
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
  it('waits the 20 s of the design, knocking every 2 s', () => {
    expect(NET.joinRetryMs).toBe(2000);
    expect(NET.joinPatienceMs).toBe(20000);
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

  it('gives up after 20 s, with the reason', async () => {
    const guest = knock();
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
    const guest = knock();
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
