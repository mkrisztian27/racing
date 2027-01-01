/**
 * A bench for the transports: host a room, join it from another tab or browser, push messages through and
 * watch what arrives. e2e/net-transport.cjs drives the same functions through `window.__t`.
 *
 * Open it with the dev server: /tools/net-test/index.html   (add ?fast=0 to keep the lossy channel closed)
 */
import type { Channel, HostPort, Link, Transport, WireData } from '@/core/net';
import { TransportError } from '@/core/net';
import {
  createLocalTransport,
  createPeerTransport,
  linkDiagnostics,
  type LinkDiagnostics,
} from '@/net/transport';

type Kind = 'local' | 'peer';

interface LinkRecord {
  link: Link;
  texts: Record<Channel, string[]>;
  /** The number carried by each binary message, in arrival order (-1 = not one of ours). */
  numbers: Record<Channel, number[]>;
  closes: string[];
}

type Outcome<T> = ({ ok: true } & T) | { ok: false; kind: string; message: string; ms: number };

const params = new URLSearchParams(location.search);
const transports: Record<Kind, Transport> = {
  local: createLocalTransport(),
  peer: createPeerTransport({ fastChannel: params.get('fast') !== '0' }),
};

const links: LinkRecord[] = [];
const log: string[] = [];
let port: HostPort | null = null;
let portErrors: string[] = [];

const BINARY_MARK = 0x4e44; // "ND": tells our test packets from anything else

function note(line: string): void {
  log.push(`${(performance.now() / 1000).toFixed(2)} ${line}`);
  const element = document.querySelector('#log');
  if (element) element.textContent = log.slice(-200).join('\n');
  const state = document.querySelector('#state');
  if (state) {
    state.textContent = `room ${port ? port.roomCode : 'none'}, links ${links.map((r) => (r.link.open ? 'open' : 'closed')).join(' ') || 'none'}`;
  }
}

function numbered(n: number): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(8));
  view.setUint16(0, BINARY_MARK);
  view.setUint32(4, n);
  return view.buffer;
}

function numberIn(data: ArrayBuffer): number {
  if (data.byteLength !== 8) return -1;
  const view = new DataView(data);
  return view.getUint16(0) === BINARY_MARK ? view.getUint32(4) : -1;
}

function adopt(link: Link, role: string): number {
  const record: LinkRecord = {
    link,
    texts: { reliable: [], fast: [] },
    numbers: { reliable: [], fast: [] },
    closes: [],
  };
  const index = links.push(record) - 1;
  link.onMessage = (channel: Channel, data: WireData) => {
    if (typeof data === 'string') record.texts[channel].push(data);
    else record.numbers[channel].push(numberIn(data));
  };
  link.onClose = (reason) => {
    record.closes.push(reason);
    note(`link ${index} closed: ${reason}`);
  };
  note(`link ${index} open (${role}, id ${link.id})`);
  return index;
}

function failure(error: unknown, started: number): { ok: false; kind: string; message: string; ms: number } {
  const ms = Math.round(performance.now() - started);
  const kind = error instanceof TransportError ? error.kind : 'not-a-transport-error';
  const message = error instanceof Error ? error.message : String(error);
  note(`failed after ${ms} ms: ${kind} (${message})`);
  return { ok: false, kind, message, ms };
}

async function host(kind: Kind, code?: string): Promise<Outcome<{ code: string; ms: number }>> {
  const started = performance.now();
  try {
    const opened = await transports[kind].host(code);
    port = opened;
    portErrors = [];
    opened.onGuest = (link) => adopt(link, 'host side');
    opened.onError = (error) => {
      portErrors.push(error.kind);
      note(`room error: ${error.kind} (${error.message})`);
    };
    const ms = Math.round(performance.now() - started);
    note(`hosting ${kind} room ${opened.roomCode} after ${ms} ms`);
    return { ok: true, code: opened.roomCode, ms };
  } catch (error) {
    return failure(error, started);
  }
}

async function join(kind: Kind, code: string): Promise<Outcome<{ link: number; ms: number }>> {
  const started = performance.now();
  try {
    const link = await transports[kind].join(code);
    const ms = Math.round(performance.now() - started);
    note(`joined ${kind} room ${code} after ${ms} ms`);
    return { ok: true, link: adopt(link, 'guest side'), ms };
  } catch (error) {
    return failure(error, started);
  }
}

/** One message on a link. `data` is text, or a number to send as a binary packet. */
function send(index: number, channel: Channel, data: string | number): void {
  links[index]?.link.send(channel, typeof data === 'string' ? data : numbered(data));
}

/**
 * Sends `count` reliable texts ("<tag><i>") and `count` fast binary packets (numbers from..from+count-1),
 * a pair every `everyMs`. Resolves when the last one has been handed over.
 */
function burst(index: number, count: number, tag: string, from = 0, everyMs = 4): Promise<void> {
  return new Promise((resolve) => {
    let i = 0;
    const step = (): void => {
      send(index, 'reliable', `${tag}${i}`);
      send(index, 'fast', from + i);
      i += 1;
      if (i < count) setTimeout(step, everyMs);
      else resolve();
    };
    step();
  });
}

function summary(index: number): {
  open: boolean;
  id: string;
  texts: Record<Channel, string[]>;
  numbers: Record<Channel, number[]>;
  closes: string[];
  diagnostics: LinkDiagnostics | null;
} | null {
  const record = links[index];
  if (!record) return null;
  return {
    open: record.link.open,
    id: record.link.id,
    texts: record.texts,
    numbers: record.numbers,
    closes: record.closes,
    diagnostics: linkDiagnostics(record.link),
  };
}

const bench = {
  host,
  join,
  send,
  burst,
  summary,
  log,
  linkCount: () => links.length,
  roomErrors: () => portErrors,
  closeLink: (index: number) => links[index]?.link.close(),
  closeRoom: () => {
    port?.close();
    port = null;
    note('room closed');
  },
};

declare global {
  interface Window {
    __t: typeof bench;
  }
}
window.__t = bench;

// ---- the buttons, for trying it by hand ----

function selectedKind(): Kind {
  return document.querySelector<HTMLSelectElement>('#kind')?.value === 'peer' ? 'peer' : 'local';
}

function on(id: string, action: () => void): void {
  document.querySelector(`#${id}`)?.addEventListener('click', action);
}

on('host', () => void host(selectedKind()));
on('join', () => void join(selectedKind(), document.querySelector<HTMLInputElement>('#code')?.value ?? ''));
on('burst', () => void burst(links.length - 1, 200, 'm'));
on('close', () => bench.closeLink(links.length - 1));
note('ready');
