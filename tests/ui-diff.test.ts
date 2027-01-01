import { describe, expect, it } from 'vitest';
import { syncOrder, type ListHost } from '@/ui/components/diff';

/** A stand-in for a DOM parent that counts what was done to it. */
function fakeHost(initial: string[]): ListHost<string> & { list: string[]; ops: string[] } {
  const host = {
    list: [...initial],
    ops: [] as string[],
    children: () => [...host.list],
    insertBefore(node: string, before: string | null) {
      host.ops.push(`insert ${node}`);
      const from = host.list.indexOf(node);
      if (from >= 0) host.list.splice(from, 1);
      const at = before === null ? host.list.length : host.list.indexOf(before);
      host.list.splice(at, 0, node);
    },
    remove(node: string) {
      host.ops.push(`remove ${node}`);
      host.list.splice(host.list.indexOf(node), 1);
    },
  };
  return host;
}

describe('syncOrder', () => {
  it('does nothing when the order already matches', () => {
    const host = fakeHost(['a', 'b', 'c']);
    syncOrder(host, ['a', 'b', 'c']);
    expect(host.ops).toEqual([]);
  });
  it('appends new nodes without touching the others', () => {
    const host = fakeHost(['a', 'b']);
    syncOrder(host, ['a', 'b', 'c']);
    expect(host.list).toEqual(['a', 'b', 'c']);
    expect(host.ops).toEqual(['insert c']);
  });
  it('removes nodes that are gone', () => {
    const host = fakeHost(['a', 'b', 'c']);
    syncOrder(host, ['a', 'c']);
    expect(host.list).toEqual(['a', 'c']);
    expect(host.ops).toEqual(['remove b']);
  });
  it('moves one node with one insert', () => {
    const host = fakeHost(['a', 'b', 'c', 'd']);
    syncOrder(host, ['d', 'a', 'b', 'c']);
    expect(host.list).toEqual(['d', 'a', 'b', 'c']);
    expect(host.ops).toEqual(['insert d']);
  });
  it('handles inserts, removals and reorders together', () => {
    const host = fakeHost(['a', 'b', 'c', 'd']);
    syncOrder(host, ['e', 'c', 'a', 'f']);
    expect(host.list).toEqual(['e', 'c', 'a', 'f']);
  });
  it('empties the host', () => {
    const host = fakeHost(['a', 'b']);
    syncOrder(host, []);
    expect(host.list).toEqual([]);
  });
});
