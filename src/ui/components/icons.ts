/** Line icons and the small track pictures. All original, all constant strings (see dom.art). */
import type { TrackId, UpgradeId } from '@/core/types';

const line = (body: string): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" focusable="false">${body}</svg>`;

export const ICON = {
  back: line('<path d="M14.5 5l-7 7l7 7"/>'),
  close: line('<path d="M6 6l12 12M18 6L6 18"/>'),
  gear: line(
    '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1"/>',
  ),
  help: line(
    '<circle cx="12" cy="12" r="9.5"/><path d="M9.3 9.3a2.8 2.8 0 1 1 3.9 2.6c-.8.4-1.2.90-1.2 1.9"/><path d="M12 17.2v.100"/>',
  ),
  share: line('<path d="M12 15V3.5M7.5 7.5L12 3l4.5 4.5M5 12.5v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>'),
  qr: line(
    '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2.5M20 14v2.5M14 17.5V20M17.5 20H20M17.5 17h.01"/>',
  ),
  crown:
    '<svg viewBox="0 0 24 24" focusable="false"><path d="M3 18.5L2 7l5.5 4.5L12 4l4.5 7.5L22 7l-1 11.5Z" fill="currentColor"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" focusable="false"><path d="M13.5 1.5L4.5 13.5h6l-1.5 9l10-12.5h-6.5Z" fill="currentColor"/></svg>',
  check: line('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  offline: line('<path d="M3 9a13 13 0 0 1 18 0M6.5 12.5a8 8 0 0 1 11 0M10 16a3 3 0 0 1 4 0M4 3l16 18"/>'),
  copy: line('<rect x="8.5" y="8.5" width="11" height="12" rx="2"/><path d="M5 15.5V5.5a2 2 0 0 1 2-2h8"/>'),
  solo: line('<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>'),
  friends: line(
    '<circle cx="8.5" cy="8.5" r="3.5"/><circle cx="17" cy="9.5" r="2.8"/><path d="M2 20a6.5 6.5 0 0 1 13 0M16 14.5a5 5 0 0 1 6 5"/>',
  ),
  flag: line('<path d="M5 21.5V3.5M5 4.5h13l-3 4l3 4H5"/>'),
  cup: line(
    '<path d="M7 3.5h10v5a5 5 0 0 1-10 0ZM7 5H3.5v1.5A3.5 3.5 0 0 0 7 10M17 5h3.5v1.5A3.5 3.5 0 0 1 17 10M12 13.5v4M8 20.5h8"/>',
  ),
  kick: line('<path d="M6 6l12 12M18 6L6 18"/>'),
  pencil: line('<path d="M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19Z"/>'),
} as const;

export const UPGRADE_ICON: Record<UpgradeId, string> = {
  quickCharge: line('<path d="M13.5 2L5 13.5h6l-1.5 8.5L19 10.5h-6Z"/>'),
  longBurn: line(
    '<path d="M12 2.5c1 4.5 6 6.5 6 11.5a6 6 0 0 1-12 0c0-2.5 1.5-4 2.5-6c.5 2 1.5 3 2.5 3c0-3-.5-5.5 1-8.5Z"/>',
  ),
  overclock: line(
    '<path d="M3.5 17a8.5 8.5 0 1 1 17 0"/><path d="M12 17l4.5-7"/><circle cx="12" cy="17" r="1.2"/>',
  ),
  gripTires: line(
    '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>',
  ),
  launchControl: line(
    '<path d="M12 2.5c4 3 5 8 4 12.5H8c-1-4.5 0-9.5 4-12.5Z"/><path d="M8 13l-3 5h3.5M16 13l3 5h-3.5M12 18v3.5"/><circle cx="12" cy="9" r="1.6"/>',
  ),
  spareShield: line(
    '<path d="M12 2.5l8 3v6c0 5-3 8.5-8 10.5c-5-2-8-5.5-8-10.5v-6Z"/><path d="M8.5 12l2.5 2.5l4.5-5"/>',
  ),
  magnet: line(
    '<path d="M5.5 3.5v8.5a6.5 6.5 0 0 0 13 0V3.5h-4.5v8.5a2 2 0 0 1-4 0V3.5Z"/><path d="M5.5 7.5h4.5M14 7.5h4.5"/>',
  ),
  luckyDip: line(
    '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M8.5 8.5v.100M15.5 8.5v.100M12 12v.100M8.5 15.5v.100M15.5 15.5v.100"/>',
  ),
  plating: line('<path d="M12 2.5l8.5 4.8v9.4L12 21.5l-8.5-4.8V7.3Z"/><path d="M12 8v8M8 10v4M16 10v4"/>'),
  slipstreamer: line('<path d="M2.5 8.5h11a3 3 0 1 0-3-3M2.5 12.5h17M2.5 16.5h9a3 3 0 1 1-3 3"/>'),
  allTerrain: line('<path d="M2 19.5l6.5-12l4 6.5l3-4.5l6.5 10Z"/>'),
  recycler: line(
    '<path d="M4.5 11a7.5 7.5 0 0 1 13-4l2 2M19.5 4.5V9H15M19.5 13a7.5 7.5 0 0 1-13 4l-2-2M4.5 19.5V15H9"/>',
  ),
};

const thumb = (body: string): string =>
  `<svg viewBox="0 0 120 72" preserveAspectRatio="xMidYMid slice" focusable="false">${body}</svg>`;

/** A postcard per track: rain-lit towers, a ring station over a planet, a glowing canyon. */
export const TRACK_ART: Record<TrackId, string> = {
  megacity: thumb(`
    <rect width="120" height="72" fill="#140a3a"/>
    <rect y="40" width="120" height="32" fill="#2a0f5c"/>
    <g fill="#0a0b26">
      <rect x="4" y="18" width="16" height="54"/><rect x="24" y="30" width="12" height="42"/><rect x="40" y="8" width="18" height="64"/>
      <rect x="64" y="26" width="14" height="46"/><rect x="82" y="14" width="16" height="58"/><rect x="102" y="32" width="14" height="40"/>
    </g>
    <g fill="#29e6ff"><rect x="7" y="23" width="3" height="3"/><rect x="13" y="31" width="3" height="3"/><rect x="44" y="14" width="3" height="3"/><rect x="51" y="24" width="3" height="3"/><rect x="86" y="20" width="3" height="3"/><rect x="105" y="38" width="3" height="3"/></g>
    <g fill="#ff3df2"><rect x="13" y="23" width="3" height="3"/><rect x="27" y="35" width="3" height="3"/><rect x="44" y="34" width="3" height="3"/><rect x="67" y="31" width="3" height="3"/><rect x="92" y="30" width="3" height="3"/></g>
    <path d="M-4 66C30 44 70 74 124 50" fill="none" stroke="#ff3df2" stroke-width="7" opacity="0.35"/>
    <path d="M-4 66C30 44 70 74 124 50" fill="none" stroke="#ffe9ff" stroke-width="2"/>`),
  orbital: thumb(`
    <rect width="120" height="72" fill="#050a24"/>
    <g fill="#fff"><circle cx="12" cy="10" r="1"/><circle cx="34" cy="22" r="0.8"/><circle cx="96" cy="8" r="1"/><circle cx="108" cy="30" r="0.8"/><circle cx="70" cy="14" r="0.7"/><circle cx="20" cy="40" r="0.7"/></g>
    <circle cx="60" cy="118" r="70" fill="#1664b8"/>
    <path d="M6 74a70 70 0 0 1 40-24q12 8 4 24Z" fill="#2ec48a"/>
    <circle cx="60" cy="118" r="70" fill="none" stroke="#7fe0ff" stroke-width="2" opacity="0.7"/>
    <ellipse cx="60" cy="32" rx="40" ry="15" fill="none" stroke="#29e6ff" stroke-width="7" opacity="0.3"/>
    <ellipse cx="60" cy="32" rx="40" ry="15" fill="none" stroke="#e8fbff" stroke-width="2.5"/>
    <circle cx="60" cy="32" r="5" fill="#e8fbff"/>
    <path d="M60 32L24 26M60 32l36-6M60 32v15" stroke="#e8fbff" stroke-width="1.2"/>`),
  alien: thumb(`
    <rect width="120" height="72" fill="#1a0b3d"/>
    <circle cx="92" cy="16" r="9" fill="#ffe9a8" opacity="0.9"/>
    <polygon points="0,72 0,18 18,30 30,72" fill="#0e3a3f"/><polygon points="120,72 120,24 100,38 88,72" fill="#0e3a3f"/>
    <polygon points="22,72 40,44 62,52 84,40 98,72" fill="#14524a"/>
    <path d="M30 72C50 58 62 70 90 56" fill="none" stroke="#7dff6b" stroke-width="6" opacity="0.3"/>
    <path d="M30 72C50 58 62 70 90 56" fill="none" stroke="#eaffd8" stroke-width="1.8"/>
    <g><rect x="16" y="46" width="3" height="14" fill="#d9ffe9"/><path d="M8 47a9.5 8 0 0 1 19 0Z" fill="#2ee6c5"/>
    <rect x="101" y="48" width="3" height="12" fill="#d9ffe9"/><path d="M94 49a8.5 7 0 0 1 17 0Z" fill="#ff4fd8"/>
    <rect x="58" y="36" width="2.5" height="10" fill="#d9ffe9"/><path d="M52 37a7 6 0 0 1 14 0Z" fill="#ffe14d"/></g>`),
};
