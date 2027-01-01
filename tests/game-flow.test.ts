import { describe, expect, it } from 'vitest';
import type { AppState } from '@/core/app';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, TransportError, type LobbyState } from '@/core/net';
import { parseFlags } from '@/core/flags';
import { debugLines, formatDiagnostics, type DiagnosticsInput } from '@/game/diagnostics';
import {
  closedMessage,
  CONNECT_FAILED,
  connectErrorMessage,
  makeRoomCode,
  menuLineup,
  normalizeRoomCode,
  screenForRoom,
  shareLink,
} from '@/game/flow';

describe('screenForRoom', () => {
  it('sends a solo player to the setup screen and everyone else to the lobby', () => {
    expect(screenForRoom('lobby', 'solo', 'results', true)).toBe('setup');
    expect(screenForRoom('lobby', 'host', 'results', true)).toBe('lobby');
    expect(screenForRoom('lobby', 'guest', 'podium', false)).toBe('lobby');
  });

  it('follows the cup into the draft and the podium', () => {
    expect(screenForRoom('draft', 'guest', 'results', true)).toBe('draft');
    expect(screenForRoom('podium', 'host', 'results', true)).toBe('podium');
  });

  it('leaves the race screens to the race itself', () => {
    expect(screenForRoom('loading', 'solo', 'setup', false)).toBe('setup');
    expect(screenForRoom('loading', 'host', 'loading', true)).toBe('loading');
    expect(screenForRoom('racing', 'guest', 'race', true)).toBe('race');
    expect(screenForRoom('results', 'solo', 'race', true)).toBe('race');
    expect(screenForRoom('results', 'guest', 'results', true)).toBe('results');
  });

  it('shows the spinner between cup races', () => {
    expect(screenForRoom('loading', 'guest', 'draft', false)).toBe('loading');
    expect(screenForRoom('loading', 'host', 'results', false)).toBe('loading');
  });

  it('keeps a late joiner in the lobby while others race', () => {
    expect(screenForRoom('racing', 'guest', 'join', false)).toBe('lobby');
    expect(screenForRoom('racing', 'guest', 'lobby', false)).toBe('lobby');
    expect(screenForRoom('results', 'guest', 'lobby', false)).toBe('lobby');
  });
});

describe('wording', () => {
  it('turns connection failures into one friendly sentence', () => {
    expect(CONNECT_FAILED).toMatch(/meeting service/);
    expect(connectErrorMessage(new TransportError('signaling', 'ws closed 1006'))).toBe(CONNECT_FAILED);
    expect(connectErrorMessage(new Error('boom'))).toBe('Could not connect - try again.');
    expect(connectErrorMessage(undefined)).toBe('Could not connect - try again.');
    expect(connectErrorMessage(new TransportError('room-not-found', 'x'))).toMatch(/could not be found/);
    expect(connectErrorMessage(new TransportError('unreachable', 'x'))).toMatch(/networks cannot connect directly/);
    expect(connectErrorMessage(new TransportError('timeout', 'x'))).toMatch(/did not answer/);
    expect(connectErrorMessage(new TransportError('load-failed', 'x'))).toBe(
      'The game was updated. Reload the page to play with friends.',
    );
    expect(connectErrorMessage(new TransportError('offline', 'x'))).toMatch(/offline/);
    expect(connectErrorMessage(new TransportError('unsupported', 'x'))).toMatch(/browser cannot/);
    expect(connectErrorMessage({ reason: 'full' })).toBe('That race is full.');
    expect(connectErrorMessage({ reason: 'version' })).toMatch(/reload/);
    for (const kind of ['signaling', 'room-not-found', 'unreachable', 'timeout', 'closed'] as const) {
      expect(connectErrorMessage(new TransportError(kind, 'internal detail'))).not.toContain('internal detail');
    }
  });

  it('explains why a session ended, unless the player left', () => {
    expect(closedMessage('left', 'whatever')).toBe('');
    expect(closedMessage('kicked', '')).toMatch(/removed/);
    expect(closedMessage('host-left', '')).toMatch(/host left/i);
    expect(closedMessage('error', '')).toMatch(/connection/i);
    expect(closedMessage('host-left', 'Host connection lost')).toBe('Host connection lost');
  });
});

