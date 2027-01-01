/**
 * The two pieces of DOM the game shell owns itself, outside the UI module: the "something went
 * wrong" card, which must work even when the UI is what broke, and the ?debug=1 readout.
 */

export interface ProblemCard {
  /** Shows the card (once; later calls only matter if it was dismissed). */
  show(message: string, options?: { canContinue?: boolean }): void;
}

export function createProblemCard(parent: HTMLElement): ProblemCard {
  let card: HTMLElement | null = null;
  return {
    show(message, options = {}) {
      if (card) return;
      const root = document.createElement('div');
      root.className = 'nd-problem';
      root.setAttribute('role', 'alertdialog');
      const box = document.createElement('div');
      box.className = 'nd-problem-box';
      const title = document.createElement('h2');
      title.textContent = 'Something went wrong';
      const text = document.createElement('p');
      text.textContent = message;
      const reload = document.createElement('button');
      reload.type = 'button';
      reload.textContent = 'Reload';
      reload.addEventListener('click', () => window.location.reload());
      box.append(title, text, reload);
      if (options.canContinue) {
        const carryOn = document.createElement('button');
        carryOn.type = 'button';
        carryOn.className = 'nd-quiet';
        carryOn.textContent = 'Keep playing';
        carryOn.addEventListener('click', () => {
          root.remove();
          card = null;
        });
        box.append(carryOn);
      }
      root.append(box);
      parent.append(root);
      card = root;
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
