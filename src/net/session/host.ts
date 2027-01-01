/**
 * The session of the device that runs the room: solo play (no transport, nobody else) and hosting
 * (guests connect through a HostPort). One code path for both, so a solo race exercises the same
 * logic as an online one.
 *
 * The host owns the room's rules (the injected RoomAuthority), relays everything between guests
 * (star topology), simulates the computer drivers, and takes over the kart of anyone who drops.
 * Nothing here runs on a timer: update() and the per-tick hooks drive it all.
 */
import { PROTOCOL_VERSION } from '@/config';
import { cleanName } from '@/core/catalog';
import type {
  HostMsg,
  HostPort,
  Link,
  LobbyState,
  NetSession,
  NetStatus,
  RaceResume,
  RejectReason,
  RoomAuthority,
  SessionHandlers,
  WireData,
} from '@/core/net';
import { makeKartNetState, type IWorld, type NetEvent, type RaceResult, type RaceSetup } from '@/core/sim';
import type { KartControl, PilotId } from '@/core/types';
import { TICK_RATE } from '@/sim/tuning';
import { decodeSnapshots, encodeSnapshots, eventOwner, parseGuestMsg, type KartSnapshot } from '../protocol';
import { NET } from '../tuning';
import { problemReporter } from './problems';
import { RemoteKarts, type RemoteProbe } from './remote';
import { defaultTokenStore, isProof, loadToken, playerIdFor, proofFor, type TokenStore } from './token';

export interface RoomSessionOptions {
  seed?: number;
  goDelayMs?: number;
  autopilot?: boolean;
  /** The host clock, ms. Defaults to performance.now(). */
  now?: () => number;
  probe?: RemoteProbe;
  /** Where this device's own rejoin token is kept (a host can come back as a guest after a handover). */
  storage?: TokenStore | null;
  /**
   * Host handover: this device takes over a room that is already running. The authority's state
   * already holds the room as this device last saw it, with this device (`hostId`) as its host;
   * everyone else in it is expected back within `expectMs` and keeps their seat until then.
   */
  adopted?: boolean;
  /** This device's player id (with `adopted`). Defaults to 'p0', the id of a room's first host. */
  hostId?: string;
  expectMs?: number;
  /** With `adopted`: the results on screen when the room changed hands, for anyone who arrives late. */
  lastEnd?: { raceId: number; results: RaceResult[] } | null;
  /**
   * Called when this host has reason to think the room moved on without it: its page was frozen
   * for a while, or every guest vanished without saying goodbye.
   */
  onDoubt?: () => void;
  /** Told of errors thrown while a message was handled. Defaults to the browser's log. */
  onProblem?: (text: string) => void;
}

/** A host session, and what only the code that re-forms rooms needs from it. */
export interface RoomSession extends NetSession {
  /** Takes guests from another address of the same room as well (the share link's, once it is free). */
  addPort(port: HostPort, onLost: () => void): void;
}

/** Someone who has said hello. Kept (without a link) while their seat waits for them to come back. */
interface Guest {
  id: string;
  /** What the room publishes about this guest's rejoin token ('' if it was never learnt). */
  proof: string;
  link: Link | null;
  lastHeard: number;
  lastSent: number;
  /** Kart in the current race, -1 = none (spectating or not racing). */
  kart: number;
  loaded: boolean;
  /** Back after a drop: a computer driver keeps the kart until the guest's first snapshot arrives. */
  resuming: boolean;
  /**
   * After a host handover: until this host time the seat is held for a player who has not found
   * the new host yet (0 = not waiting).
   */
  expectedUntil: number;
}

interface Race {
  setup: RaceSetup;
  raceId: number;
  startedAt: number;
  /** Host time of GO; 0 until everyone has loaded. */
  goAt: number;
  hostLoaded: boolean;
  /** When the host itself finished loading (host time). */
  hostLoadedAt: number;
  ended: boolean;
  /** Laps and finishes so far, replayed to anyone who joins the race late. */
  log: NetEvent[];
}

const HOST_ID = 'p0';
const DEFAULT_NAME = 'Racer';
const SNAPSHOT_EVERY = Math.max(1, Math.round(TICK_RATE / NET.snapshotHz));

