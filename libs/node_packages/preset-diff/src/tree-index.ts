import type { PresetNode } from './types.js';

/** Where a node stands in a tree, and the node itself. */
export interface Indexed<D extends object> {
  readonly node: PresetNode<D>;
  readonly parent: string | null;
  /** Its place among its siblings. */
  readonly at: number;
}

/**
 * Every node by its id, parents before their children. Walks without recursion, so a deep tree can't overflow the stack.
 * An id used twice is a mistake of the caller's, not of stored data, so it throws.
 */
export function indexTree<D extends object>(tree: readonly PresetNode<D>[]): Map<string, Indexed<D>> {
  const index = new Map<string, Indexed<D>>();
  const lists: { parent: string | null; nodes: readonly PresetNode<D>[] }[] = [{ parent: null, nodes: tree }];
  for (let list = lists.shift(); list !== undefined; list = lists.shift()) {
    const { parent, nodes } = list;
    nodes.forEach((node, at) => {
      if (index.has(node.id)) throw new Error(`The tree holds the id '${node.id}' twice.`);
      index.set(node.id, { node, parent, at });
      if (node.children !== undefined && node.children.length > 0) lists.push({ parent: node.id, nodes: node.children });
    });
  }
  return index;
}

/** Whether two JSON values are the same. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Readonly<Record<string, unknown>>;
  const right = b as Readonly<Record<string, unknown>>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
}
