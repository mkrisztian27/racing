/** The room's link as a picture: friends in the same room point a phone's camera at it and are in. */
import { button, el, setShown, setText } from './dom';
import { splitLink } from './moments';
import { QR_MARGIN, qrCode, qrPath } from './qr';

const SVG = 'http://www.w3.org/2000/svg';

export interface QrSheet {
  el: HTMLElement;
  /** Closes the sheet; has the focus while it is open. */
  done: HTMLButtonElement;
  /** False while there is no link, or one too long for a code: then there is nothing to open. */
  ready(): boolean;
  setLink(url: string | null): void;
  open(): void;
  close(): void;
}

/** `onToggle` is called after the sheet has opened or closed. */
export function qrSheet(onToggle: () => void): QrSheet {
  const svg = document.createElementNS(SVG, 'svg');
  const squares = document.createElementNS(SVG, 'path');
  svg.append(squares);
  svg.setAttribute('class', 'nd-qr__code');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR code with the link to this race');
  const address = el('p', 'nd-qr__address');
  const sheet = el('div', 'nd-sheet nd-qr');
  const close = (): void => {
    setShown(sheet, false);
    onToggle();
  };
  const done = button('Done', 'primary', close);
  sheet.append(
    el(
      'div',
      'nd-panel nd-sheet__card nd-qr__card',
      svg,
      el(
        'div',
        'nd-qr__side',
        el('h2', 'nd-heading', 'Scan to join'),
        el('p', 'nd-qr__how', 'Point a phone camera at the code, then tap the link it finds.'),
        address,
        done,
      ),
    ),
  );
  sheet.hidden = true;
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-label', 'Scan to join');
  sheet.addEventListener('click', (event) => {
    if (event.target === sheet) close();
  });

  let drawn: string | null = null;
  let ready = false;
  return {
    el: sheet,
    done,
    ready: () => ready,
    setLink(url) {
      if (url === drawn) return;
      drawn = url;
      const code = url === null ? null : qrCode(url);
      ready = code !== null;
      if (!code) return close();
      const size = code.length + 2 * QR_MARGIN;
      svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
      squares.setAttribute('d', qrPath(code));
      setText(address, splitLink(url ?? '')[1]);
    },
    open() {
      if (!ready) return;
      setShown(sheet, true);
      onToggle();
      done.focus({ preventScroll: true });
    },
    close,
  };
}
