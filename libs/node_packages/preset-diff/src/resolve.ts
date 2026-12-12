import { indexTree, type Indexed } from './tree-index.js';
import type { PlaceChange, PresetNode, SetChange, TreeChange } from './types.js';

export interface ResolvedTree<D extends object> {
  /** The preset with the changes over it. A part no change touched is the preset's own object. */
  readonly tree: readonly PresetNode<D>[];
  /**
   * The changes that fit nothing here: they name a node this preset doesn't have, or contradict another change. Hand them
   * to `diffTree`, so saving doesn't lose what a newer version of the app stored.
   */
  readonly unused: readonly TreeChange<D>[];
}

interface Plan<D extends object> {
  readonly removes: ReadonlySet<string>;
  readonly places: readonly PlaceChange<D>[];
  readonly sets: ReadonlyMap<string, SetChange<D>>;
}

interface Slot<D extends object> {
  data: D;
  children: string[];
}

/**
 * A user's tree: the preset with their changes over it. A node the preset gained since the changes were stored appears
 * where the preset has it, unless it stands in something the user removed.
 *
 * Stored changes are never trusted: whatever doesn't fit is ignored and returned in `unused`. Only a preset that uses an
 * id twice throws.
 */
export function resolveTree<D extends object>(preset: readonly PresetNode<D>[], changes: readonly TreeChange<D>[]): ResolvedTree<D> {
  const index = indexTree(preset);
  const unused = new Set<TreeChange<D>>();
  const plan = sort(index, changes, unused);

  // A move that can't be made leaves its node where the preset has it. That can make room for a later change, so the rest
  // starts over without it.
  let places = plan.places;
  let model = build(preset, index, { ...plan, places });
  while (model.failed !== null) {
    const failed = model.failed;
    unused.add(failed);
    places = places.filter((change) => change !== failed);
    model = build(preset, index, { ...plan, places });
  }

  for (const [id, change] of plan.sets) {
    const slot = model.slots.get(id);
    if (slot === undefined) unused.add(change);
    else slot.data = { ...slot.data, ...change.data };
  }
  return { tree: emit(index, model.slots, model.roots), unused: changes.filter((change) => unused.has(change)) };
}

/** The changes by kind. One that names nothing, or the same node as an earlier one of its kind, is unused. */
function sort<D extends object>(index: ReadonlyMap<string, Indexed<D>>, changes: readonly TreeChange<D>[], unused: Set<TreeChange<D>>): Plan<D> {
  const removes = new Set<string>();
  const places = new Map<string, PlaceChange<D>>();
  const sets = new Map<string, SetChange<D>>();
  for (const change of changes) {
    if (!isChange(change)) {
      unused.add(change);
      continue;
    }
    const { id } = change;
    const known = index.has(id);
    switch (change.op) {
      case 'remove':
        if (!known || removes.has(id) || places.has(id)) unused.add(change);
        else removes.add(id);
        break;
      case 'place':
        // With data it is the user's own, so the preset must not have it; without, the preset must.
        if (known !== (change.data === undefined) || removes.has(id) || places.has(id)) unused.add(change);
        else places.set(id, change);
        break;
      case 'set':
        if (!known || sets.has(id)) unused.add(change);
        else sets.set(id, change);
        break;
      default:
        unused.add(change);
    }
  }
  return { removes, places: [...places.values()], sets };
}

/** What came from storage may be anything: an entry without an id, or whose data isn't an object, fits nothing. */
function isChange<D extends object>(change: TreeChange<D>): boolean {
  const { id, op, data } = (change ?? {}) as { id?: unknown; op?: unknown; data?: unknown };
  const object = typeof data === 'object' && data !== null && !Array.isArray(data);
  return typeof id === 'string' && (op === 'remove' || object || (op === 'place' && data === undefined));
}

interface Model<D extends object> {
  readonly slots: Map<string, Slot<D>>;
  readonly roots: string[];
  /** The first place that can't be taken, or null. */
  readonly failed: PlaceChange<D> | null;
}

function build<D extends object>(preset: readonly PresetNode<D>[], index: ReadonlyMap<string, Indexed<D>>, plan: Plan<D>): Model<D> {
  const placed = new Set(plan.places.map((change) => change.id));
  // The nodes that moved leave first, with what stands in them, so removing their old parent doesn't take them along.
  const stays = (nodes: readonly PresetNode<D>[]): string[] => nodes.filter((n) => !placed.has(n.id) && !plan.removes.has(n.id)).map((n) => n.id);
  const all = new Map<string, Slot<D>>();
  for (const [id, { node }] of index) all.set(id, { data: node.data, children: stays(node.children ?? []) });
  for (const change of plan.places) if (change.data !== undefined) all.set(change.id, { data: change.data, children: [] });

  const roots = stays(preset);
  // What hangs from the top level. A place in anything else (a removed node, or a node's own inside) can't be taken.
  const slots = new Map<string, Slot<D>>();
  const attach = (ids: readonly string[]): void => {
    const pending = [...ids];
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      const slot = all.get(id)!;
      slots.set(id, slot);
      for (const child of slot.children) pending.push(child);
    }
  };
  attach(roots);

  for (const change of plan.places) {
    const siblings = change.parent === null ? roots : slots.get(change.parent)?.children;
    if (siblings === undefined) return { slots, roots, failed: change };
    siblings.splice(placeIn(siblings, change), 0, change.id);
    attach([change.id]);
  }
  return { slots, roots, failed: null };
}

function placeIn(siblings: readonly string[], { after, before }: { readonly after: string | null; readonly before: string | null }): number {
  if (after !== null) {
    const at = siblings.indexOf(after);
    if (at >= 0) return at + 1;
  }
  if (before !== null) {
    const at = siblings.indexOf(before);
    if (at >= 0) return at;
  }
  return after === null && before !== null ? 0 : siblings.length;
}

/** The slots as a tree, children before their parents. A node nothing touched stays the preset's object. */
function emit<D extends object>(index: ReadonlyMap<string, Indexed<D>>, slots: ReadonlyMap<string, Slot<D>>, roots: readonly string[]): PresetNode<D>[] {
  const order: string[] = [];
  const pending = [...roots];
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    order.push(id);
    for (const child of slots.get(id)!.children) pending.push(child);
  }
  const nodes = new Map<string, PresetNode<D>>();
  for (const id of order.reverse()) {
    const { data, children: ids } = slots.get(id)!;
    const children = ids.map((child) => nodes.get(child)!);
    const original = index.get(id)?.node;
    const own = original?.children ?? [];
    const untouched = original !== undefined && original.data === data && own.length === children.length && own.every((child, at) => child === children[at]);
    nodes.set(id, untouched ? original : children.length === 0 ? { id, data } : { id, data, children });
  }
  return roots.map((id) => nodes.get(id)!);
}
