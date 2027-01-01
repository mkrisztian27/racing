/** A short message that slides in at the bottom and goes away by itself. */
import { el, setText } from './dom';

const SHOW_MS = 2600;

export interface Toast {
  el: HTMLElement;
  /** `onGone` runs when the message has had its time (used to clear the store's toast). */
  show(text: string, onGone?: () => void): void;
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
    show(message, onGone) {
      if (message === current) return;
      window.clearTimeout(timer);
      current = message;
      setText(text, message);
      node.hidden = false;
      timer = window.setTimeout(() => {
        hide();
        onGone?.();
      }, SHOW_MS);
    },
    hide,
    dispose: hide,
  };
}