describe('room codes and links', () => {
  it('makes codes from the unambiguous alphabet', () => {
    let seed = 1;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 50; i++) {
      const code = makeRoomCode(random);
      expect(code).toHaveLength(ROOM_CODE_LENGTH);
      for (const ch of code) expect(ROOM_CODE_ALPHABET).toContain(ch);
      expect(parseFlags(`?r=${code}`).room).toBe(code);
    }
    expect(makeRoomCode(() => 1)).toHaveLength(ROOM_CODE_LENGTH);
  });

  it('accepts what a link can carry and nothing else', () => {
    expect(normalizeRoomCode(' abq7k ')).toBe('ABQ7K');
    expect(normalizeRoomCode('ab')).toBeNull();
    expect(normalizeRoomCode('ABCDEFGHJ')).toBeNull();
    expect(normalizeRoomCode('<b>')).toBeNull();
  });

  it('forgives what a chat app or a person adds to a link', () => {
    for (const raw of ['ABQ7K.', 'ABQ7K)', '"abq7k"', 'ABQ7K\u200b', '\u2060ABQ7K!', 'ABQ7K\u2026']) {
      expect(normalizeRoomCode(raw), JSON.stringify(raw)).toBe('ABQ7K');
      expect(parseFlags(`?r=${encodeURIComponent(raw)}`).room, JSON.stringify(raw)).toBe('ABQ7K');
    }
    expect(parseFlags('?r=').room).toBeNull();
    expect(parseFlags('?r=...').room).toBeNull();
  });

  it('builds a link the game itself can read back', () => {
    const link = shareLink('https://example.org/racing/', 'ABQ7K');
    expect(link).toBe('https://example.org/racing/?r=ABQ7K');
    expect(parseFlags(new URL(link).search).room).toBe('ABQ7K');
  });
});

describe('menuLineup', () => {
  const me = { name: 'Ada', pilot: 'nova' as const };
  it('is this device alone without a room', () => {
    expect(menuLineup(null, me)).toEqual([{ pilot: 'nova', seat: 0, name: 'Ada' }]);
  });
  it('is the room once there is one', () => {
    const room = {
      players: [
        { id: 'a', seat: 2, name: 'Bo', pilot: 'rook', host: true, connected: true },
        { id: 'b', seat: 0, name: 'Cy', pilot: 'pix', host: false, connected: true },
      ],
    } as LobbyState;
    expect(menuLineup(room, me)).toEqual([
      { pilot: 'rook', seat: 2, name: 'Bo' },
      { pilot: 'pix', seat: 0, name: 'Cy' },
    ]);
  });
});

describe('diagnostics', () => {
  const input: DiagnosticsInput = {
    state: {
      screen: 'race',
      overlay: 'none',
      mode: 'guest',
      isTouch: true,
      net: { state: 'online', error: null, hostSilent: true, rttMs: 41.6 },
    } as AppState,
    fps: 57.6,
    render: { fps: 58, drawCalls: 42, triangles: 31000, quality: 'medium', resolutionScale: 0.85 },
    steps: 1,
    race: 'megacity, 8 karts, racing, 0:12.50',
    query: '?r=ABQ7K&debug=1',
    device: ['browser: TestBrowser/1.0'],
    problems: ['error: boom'],
  };

  it('lists what a tester needs, without the room code', () => {
    const text = formatDiagnostics(input);
    for (const part of ['58 fps', 'medium', '85%', '42', '31000', 'online', '42 ms', 'host silent', 'megacity', 'touch', 'TestBrowser', 'boom', 'debug=1']) {
      expect(text).toContain(part);
    }
    expect(text).not.toContain('ABQ7K');
    expect(formatDiagnostics({ ...input, problems: [] })).toContain('problems: none');
  });

  it('fits the debug readout in a few short lines', () => {
    const lines = debugLines(input);
    expect(lines.length).toBeLessThanOrEqual(6);
    expect(lines.join('\n')).toContain('58 fps');
    expect(lines.join('\n')).toContain('1 steps/frame');
  });
});