/** Said on a host's page that was left and is shown again. */
export const PAGE_LEFT_TEXT =
  'Your room closed when you left the page. Tap "Race with friends" to open a new one.';

export function createRoomSession(
  role: 'solo' | 'host',
  port: HostPort | null,
  authority: RoomAuthority,
  profile: { name: string; pilot: PilotId },
  options: RoomSessionOptions = {},
): RoomSession {
  const HOST = options.hostId ?? HOST_ID;
  const now = options.now ?? ((): number => performance.now());
  const status: NetStatus = {
    state: role === 'solo' ? 'offline' : 'online',
    error: null,
    hostSilent: false,
    rttMs: 0,
  };
  const problem = problemReporter(options.onProblem);
  const guests: Guest[] = [];
  /** Links that have connected but not said hello yet, with the time they opened. */
  const strangers = new Map<Link, number>();
  /** Links being closed once their last message has had time to leave. */
  const lingering: { link: Link; at: number }[] = [];
  /** Proofs of the tokens of players this room's hosts have removed. */
  const kicked = new Set<string>();
  /** Every address this room is reachable at (more than one after a handover). */
  const ports: HostPort[] = port ? [port] : [];
  /** Player id → proof of that seat's rejoin token (see LobbyState.proofs). */
  const proofs = new Map<string, string>();
  let proofsChanged = true;
  let doubt = false;
  const remote = new RemoteKarts(options.probe ?? null);
  let race: Race | null = null;
  /** How the last race ended, for anyone who arrives while the results are still up. */
  let lastEnd: { raceId: number; results: RaceResult[] } | null = options.lastEnd ?? null;
  let world: IWorld | null = null;
  let incoming: NetEvent[] = [];
  let lastHousekeeping = -Infinity;
  let closed = false;

  // The transport picks the room code, possibly after the authority was made: what everyone sees
  // (and shares as a link) must be the code that actually works.
  let viewOf: LobbyState | null = null;
  let view: LobbyState | null = null;
  const roomView = (): LobbyState => {
    const state = authority.state;
    if (!port) return state;
    if (viewOf !== state || proofsChanged) {
      viewOf = state;
      proofsChanged = false;
      // With the proofs of every seat, so that whoever hosts next can tell who is who.
      view = { ...state, roomCode: port.roomCode, proofs: Object.fromEntries(proofs), banned: [...kicked] };
    }
    return view!;
  };

  const setProof = (id: string, proof: string): void => {
    if (proofs.get(id) === proof) return;
    // Seats long gone are forgotten before the list can grow without bound.
    if (proofs.size >= 48) {
      for (const known of proofs.keys()) {
        if (known !== HOST && !authority.state.players.some((p) => p.id === known)) {
          proofs.delete(known);
          break;
        }
      }
    }
    proofs.set(id, proof);
    proofsChanged = true;
  };

  // ---- sending ----------------------------------------------------------------------------------

  const send = (g: Guest, msg: HostMsg): void => {
    if (!g.link) return;
    g.link.send('reliable', JSON.stringify(msg));
    g.lastSent = now();
  };

  const broadcast = (msg: HostMsg, except: Guest | null = null): void => {
    if (guests.length === 0) return;
    const text = JSON.stringify(msg);
    const t = now();
    for (const g of guests) {
      if (!g.link || g === except) continue;
      g.link.send('reliable', text);
      g.lastSent = t;
    }
  };

  const detach = (link: Link): void => {
    link.onMessage = null;
    link.onClose = null;
  };

  /** Closes a link after a moment, so that what we just sent on it still arrives. */
  const closeSoon = (link: Link): void => {
    detach(link);
    lingering.push({ link, at: now() + NET.lingerMs });
  };

  const reject = (link: Link, reason: RejectReason): void => {
    strangers.delete(link);
    const msg: HostMsg = { t: 'reject', reason };
    link.send('reliable', JSON.stringify(msg));
    closeSoon(link);
  };

  // ---- guests coming and going ------------------------------------------------------------------

  const freshId = (token: string): string => {
    const base = playerIdFor(token);
    let id = base;
    for (let n = 2; id === HOST || proofs.has(id) || guests.some((g) => g.id === id); n++)
      id = `${base}-${n}`;
    return id;
  };

  const kartFinished = (kart: number): boolean => world?.karts[kart]?.finished ?? false;

  /** The host's computer driver takes (or keeps) a guest's kart. */
  const takeKart = (g: Guest): void => {
    if (g.kart < 0 || !race || race.ended) return;
    world?.setControl(g.kart, 'ai');
    remote.forget(g.kart);
    g.resuming = false;
  };

  const forget = (g: Guest): void => {
    const i = guests.indexOf(g);
    if (i >= 0) guests.splice(i, 1);
  };

  /** A guest's connection is gone (silence, closed link or bye). `said`: it told us it was leaving. */
  const drop = (g: Guest, said = false): void => {
    if (!g.link) return;
    const link = g.link;
    g.link = null;
    // Everyone gone without a word: perhaps it is this device that dropped out of the room.
    if (!said && !guests.some((x) => x.link)) doubt = true;
    detach(link);
    link.close();
    takeKart(g);
    const inLobby = authority.state.phase === 'lobby';
    authority.dropPlayer(g.id);
    // In the lobby the seat is simply freed; otherwise it waits for the token to come back.
    if (inLobby) forget(g);
    maybeGo();
  };

  const bind = (g: Guest, link: Link): void => {
    strangers.delete(link);
    g.link = link;
    g.lastHeard = now();
    link.onMessage = (_channel, data) => {
      try {
        onGuestData(g, data);
      } catch (error) {
        // A message that trips a bug must not take the room down.
        problem('handling a message from a guest', error);
      }
    };
    link.onClose = (reason) => {
      // This page is going away, and its connections with it, one by one: say goodbye to everyone
      // first. Telling those still connected that the others have dropped would leave every guest
      // with a different picture of who is next in line.
      if (reason === 'pagehide') return shutDown();
      if (g.link === link) drop(g);
    };
  };

  const onHello = (
    link: Link,
    name: string,
    pilot: PilotId,
    token: string,
    version: number,
    seat: string | undefined,
  ): void => {
    if (version !== PROTOCOL_VERSION) return reject(link, 'version');
    const proof = proofFor(token);
    if (kicked.has(proof)) return reject(link, 'kicked');
    const t = now();
    const player = { name: name || DEFAULT_NAME, pilot, host: false };

    // Whose seat is this? In order:
    // - the seat the hello names: a device that lost us is reconnecting, and it gets its seat back
    //   even if its old connection still looks alive from here (it can hear nothing on it);
    // - a seat that is waiting for its player;
    // - a seat that looks connected but has gone quiet or whose link reports closed (the old
    //   connection died and we have not noticed yet).
    // A token that matches none of these is another tab of the same browser — tabs share storage,
    // so they share a token — and gets a seat of its own.
    // Seats are matched by the proof of the token, which is all a host that took the room over
    // from another device has: nobody gets a seat without the token that hashes to its proof.
    const seats = guests.filter((x) => x.proof !== '' && x.proof === proof);
    let g =
      (seat !== undefined ? seats.find((x) => x.id === seat) : undefined) ??
      seats.find((x) => !x.link) ??
      seats.find((x) => x.link !== null && (!x.link.open || t - x.lastHeard > NET.takeoverQuietMs));
    if (g?.link) {
      const old = g.link;
      g.link = null;
      detach(old);
      old.close();
      // Whatever became of the old connection, nobody has been driving through it: the computer
      // driver takes the kart from where it is, until the returning device is in step again.
      takeKart(g);
    } else if (g) {
      g.expectedUntil = 0;
      if (!authority.restorePlayer(g.id) && authority.addPlayer({ id: g.id, ...player }) === 'full') {
        forget(g);
        return reject(link, 'full');
      }
    } else {
      // A seat the room knew before (its player left the lobby, or was the previous host) goes to
      // the same person again; anyone else is new.
      let id: string | undefined;
      for (const [known, p] of proofs) {
        if (p === proof && known !== HOST && !guests.some((x) => x.id === known)) id = known;
      }
      id ??= freshId(token);
      const before = proofs.get(id);
      setProof(id, proof);
      if (authority.addPlayer({ id, ...player }) === 'full') {
        if (before === undefined) proofs.delete(id);
        proofsChanged = true;
        return reject(link, 'full');
      }
      g = {
        id,
        proof,
        link: null,
        lastHeard: t,
        lastSent: t,
        kart: -1,
        loaded: false,
        resuming: false,
        expectedUntil: 0,
      };
      guests.push(g);
    }
    // Someone who comes back may have changed their name or pilot while nobody was there to be told.
    authority.setProfile(g.id, { name, pilot });
    bind(g, link);

    let resume: RaceResume | null = null;
    if (race && !race.ended) {
      if (g.kart >= 0 && world && world.karts[g.kart]?.control !== 'remote') {
        // Our computer driver has the kart. A finished kart stays finished; otherwise the guest
        // takes it back the moment its first snapshot arrives.
        if (kartFinished(g.kart)) g.kart = -1;
        else g.resuming = true;
      }
      g.loaded = true;
      resume = { setup: race.setup, kart: g.kart, goAt: race.goAt };
      if (g.resuming) resume.driven = true;
    }
    send(g, { t: 'welcome', you: g.id, room: roomView(), hostTime: now(), race: resume });
    if (race && resume) for (const ev of race.log) send(g, { t: 'ev', raceId: race.raceId, ev });
    // Arrived (or came back) after the flag fell: the results everyone else is looking at.
    if (lastEnd && authority.state.phase === 'results') {
      send(g, { t: 'raceEnd', raceId: lastEnd.raceId, results: lastEnd.results, room: roomView() });
    }
  };

  const onStranger = (link: Link): void => {
    if (closed) {
      link.close();
      return;
    }
    strangers.set(link, now());
    link.onMessage = (_channel, data) => {
      const msg = parseGuestMsg(data);
      if (msg?.t !== 'hello') return;
      try {
        onHello(link, msg.name, msg.pilot, msg.token, msg.v, msg.seat);
      } catch (error) {
        problem('letting a guest in', error);
        // Same as above: never let one connection break the room.
      }
    };
    link.onClose = () => strangers.delete(link);
  };

  // ---- messages from guests ---------------------------------------------------------------------

  const onGuestData = (g: Guest, data: WireData): void => {
    g.lastHeard = now();
    if (typeof data !== 'string') return onSnapshot(g, data);
    const msg = parseGuestMsg(data);
    if (!msg) return;
    switch (msg.t) {
      case 'setMe':
        if (msg.name !== undefined || msg.pilot !== undefined) {
          const patch: { name?: string; pilot?: PilotId } = {};
          if (msg.name) patch.name = msg.name;
          if (msg.pilot) patch.pilot = msg.pilot;
          authority.setProfile(g.id, patch);
        }
        break;
      case 'sync':
        send(g, { t: 'syncAck', c: msg.c, h: now() });
        break;
      case 'loaded':
        if (race && msg.raceId === race.raceId) {
          g.loaded = true;
          maybeGo();
        }
        break;
      case 'ev':
        onGuestEvent(g, msg.raceId, msg.ev);
        break;
      case 'pick':
        authority.pick(g.id, msg.card);
        break;
      case 'bye':
        drop(g, true);
        break;
      case 'hello':
        break;
    }
  };

  const onGuestEvent = (g: Guest, raceId: number, ev: NetEvent): void => {
    if (!race || race.ended || raceId !== race.raceId || g.kart < 0 || g.resuming) return;
    // A guest speaks only for its own kart (or reports the end of an entity that reached it).
    const owner = eventOwner(ev);
    if (owner !== 'any' && owner !== g.kart) return;
    incoming.push(ev);
    if (ev.e === 'lap' || ev.e === 'finish') race.log.push(ev);
    broadcast({ t: 'ev', raceId, ev }, g);
  };

  const onSnapshot = (g: Guest, data: WireData): void => {
    if (!race || race.ended || g.kart < 0) return;
    const packet = decodeSnapshots(data);
    if (!packet || packet.raceId !== (race.raceId & 0xffff) || packet.karts.length !== 1) return;
    const snap = packet.karts[0]!;
    if (snap.kart !== g.kart) return;
    if (g.resuming) {
      g.resuming = false;
      world?.setControl(g.kart, 'remote');
    }
    remote.push(snap);
    // Pass it on at once: waiting for our own send tick would add up to 50 ms of staleness.
    for (const other of guests) if (other !== g && other.link) other.link.send('fast', data);
  };

  // ---- race lifecycle ---------------------------------------------------------------------------

  const begin = (): void => {
    const setup = authority.beginRace(options.seed ?? (Math.random() * 0x7fffffff) | 0);
    race = {
      setup,
      raceId: setup.raceId,
      startedAt: now(),
      goAt: 0,
      hostLoaded: false,
      hostLoadedAt: 0,
      ended: false,
      log: [],
    };
    world = null;
    incoming = [];
    lastEnd = null;
    remote.reset();
    const controls: KartControl[] = [];
    let mine = -1;
    for (const g of guests) {
      g.kart = -1;
      g.loaded = false;
      g.resuming = false;
    }
    for (const k of setup.karts) {
      const g = guests.find((x) => x.id === k.entrant);
      if (g) g.kart = k.id;
      if (k.entrant === HOST) {
        mine = k.id;
        controls[k.id] = options.autopilot ? 'ai' : 'local';
      } else {
        // A seat whose player is away is driven by a computer driver until they are back.
        controls[k.id] = g?.link ? 'remote' : 'ai';
      }
    }
    for (const g of guests) send(g, { t: 'raceInit', setup, kart: g.kart });
    session.handlers.raceInit?.(setup, mine, controls);
  };

  /** Sends GO once the host and every connected racer have loaded, or the wait has run out. */
  const maybeGo = (): void => {
    if (!race || race.goAt !== 0 || race.ended || !race.hostLoaded) return;
    const waiting = guests.some((g) => g.link && g.kart >= 0 && !g.loaded);
    // Not for ever — but a host whose own load was the slow one could not hear anyone meanwhile:
    // whatever the guests said while it was busy gets a moment to be heard first.
    const t = now();
    if (waiting && (t - race.startedAt < NET.loadTimeoutMs || t - race.hostLoadedAt < NET.loadHearMs)) return;
    // Starting without someone who is still loading: a computer driver has their kart from the
    // grid until their device is in step, instead of the kart standing on the line.
    for (const g of guests) {
      if (!g.link || g.kart < 0 || g.loaded) continue;
      world?.setControl(g.kart, 'ai');
      g.resuming = true;
    }
    authority.raceStarted();
    race.goAt = now() + (options.goDelayMs ?? NET.goDelayMs);
    broadcast({ t: 'raceGo', raceId: race.raceId, goAt: race.goAt });
    session.handlers.raceGo?.(race.goAt);
  };

  const sendSnapshots = (w: IWorld, r: Race): void => {
    if (!guests.some((g) => g.link)) return;
    const list: KartSnapshot[] = [];
    for (const k of w.karts) {
      if (k.control === 'remote') continue;
      list.push({ kart: k.id, time: w.time, state: w.getNetState(k.id, makeKartNetState()) });
    }
    if (list.length === 0) return;
    const packet = encodeSnapshots(r.raceId, list);
    for (const g of guests) g.link?.send('fast', packet);
  };

  const endRace = (w: IWorld, r: Race): void => {
    const results = w.results();
    r.ended = true;
    lastEnd = { raceId: r.raceId, results };
    authority.endRace(results);
    const room = roomView();
    broadcast({ t: 'raceEnd', raceId: r.raceId, results, room });
    session.handlers.raceEnd?.(results, room);
  };

  // ---- housekeeping -----------------------------------------------------------------------------

  const housekeeping = (): void => {
    if (closed) return;
    const t = now();
    // No housekeeping for this long means the page was frozen (a phone that locked its screen):
    // the guests may have given this host up and re-formed the room under another.
    if (port && t - lastHousekeeping > NET.hostGoneMs && lastHousekeeping !== -Infinity) doubt = true;
    // It was this device that stood still (loading a track, a locked phone): the guests get a
    // moment to be heard before their silence is held against them.
    if (lastHousekeeping !== -Infinity && t - lastHousekeeping >= NET.frozenMs) {
      const least = t - (NET.guestGoneMs - NET.frozenMs);
      for (const g of guests) if (g.link && g.lastHeard < least) g.lastHeard = least;
    }
    lastHousekeeping = t;
    authority.update(t);
    for (const g of guests.slice()) {
      if (!g.link) continue;
      // A device that is loading the race can say nothing until that is done.
      const loading = race !== null && !race.ended && g.kart >= 0 && !g.loaded;
      const patience = loading ? NET.loadTimeoutMs + NET.loadGuestExtraMs : NET.guestGoneMs;
      if (t - g.lastHeard > patience || !g.link.open) drop(g);
      // An unasked-for clock reading doubles as the host's heartbeat.
      else if (t - g.lastSent >= NET.heartbeatMs) send(g, { t: 'syncAck', c: -1, h: t });
    }
    for (const [link, since] of strangers) {
      if (t - since > NET.helloTimeoutMs) {
        strangers.delete(link);
        detach(link);
        link.close();
      }
    }
    for (let i = lingering.length - 1; i >= 0; i--) {
      if (t >= lingering[i]!.at) {
        lingering[i]!.link.close();
        lingering.splice(i, 1);
      }
    }
    // After a handover: someone who has not found the new host by now is treated as dropped.
    for (const g of guests.slice()) {
      if (g.link || g.expectedUntil === 0 || t < g.expectedUntil) continue;
      g.expectedUntil = 0;
      authority.dropPlayer(g.id);
    }
    // Seats nobody is coming back to are forgotten once the room is back in the lobby.
    if (authority.state.phase === 'lobby') {
      for (const g of guests.slice()) if (!g.link && g.expectedUntil === 0) forget(g);
    }
    maybeGo();
    if (doubt) {
      doubt = false;
      options.onDoubt?.();
    }
  };

  const shutDown = (): void => {
    if (closed) return;
    closed = true;
    broadcast({ t: 'bye' });
    for (const g of guests) if (g.link) detach(g.link);
    for (const open of ports) open.close();
    removePageHide();
  };

  // A page that is going away says so, which lets guests react at once instead of after 4 s.
  const onPageHide = (): void => shutDown();
  const page = globalThis as {
    addEventListener?: (type: string, fn: (event?: { persisted?: boolean }) => void) => void;
    removeEventListener?: (type: string, fn: (event?: { persisted?: boolean }) => void) => void;
  };
  const removePageHide = (): void => page.removeEventListener?.('pagehide', onPageHide);
  if (port) page.addEventListener?.('pagehide', onPageHide);

  /**
   * The browser kept the page after all and shows it again (Back, then Forward). The room ended when the
   * page went away, and its guests have moved on: say so instead of showing a lobby nobody can reach.
   */
  const onPageShow = (event?: { persisted?: boolean }): void => {
    if (!event?.persisted || !closed) return;
    page.removeEventListener?.('pageshow', onPageShow);
    status.state = 'offline';
    session.handlers.closed?.('host-left', PAGE_LEFT_TEXT);
  };
  if (port) page.addEventListener?.('pageshow', onPageShow);

  // ---- the session ------------------------------------------------------------------------------

  const session: RoomSession = {
    role,
    myPlayerId: HOST,
    get room() {
      return roomView();
    },
    status,
    handlers: {} as SessionHandlers,
    hostNow: now,

    setProfile(patch) {
      authority.setProfile(HOST, patch);
    },
    pickUpgrade(card) {
      authority.pick(HOST, card);
    },
    leave() {
      if (closed) return;
      shutDown();
      page.removeEventListener?.('pageshow', onPageShow);
      status.state = 'offline';
      session.handlers.closed?.('left', '');
    },
    setSettings(patch) {
      authority.setSettings(patch);
    },
    startRace() {
      const phase = authority.state.phase;
      if (closed || phase === 'loading' || phase === 'racing') return;
      begin();
    },
    advance() {
      if (closed) return;
      if (authority.advance(now()) === 'loading') begin();
    },
    kick(playerId) {
      const g = guests.find((x) => x.id === playerId);
      if (!g) return;
      if (g.proof) kicked.add(g.proof);
      proofsChanged = true;
      if (g.link) {
        send(g, { t: 'kick' });
        closeSoon(g.link);
        g.link = null;
      }
      takeKart(g);
      forget(g);
      authority.removePlayer(g.id);
      maybeGo();
    },

    attachWorld(w) {
      world = w;
      if (!w || !race) return;
      // Anyone who dropped between raceInit and now: their kart is ours to drive.
      for (const g of guests) if (!g.link && g.kart >= 0) w.setControl(g.kart, 'ai');
    },
    raceLoaded(raceId) {
      if (!race || raceId !== race.raceId) return;
      if (!race.hostLoaded) race.hostLoadedAt = now();
      race.hostLoaded = true;
      maybeGo();
    },
    beforeStep() {
      if (!world || !race) return;
      if (incoming.length > 0) {
        const events = incoming;
        incoming = [];
        for (const ev of events) {
          try {
            world.applyRemoteEvent(ev);
          } catch (error) {
            // An event the simulation cannot digest is skipped.
            problem('applying an event from a guest', error);
          }
        }
      }
      remote.apply(world);
    },
    afterStep() {
      if (!world || !race || race.ended) return;
      for (const ev of world.drainNetEvents()) {
        if (ev.e === 'lap' || ev.e === 'finish') race.log.push(ev);
        broadcast({ t: 'ev', raceId: race.raceId, ev });
      }
      if (race.goAt !== 0) {
        if (world.tick % SNAPSHOT_EVERY === 0) sendSnapshots(world, race);
        if (world.isOver()) endRace(world, race);
      }
      if (now() - lastHousekeeping >= 250) housekeeping();
    },
    update() {
      housekeeping();
    },

    addPort(extra, onLost) {
      if (closed) {
        extra.close();
        return;
      }
      ports.push(extra);
      extra.onGuest = onStranger;
      extra.onError = () => {
        const i = ports.indexOf(extra);
        if (i < 0) return;
        ports.splice(i, 1);
        extra.close();
        onLost();
      };
    },
  };

  authority.onChange = () => {
    const room = roomView();
    broadcast({ t: 'room', room });
    session.handlers.room?.(room);
  };
  if (options.adopted) {
    // The room as it was, with this device now its host. Everyone else has to find their way
    // here; until they do (or the wait runs out) their seats are kept as they are.
    const known = authority.state.proofs ?? {};
    for (const id of Object.keys(known)) if (isProof(known[id])) proofs.set(id, known[id]!);
    for (const banned of authority.state.banned ?? []) if (isProof(banned)) kicked.add(banned);
    const t = now();
    const until = t + (options.expectMs ?? NET.regroupMs);
    for (const p of authority.state.players) {
      if (p.id === HOST) continue;
      guests.push({
        id: p.id,
        proof: proofs.get(p.id) ?? '',
        link: null,
        lastHeard: t,
        lastSent: t,
        kart: -1,
        loaded: false,
        resuming: false,
        expectedUntil: p.connected ? until : 0,
      });
    }
    // Changed while there was no host to be told.
    authority.setProfile(HOST, { name: cleanName(profile.name), pilot: profile.pilot });
  } else {
    if (port) {
      // The host's own seat has a token too: should the room move on without this device (its
      // page was frozen, its network dropped), the token is how it gets its seat back as a guest.
      const store = options.storage === undefined ? defaultTokenStore() : options.storage;
      proofs.set(HOST, proofFor(loadToken(store, port.roomCode)));
    }
    authority.addPlayer({
      id: HOST,
      name: cleanName(profile.name) || DEFAULT_NAME,
      pilot: profile.pilot,
      host: true,
    });
  }
  if (port) {
    port.onGuest = onStranger;
    port.onError = (error) => {
      status.error = `New players cannot join right now (${error.message}).`;
      session.handlers.status?.(status);
    };
    port.onRestored = () => {
      status.error = null;
      session.handlers.status?.(status);
    };
  }
  return session;
}
