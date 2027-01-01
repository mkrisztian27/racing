/** A short message that slides in at the bottom and goes away by itself. */
import { el, setText } from './dom';
import { TOAST_MS } from './moments';

export interface Toast {
  el: HTMLElement;
  /**
   * `onGone` runs when the message has had its time (used to clear the store's toast). `alert`
   * draws it as the message that explains why the room is gone.
   */
  show(text: string, onGone?: () => void, ms?: number, alert?: boolean): void;
  hide(): void;
  dispose(): void;
}

export function createToast(): Toast {
  const text = el('span', 'nd-toast__text');
  const node = el('div', 'nd-toast', text);
  node.setAttribute('role', 'status');
  node.hidden = true;
  let timer = 0;
  let current = '';
  const hide = (): void => {
    window.clearTimeout(timer);
    current = '';
    node.hidden = true;
  };
  return {
    el: node,
    show(message, onGone, ms = TOAST_MS, alert = false) {
      if (message === current) return;
      window.clearTimeout(timer);
      current = message;
      setText(text, message);
      node.hidden = false;
      node.classList.toggle('nd-toast--alert', alert);
      timer = window.setTimeout(() => {
        hide();
        onGone?.();
      }, ms);
    },
    hide,
    dispose: hide,
  };
}
