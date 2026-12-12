import { indexTree, sameValue, type Indexed } from './tree-index.js';
import type { PlaceChange, PresetNode, RemoveChange, SetChange, TreeChange } from './types.js';

export interface DiffOptions<D extends object> {
  /** What `resolveTree` couldn't use: kept, unless the user has since changed the same node. */
  readonly unused?: readonly TreeChange<D>[];
  /** Whether two values of one data field are the same. The default compares them as JSON. */
  readonly equal?: (a: unknown, b: unknown) => boolean;
}

/**
 * The shortest diff that turns the preset into the user's tree: `resolveTree(preset, diffTree(preset, tree))` gives the
 * tree again. It is computed from the result, so a change the user took back leaves no trace.
 *
 * A node that moved is written once, and its siblings are not: they keep following the preset. A field that is missing
 * from a preset node's data counts as unchanged, because a change lays fields over the preset's and can't take one away.
 */
export function diffTree<D extends object>(preset: readonly PresetNode<D>[], tree: readonly PresetNode<D>[], options: DiffOptions<D> = {}): TreeChange<D>[] {
  const { unused = [], equal = sameValue } = options;
  const from = indexTree(preset);
  const to = indexTree(tree);

  const removes: RemoveChange[] = [];
  for (const [id, { parent }] of from) {
    // A removed parent takes it along.
    if (!to.has(id) && (parent === null || to.has(parent))) removes.push({ op: 'remove', id });
  }

  const sets: SetChange<D>[] = [];
  for (const [id, { node }] of to) {
    const original = from.get(id)?.node;
    if (original === undefined) continue;
    const data = changedFields(original.data, node.data, equal);
    if (data !== null) sets.push({ op: 'set', id, data });
  }

  // Level by level, so a node is placed before what stands in it.
  const places: PlaceChange<D>[] = [];
  const lists: { parent: string | null; nodes: readonly PresetNode<D>[] }[] = [{ parent: null, nodes: tree }];
  for (let list = lists.shift(); list !== undefined; list = lists.shift()) {
    const { parent, nodes } = list;
    const kept = keptOrder(from, parent, nodes);
    nodes.forEach((node, at) => {
      if (node.children !== undefined && node.children.length > 0) lists.push({ parent: node.id, nodes: node.children });
      if (kept.has(node.id)) return;
      const place = { op: 'place', id: node.id, parent, after: nodes[at - 1]?.id ?? null, before: nodes[at + 1]?.id ?? null } as const;
      places.push(from.has(node.id) ? place : { ...place, data: node.data });
    });
  }

  const stands = new Set([...removes, ...places].map((change) => change.id));
  const set = new Set(sets.map((change) => change.id));
  const left = unused.filter((change) => (change.op === 'set' ? !set.has(change.id) : !stands.has(change.id)));
  return [...removes, ...sets, ...places, ...left];
}

function changedFields<D extends object>(original: D, data: D, equal: (a: unknown, b: unknown) => boolean): Partial<D> | null {
  if (original === data) return null;
  const changed = (Object.keys(data) as (keyof D & string)[]).filter((key) => data[key] !== undefined && !equal(original[key], data[key]));
  if (changed.length === 0) return null;
  return Object.fromEntries(changed.map((key) => [key, data[key]])) as Partial<D>;
}

/**
 * The siblings that didn't move: of those the preset has under the same parent, the longest run that kept its order. All
 * others are placed, so one drag is one change, however many nodes it passed.
 */
function keptOrder<D extends object>(from: ReadonlyMap<string, Indexed<D>>, parent: string | null, nodes: readonly PresetNode<D>[]): Set<string> {
  const own = nodes.flatMap((node) => {
    const original = from.get(node.id);
    return original !== undefined && original.parent === parent ? [{ id: node.id, at: original.at }] : [];
  });
  // Patience sorting: `ends[k]` is the entry that ends the best run of k + 1 entries so far.
  const ends: number[] = [];
  const previous: number[] = [];
  own.forEach(({ at }, i) => {
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (own[ends[middle]].at < at) low = middle + 1;
      else high = middle;
    }
    previous[i] = low > 0 ? ends[low - 1] : -1;
    ends[low] = i;
  });
  const kept = new Set<string>();
  for (let i = ends.length > 0 ? ends[ends.length - 1] : -1; i >= 0; i = previous[i]) kept.add(own[i].id);
  return kept;
}
