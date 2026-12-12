/**
 * A node of an ordered tree: a window with its groups and buttons, a menu, a sidebar, a list of columns. The library
 * reads its id, its place and its children, never its data.
 */
export interface PresetNode<D extends object> {
  /** Unique in the whole tree, and stable: a stored change names a node by it. */
  readonly id: string;
  readonly data: D;
  readonly children?: readonly PresetNode<D>[];
}

/** The user took a node of the preset away, with everything that still stood in it. */
export interface RemoveChange {
  readonly op: 'remove';
  readonly id: string;
}

/**
 * Where a node stands: a node of the preset that moved, or, with `data`, one the user made. It stands after one sibling
 * and before another; when the first is gone the second counts, and when both are gone it goes to the end (or to the
 * start, if it was the first).
 */
export interface PlaceChange<D extends object> {
  readonly op: 'place';
  readonly id: string;
  /** The node it stands in, or null for the top level. */
  readonly parent: string | null;
  /** The sibling it follows, or null when it is the first. */
  readonly after: string | null;
  /** The sibling it precedes, or null when it is the last. */
  readonly before: string | null;
  readonly data?: D;
}

/** The user changed fields of a preset node's data. They are laid over the preset's. */
export interface SetChange<D extends object> {
  readonly op: 'set';
  readonly id: string;
  readonly data: Partial<D>;
}

/** One entry of a user's diff over a preset. It is plain JSON, and a field that is null means what an absent one does. */
export type TreeChange<D extends object> = RemoveChange | PlaceChange<D> | SetChange<D>;
