/** Small DOM helpers. Every setter checks before it writes, so updates that change nothing cost nothing. */

export type Child = Node | string | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  append(node, ...children);
  return node;
}

export function append(parent: HTMLElement, ...children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    parent.append(child);
  }
}

/** Text goes in with textContent only: player names are never parsed as markup. */
export function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

export function setAttr(node: Element, name: string, value: string | null): void {
  if (value === null) {
    if (node.hasAttribute(name)) node.removeAttribute(name);
  } else if (node.getAttribute(name) !== value) {
    node.setAttribute(name, value);
  }
}

export function setShown(node: HTMLElement, shown: boolean): void {
  if (node.hidden === shown) node.hidden = !shown;
}

export function setStyleVar(node: HTMLElement, name: string, value: string): void {
  if (node.style.getPropertyValue(name) !== value) node.style.setProperty(name, value);
}

/**
 * Inline artwork. `markup` must be one of this module's own constant strings (icons, avatars):
 * this is the only place the UI parses markup, and nothing a player typed ever reaches it.
 */
export function art(markup: string, className?: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = className ? `nd-art ${className}` : 'nd-art';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = markup;
  return span;
}

export type ButtonKind = 'primary' | 'hot' | 'plain' | 'ghost' | 'icon';

export function button(label: Child | Child[], kind: ButtonKind, onClick: () => void): HTMLButtonElement {
  const node = el('button', `nd-btn nd-btn--${kind}`);
  node.type = 'button';
  append(node, ...(Array.isArray(label) ? label : [label]));
  // `click` on purpose: sharing, audio unlock and fullscreen only count as a user gesture from
  // click / pointerup, never from pointerdown.
  node.addEventListener('click', onClick);
  return node;
}

/** The focused element, if it is a field the player is typing in. */
export function isTyping(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLInputElement && (active.type === 'text' || active.type === 'search');
}
