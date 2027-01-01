/**
 * The fast channel's binary format: kart snapshots in a compact fixed layout (design §9.2).
 * Like everything from another device, a packet is checked as it is decoded; anything off comes
 * back as null and is dropped.
 */
import type { WireData } from '@/core/net';
import { makeKartNetState, type KartNetState } from '@/core/sim';
import { MAX_KARTS, type ItemId } from '@/core/types';

/** Bumped whenever the byte layout below changes. A packet with another version is dropped. */
export const SNAPSHOT_VERSION = 1;
/** Header: version u8, kart count u8, race id u16 (low 16 bits). */
export const SNAPSHOT_HEADER_BYTES = 4;
/**
 * One kart, little-endian, 42 bytes:
 *    0 kart u8            1 item u8           2 flags u16 (KF_*)
 *    4 lap u8             5 ribbon u8         6 drift tier u8        7 steer i8 (x127)
 *    8 time i32 — host clock relative to GO, in units of 0.1 ms (negative during the countdown)
 *   12 position 3 x f32 (m)
 *   24 velocity 3 x i16 (cm/s)
 *   30 heading  3 x i16 (unit vector x 32767)
 *   36 yaw rate i16 (mrad/s)
 *   38 progress f32 (m)
 */
export const SNAPSHOT_KART_BYTES = 42;

export interface KartSnapshot {
  kart: number;
  /** The moment the state was true: seconds on the host clock since GO (the owner's race time). */
  time: number;
  state: KartNetState;
}

export interface SnapshotPacket {
  /** Low 16 bits of the race id. */
  raceId: number;
  karts: KartSnapshot[];
}

const MAX_COORD = 1e5;
const clampInt = (v: number, lo: number, hi: number): number =>
  v >= lo ? (v <= hi ? Math.round(v) : hi) : lo;
/** Clamps, and turns NaN into 0 so that nothing non-finite is ever written. */
const i16 = (v: number): number => (Number.isFinite(v) ? clampInt(v, -32767, 32767) : 0);

export function encodeSnapshots(raceId: number, karts: readonly KartSnapshot[]): ArrayBuffer {
  const buffer = new ArrayBuffer(SNAPSHOT_HEADER_BYTES + karts.length * SNAPSHOT_KART_BYTES);
  const view = new DataView(buffer);
  view.setUint8(0, SNAPSHOT_VERSION);
  view.setUint8(1, karts.length);
  view.setUint16(2, raceId & 0xffff, true);
  let o = SNAPSHOT_HEADER_BYTES;
  for (const { kart, time, state: s } of karts) {
    view.setUint8(o, kart);
    view.setUint8(o + 1, clampInt(s.item, 0, 255));
    view.setUint16(o + 2, s.flags & 0xffff, true);
    view.setUint8(o + 4, clampInt(s.lap, 0, 255));
    view.setUint8(o + 5, clampInt(s.ribbon, 0, 255));
    view.setUint8(o + 6, clampInt(s.driftTier, 0, 3));
    view.setInt8(o + 7, clampInt(s.steer * 127, -127, 127) || 0);
    view.setInt32(o + 8, clampInt(time * 10000, -2147483647, 2147483647) || 0, true);
    view.setFloat32(o + 12, s.pos.x, true);
    view.setFloat32(o + 16, s.pos.y, true);
    view.setFloat32(o + 20, s.pos.z, true);
    view.setInt16(o + 24, i16(s.vel.x * 100), true);
    view.setInt16(o + 26, i16(s.vel.y * 100), true);
    view.setInt16(o + 28, i16(s.vel.z * 100), true);
    view.setInt16(o + 30, i16(s.fwd.x * 32767), true);
    view.setInt16(o + 32, i16(s.fwd.y * 32767), true);
    view.setInt16(o + 34, i16(s.fwd.z * 32767), true);
    view.setInt16(o + 36, i16(s.yawRate * 1000), true);
    view.setFloat32(o + 38, s.progress, true);
    o += SNAPSHOT_KART_BYTES;
  }
  return buffer;
}

/**
 * Decodes a snapshot packet, or returns null if anything about it is off: wrong version or size,
 * a kart id out of range or repeated, a position or progress that is not a sane finite number,
 * a heading that is not a direction.
 */
export function decodeSnapshots(data: WireData | ArrayBufferView): SnapshotPacket | null {
  let view: DataView;
  if (data instanceof ArrayBuffer) view = new DataView(data);
  else if (ArrayBuffer.isView(data)) view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  else return null;
  if (view.byteLength < SNAPSHOT_HEADER_BYTES || view.getUint8(0) !== SNAPSHOT_VERSION) return null;
  const count = view.getUint8(1);
  if (
    count < 1 ||
    count > MAX_KARTS ||
    view.byteLength !== SNAPSHOT_HEADER_BYTES + count * SNAPSHOT_KART_BYTES
  )
    return null;
  const packet: SnapshotPacket = { raceId: view.getUint16(2, true), karts: [] };
  let seen = 0;
  let o = SNAPSHOT_HEADER_BYTES;
  for (let i = 0; i < count; i++, o += SNAPSHOT_KART_BYTES) {
    const kart = view.getUint8(o);
    if (kart >= MAX_KARTS || seen & (1 << kart)) return null;
    seen |= 1 << kart;
    const s = makeKartNetState();
    const item = view.getUint8(o + 1);
    const driftTier = view.getUint8(o + 6);
    if (item > 9 || driftTier > 3) return null;
    s.item = item as ItemId;
    s.flags = view.getUint16(o + 2, true);
    s.lap = view.getUint8(o + 4);
    s.ribbon = view.getUint8(o + 5);
    s.driftTier = driftTier;
    s.steer = view.getInt8(o + 7) / 127;
    const time = view.getInt32(o + 8, true) / 10000;
    s.pos.x = view.getFloat32(o + 12, true);
    s.pos.y = view.getFloat32(o + 16, true);
    s.pos.z = view.getFloat32(o + 20, true);
    s.progress = view.getFloat32(o + 38, true);
    if (!(Math.abs(s.pos.x) < MAX_COORD && Math.abs(s.pos.y) < MAX_COORD && Math.abs(s.pos.z) < MAX_COORD))
      return null;
    if (!(Math.abs(s.progress) < 1e6)) return null;
    s.vel.x = view.getInt16(o + 24, true) / 100;
    s.vel.y = view.getInt16(o + 26, true) / 100;
    s.vel.z = view.getInt16(o + 28, true) / 100;
    const fx = view.getInt16(o + 30, true);
    const fy = view.getInt16(o + 32, true);
    const fz = view.getInt16(o + 34, true);
    const len = Math.hypot(fx, fy, fz);
    if (len < 16000) return null;
    s.fwd.x = fx / len;
    s.fwd.y = fy / len;
    s.fwd.z = fz / len;
    s.yawRate = view.getInt16(o + 36, true) / 1000;
    packet.karts.push({ kart, time, state: s });
  }
  return packet;
}
