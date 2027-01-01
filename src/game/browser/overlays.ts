/**
 * The pieces of DOM the game shell owns itself, outside the UI module: the "something went wrong"
 * card, which must work even when the UI is what broke, a one-line notice, and the ?debug=1 readout.
 */

export interface ProblemCardOptions {
  /** The game can go on underneath: the card gets a second button that only closes it. */
  canContinue?: boolean;
  /** The heading; "Something went wrong" unless given. */
  title?: string;
  /** What the closing button says; "Keep playing" unless given. */
  continueLabel?: string;
  /**
   * Reloading would cost something (a host's room ends for everyone): this sentence is added, and
   * carrying on becomes the button that stands out.
   */
  reloadCost?: string;
  /** Which problem this is, so that the one who raised it can take it down again (see hide). */
  tag?: string;
}

export interface ProblemCard {
  /** Shows the card (once; later calls only matter if it was dismissed). */
  show(message: string, options?: ProblemCardOptions): void;
  /** Takes the card down. With a tag: only if the card that is up carries that tag. */
  hide(tag?: string): void;
  /** Called when the player closes the card with its second button. */
  onDismiss: ((tag: string | undefined) => void) | null;
}

export function createProblemCard(parent: HTMLElement): ProblemCard {
  let card: HTMLElement | null = null;
  let cardTag: string | undefined;
  const self: ProblemCard = {
    onDismiss: null,
    show(message, options = {}) {
      if (card) return;
      const root = document.createElement('div');
      root.className = 'nd-problem';
      root.setAttribute('role', 'alertdialog');
      const box = document.createElement('div');
      box.className = 'nd-problem-box';
      const title = document.createElement('h2');
      title.textContent = options.title ?? 'Something went wrong';
      const text = document.createElement('p');
      text.textContent = options.reloadCost ? `${message} ${options.reloadCost}` : message;
      const reload = document.createElement('button');
      reload.type = 'button';
      reload.textContent = 'Reload';
      reload.addEventListener('click', () => window.location.reload());
      box.append(title, text);
      if (options.canContinue) {
        const carryOn = document.createElement('button');
        carryOn.type = 'button';
        carryOn.textContent = options.continueLabel ?? 'Keep playing';
        carryOn.addEventListener('click', () => {
          const tag = cardTag;
          self.hide();
          self.onDismiss?.(tag);
        });
        // The button that stands out is the one that costs nothing.
        if (options.reloadCost) {
          reload.className = 'nd-quiet';
          box.append(carryOn, reload);
        } else {
          carryOn.className = 'nd-quiet';
          box.append(reload, carryOn);
        }
      } else {
        box.append(reload);
      }
      root.append(box);
      parent.append(root);
      card = root;
      cardTag = options.tag;
    },
    hide(tag) {
      if (!card || (tag !== undefined && tag !== cardTag)) return;
      card.remove();
      card = null;
      cardTag = undefined;
    },
  };
  return self;
}

export interface Notice {
  /** Shows one calm line at the top of the screen. It blocks nothing underneath. */
  show(text: string): void;
  hide(): void;
}

/** A line of text for something that is taking care of itself ("Graphics are restarting…"). */
export function createNotice(parent: HTMLElement): Notice {
  let node: HTMLElement | null = null;
  return {
    show(text) {
      if (!node) {
        node = document.createElement('div');
        node.className = 'nd-notice';
        node.setAttribute('role', 'status');
        // Styled here: the shell's own DOM must not depend on a style sheet that may be what broke.
        Object.assign(node.style, {
          position: 'absolute',
          top: 'calc(env(safe-area-inset-top, 0px) + 12px)',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: '95',
          maxWidth: '90%',
          padding: '10px 18px',
          border: '2px solid rgba(41, 230, 255, 0.7)',
          borderRadius: '999px',
          background: 'rgba(13, 18, 48, 0.92)',
          color: '#e8f1ff',
          fontSize: '15px',
          textAlign: 'center',
          pointerEvents: 'none',
        } satisfies Partial<CSSStyleDeclaration>);
        parent.append(node);
      }
      node.textContent = text;
    },
    hide() {
      node?.remove();
      node = null;
    },
  };
}

export interface DebugReadout {
  set(lines: string[]): void;
}

export function createDebugReadout(parent: HTMLElement): DebugReadout {
  const box = document.createElement('pre');
  box.className = 'nd-debug';
  parent.append(box);
  let shown = '';
  return {
    set(lines) {
      const text = lines.join('\n');
      if (text === shown) return;
      shown = text;
      box.textContent = text;
    },
  };
}
