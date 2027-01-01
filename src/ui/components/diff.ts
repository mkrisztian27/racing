/**
 * Keeps a list of DOM nodes in step with a list of data without rebuilding it: rows that stay are
 * left alone (so focus, transitions and scroll survive), new ones are inserted, gone ones removed.
 */

/** The little a parent must offer. The DOM adapter is below; tests use a plain array. */
export interface ListHost<N> {
  children(): N[];
  /** Inserts or moves `node` before `before` (null = at the end). */
  insertBefore(node: N, before: N | null): void;
  remove(node: N): void;
}

/**
 * Makes the host's children exactly `wanted`, in order. Nodes already in place are not touched; a
 * node that is out of place is moved in front of whatever sits where it belongs.
 */
export function syncOrder<N>(host: ListHost<N>, wanted: readonly N[]): void {
  const keep = new Set(wanted);
  for (const node of host.children()) {
    if (!keep.has(node)) host.remove(node);
  }
  const current = host.children();
  wanted.forEach((node, i) => {
    if (current[i] === node) return;
    host.insertBefore(node, current[i] ?? null);
    const from = current.indexOf(node);
    if (from >= 0) current.splice(from, 1);
    current.splice(i, 0, node);
  });
}

function domHost(parent: HTMLElement): ListHost<HTMLElement> {
  return {
    children: () => Array.from(parent.children) as HTMLElement[],
    insertBefore: (node, before) => parent.insertBefore(node, before),
    remove: (node) => node.remove(),
  };
}

export interface KeyedList<T> {
  update(items: readonly T[]): void;
}

/**
 * A list of rows keyed by id. `create` builds a row once; `patch` is called on every update and
 * should only touch what changed.
 */
export function keyedList<T>(
  parent: HTMLElement,
  keyOf: (item: T, index: number) => string,
  create: (item: T) => HTMLElement,
  patch: (row: HTMLElement, item: T, index: number) => void,
): KeyedList<T> {
  const rows = new Map<string, HTMLElement>();
  const host = domHost(parent);
  return {
    update(items) {
      const wanted: HTMLElement[] = [];
      const seen = new Set<string>();
      items.forEach((item, index) => {
        const key = keyOf(item, index);
        let row = rows.get(key);
        if (!row) {
          row = create(item);
          rows.set(key, row);
        }
        patch(row, item, index);
        seen.add(key);
        wanted.push(row);
      });
      for (const key of [...rows.keys()]) {
        if (!seen.has(key)) rows.delete(key);
      }
      syncOrder(host, wanted);
    },
  };
}
