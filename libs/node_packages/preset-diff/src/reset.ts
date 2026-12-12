import { diffTree } from './diff.js';
import { resolveTree } from './resolve.js';
import { indexTree } from './tree-index.js';
import type { PresetNode, TreeChange } from './types.js';

/**
 * The tree with one node's inside as the preset has it, and everything else as the user has it:
 * - what the user took out of it comes back, wherever it is now;
 * - what the user made in it goes;
 * - what the user moved into it goes back to its own place in the preset.
 *
 * The node itself keeps its place and its data. A node the user made has no preset, so it ends up empty.
 */
export function resetNode<D extends object>(preset: readonly PresetNode<D>[], tree: readonly PresetNode<D>[], id: string): readonly PresetNode<D>[] {
  const { outside } = split(preset, tree, id);
  return resolveTree(preset, outside).tree;
}

/** Whether `resetNode` would change anything: the node's inside differs from the preset's. */
export function isNodeChanged<D extends object>(preset: readonly PresetNode<D>[], tree: readonly PresetNode<D>[], id: string): boolean {
  return split(preset, tree, id).inside;
}

function split<D extends object>(preset: readonly PresetNode<D>[], tree: readonly PresetNode<D>[], id: string): { inside: boolean; outside: TreeChange<D>[] } {
  const from = indexTree(preset);
  const to = indexTree(tree);
  // Parents come before their children in an index, so one pass finds everything below the node: what the preset has there,
  // and what stands in the node, or in one of those, in the user's tree.
  const below = new Set<string>([id]);
  for (const [node, { parent }] of from) if (parent !== null && below.has(parent)) below.add(node);
  for (const [node, { parent }] of to) if (parent !== null && below.has(parent)) below.add(node);
  below.delete(id);
  const changes = diffTree(preset, tree);
  const outside = changes.filter((change) => !below.has(change.id));
  return { inside: outside.length !== changes.length, outside };
}
