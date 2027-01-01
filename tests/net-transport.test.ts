import { describe, expect, it } from 'vitest';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@/core/net';
import { NET } from '@/config';
import { isRoomCode, normalizeRoomCode, randomRoomCode, randomToken } from '@/net/transport/codes';
import { decodeFrame, encodeFastReady, encodeFrame } from '@/net/transport/framing';
import { errorKindFor } from '@/net/transport/peer';

function bytes(...values: number[]): ArrayBuffer {
  return new Uint8Array(values).buffer;
}

function listOf(buffer: unknown): number[] {
  expect(buffer).toBeInstanceOf(ArrayBuffer);
  return [...new Uint8Array(buffer as ArrayBuffer)];
}

describe('room codes', () => {
  it('makes codes of the right length from the unambiguous alphabet', () => {
    for (let i = 0; i < 500; i++) {
      const code = randomRoomCode();
      expect(code).toHaveLength(ROOM_CODE_LENGTH);
      expect(isRoomCode(code)).toBe(true);
    }
  });

  it('uses the whole alphabet and does not repeat itself', () => {
    const seen = new Set<string>();
    const codes = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const code = randomRoomCode();
      codes.add(code);
      for (const character of code) seen.add(character);
    }
    expect(seen.size).toBe(ROOM_CODE_ALPHABET.length);
    expect(codes.size).toBeGreaterThan(395);
  });

  it('builds the code from the random source it is given', () => {
    let next = 0;
    const code = randomRoomCode((limit) => {
      expect(limit).toBe(ROOM_CODE_ALPHABET.length);
      return next++;
    });
    expect(code).toBe(ROOM_CODE_ALPHABET.slice(0, ROOM_CODE_LENGTH));
  });

  it('accepts only real codes', () => {
    expect(isRoomCode('ABCDE')).toBe(true);
    expect(isRoomCode('AB3K7')).toBe(true);
    expect(isRoomCode('ABCD')).toBe(false);
    expect(isRoomCode('ABCDEF')).toBe(false);
    expect(isRoomCode('abcde')).toBe(false);
    for (const lookAlike of ['0', 'O', '1', 'I', 'L', '5', 'S', '2', 'Z']) {
      expect(isRoomCode(`ABC${lookAlike}D`)).toBe(false);
    }
    expect(isRoomCode('AB/DE')).toBe(false);
    expect(isRoomCode(12345)).toBe(false);
    expect(isRoomCode(null)).toBe(false);
  });

  it('forgives case, spaces and dashes in what a person types', () => {
    expect(normalizeRoomCode('ab3k7')).toBe('AB3K7');
    expect(normalizeRoomCode('  ab3-k7 \n')).toBe('AB3K7');
    expect(normalizeRoomCode('AB 3K 7')).toBe('AB3K7');
    expect(normalizeRoomCode('ABOK7')).toBeNull();
    expect(normalizeRoomCode('AB3K')).toBeNull();
    expect(normalizeRoomCode('')).toBeNull();
    expect(normalizeRoomCode('<b>AB3K7</b>')).toBeNull();
  });

  it('turns into a broker id that PeerJS accepts', () => {
    const id = NET.roomIdPrefix + randomRoomCode();
    // PeerJS ids: letters and digits, with single dashes or underscores inside.
    expect(id).toMatch(/^[A-Za-z0-9]+(?:[ _-][A-Za-z0-9]+)*$/);
    expect(id.startsWith('nebula-dash-1-')).toBe(true);
  });

  it('makes link names of letters and digits', () => {
    expect(randomToken()).toMatch(/^[a-z0-9]{12}$/);
    expect(randomToken(20)).toHaveLength(20);
    expect(randomToken()).not.toBe(randomToken());
  });
});

describe('frames on the reliable channel', () => {
  it('leaves reliable text untouched', () => {
    const text = '{"t":"hello","name":"Zoë ✦"}';
    expect(encodeFrame('reliable', text)).toBe(text);
    expect(decodeFrame(text)).toEqual({ kind: 'data', channel: 'reliable', data: text });
  });

  it('carries reliable bytes', () => {
    const frame = encodeFrame('reliable', bytes(1, 2, 250));
    const decoded = decodeFrame(frame);
    expect(decoded?.kind).toBe('data');
    if (decoded?.kind !== 'data') return;
    expect(decoded.channel).toBe('reliable');
    expect(listOf(decoded.data)).toEqual([1, 2, 250]);
  });

  it('carries fast bytes when the lossy channel cannot be used', () => {
    const packet = bytes(0, 255, 3, 0, 7);
    const frame = encodeFrame('fast', packet);
    expect(frame).toBeInstanceOf(ArrayBuffer);
    expect((frame as ArrayBuffer).byteLength).toBe(6);
    const decoded = decodeFrame(frame);
    if (decoded?.kind !== 'data') throw new Error('not a data frame');
    expect(decoded.channel).toBe('fast');
    expect(listOf(decoded.data)).toEqual([0, 255, 3, 0, 7]);
    // The original is not touched and the result is a copy.
    expect(listOf(packet)).toEqual([0, 255, 3, 0, 7]);
  });

  it('carries fast text, whatever the characters', () => {
    const decoded = decodeFrame(encodeFrame('fast', 'snäp ✦ 🚀'));
    expect(decoded).toEqual({ kind: 'data', channel: 'fast', data: 'snäp ✦ 🚀' });
  });

  it('carries empty messages', () => {
    expect(decodeFrame(encodeFrame('fast', ''))).toEqual({ kind: 'data', channel: 'fast', data: '' });
    const decoded = decodeFrame(encodeFrame('fast', new ArrayBuffer(0)));
    if (decoded?.kind !== 'data') throw new Error('not a data frame');
    expect(listOf(decoded.data)).toEqual([]);
  });

  it('tells the ready signal apart from data', () => {
    expect(decodeFrame(encodeFastReady())).toEqual({ kind: 'fast-ready' });
    // A reliable binary message that happens to start with the same byte is still data.
    const decoded = decodeFrame(encodeFrame('reliable', bytes(3)));
    if (decoded?.kind !== 'data') throw new Error('not a data frame');
    expect(listOf(decoded.data)).toEqual([3]);
  });

  it('ignores anything that is not a frame', () => {
    expect(decodeFrame(new ArrayBuffer(0))).toBeNull();
    expect(decodeFrame(bytes(9, 1, 2))).toBeNull();
    expect(decodeFrame(bytes(3, 1))).toBeNull();
    expect(decodeFrame(null)).toBeNull();
    expect(decodeFrame(42)).toBeNull();
    expect(decodeFrame({ t: 'msg' })).toBeNull();
    expect(decodeFrame(new Uint8Array([1, 2]))).toBeNull();
  });
});

describe('broker errors', () => {
  it('map to what the player can do about them', () => {
    expect(errorKindFor('peer-unavailable')).toBe('room-not-found');
    expect(errorKindFor('unavailable-id')).toBe('closed');
    expect(errorKindFor('browser-incompatible')).toBe('unsupported');
    expect(errorKindFor('webrtc')).toBe('unreachable');
    for (const type of ['network', 'server-error', 'socket-error', 'socket-closed', 'ssl-unavailable']) {
      expect(errorKindFor(type)).toBe('signaling');
    }
  });
});
