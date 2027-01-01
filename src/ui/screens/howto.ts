/** The first-run card: steer, drift for a boost, use items. Three pictures, a sentence each. */
import { art, button, el, setText } from '../components/dom';
import type { ViewFactory } from './types';

const KART = (x: number, y: number, turn: number, color = '#29e6ff'): string =>
  `<g transform="translate(${x} ${y}) rotate(${turn})"><rect x="-9" y="-13" width="18" height="26" rx="6" fill="${color}"/><rect x="-5.5" y="-8" width="11" height="8" rx="3" fill="#0b1030"/><rect x="-10.5" y="6" width="21" height="5" rx="2.5" fill="#e8f7ff"/></g>`;

const frame = (body: string): string => `<svg viewBox="0 0 160 100" focusable="false">${body}</svg>`;

const PIC_STEER = frame(`
  <path d="M40 100V0M120 100V0" stroke="#3a4a9a" stroke-width="3"/>
  <path d="M80 100V0" stroke="#3a4a9a" stroke-width="2" stroke-dasharray="8 9"/>
  ${KART(80, 58, 0)}
  <path d="M62 30l-14 0m0 0l7-7m-7 7l7 7" fill="none" stroke="#ffe14d" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M98 30l14 0m0 0l-7-7m7 7l-7 7" fill="none" stroke="#ffe14d" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`);

/** The drift in one picture: slide round the bend, sparks go cyan → yellow → magenta, let go, boost. */
const PIC_DRIFT = frame(`
  <path d="M22 104C22 40 60 22 164 22" fill="none" stroke="#3a4a9a" stroke-width="3"/>
  <path d="M74 104C74 78 92 70 164 70" fill="none" stroke="#3a4a9a" stroke-width="3"/>
  <path d="M48 100C48 62 72 46 104 46" fill="none" stroke="#e8f7ff" stroke-width="2" stroke-dasharray="3 7" opacity="0.6"/>
  <g stroke-linecap="round" stroke-width="3.5">
    <path d="M42 88l-7 3M44 81l-8-1" stroke="#29e6ff"/>
    <path d="M50 68l-8-3M55 61l-7-5" stroke="#ffe14d"/>
    <path d="M68 52l-4-8M77 48l-2-9" stroke="#ff3df2"/>
  </g>
  ${KART(86, 50, 58)}
  <path d="M106 46h26m0 0l-8-7m8 7l-8 7" fill="none" stroke="#ffe14d" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M140 46h10" stroke="#ffe14d" stroke-width="5" stroke-linecap="round" opacity="0.5"/>
  <g font-family="inherit" font-weight="800" font-size="10" fill="#e8f7ff"><text x="8" y="70">HOLD</text><text x="104" y="36">LET GO!</text></g>`);

const PIC_ITEMS = frame(`
  <path d="M0 78h160" stroke="#3a4a9a" stroke-width="3"/>
  <g transform="translate(34 46)"><rect x="-17" y="-17" width="34" height="34" rx="8" fill="#ff3df2" opacity="0.250"/><rect x="-17" y="-17" width="34" height="34" rx="8" fill="none" stroke="#ff3df2" stroke-width="3"/>
  <text x="0" y="8" text-anchor="middle" font-family="inherit" font-weight="900" font-size="24" fill="#fff">?</text></g>
  ${KART(84, 50, 90)}
  <path d="M104 50h20" stroke="#7dff6b" stroke-width="4" stroke-linecap="round" stroke-dasharray="2 8"/>
  <path d="M138 34l-9 14h7l-3 14l12-17h-7Z" fill="#7dff6b"/>`);

export const howtoOverlay: ViewFactory = ({ actions, get }) => {
  const texts = [el('p', 'nd-how__text'), el('p', 'nd-how__text'), el('p', 'nd-how__text')];
  const card = (title: string, picture: string, text: HTMLElement): HTMLElement =>
    el(
      'li',
      'nd-how__card',
      art(picture, 'nd-how__pic'),
      el('div', 'nd-how__words', el('h2', 'nd-how__title', title), text),
    );

  const close = (): void => {
    if (!get().settings.seenHowTo) actions.setSettings({ seenHowTo: true });
    actions.setOverlay(get().screen === 'race' ? 'pause' : 'none');
  };
  const ok = button('Got it!', 'primary', close);
  const root = el(
    'section',
    'nd-overlay nd-how',
    el(
      'div',
      'nd-panel nd-how__panel',
      el('h1', 'nd-heading', 'How to play'),
      el(
        'ol',
        'nd-how__cards',
        card('Steer', PIC_STEER, texts[0]!),
        card('Drift to boost', PIC_DRIFT, texts[1]!),
        card('Grab items', PIC_ITEMS, texts[2]!),
      ),
      el('footer', 'nd-actions', ok),
    ),
  );
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');

  return {
    el: root,
    update(state) {
      const touch = state.isTouch;
      setText(
        texts[0]!,
        touch
          ? 'Slide your left thumb to steer. Your kart speeds up by itself.'
          : 'Steer with ← → or A D. Go with ↑ or W, brake with ↓ or S.',
      );
      setText(
        texts[1]!,
        touch
          ? 'Hold DRIFT in a corner. Sparks go blue, yellow, then pink. Let go for a boost!'
          : 'Hold Shift or Space in a corner. Sparks go blue, yellow, then pink. Let go for a boost!',
      );
      setText(
        texts[2]!,
        touch
          ? 'Drive through a glowing box, then tap ITEM to use what you got.'
          : 'Drive through a glowing box, then press E or Enter to use what you got.',
      );
    },
    primary: () => ok,
    back: close,
  };
};
