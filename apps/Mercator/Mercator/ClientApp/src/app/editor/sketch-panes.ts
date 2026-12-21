import type { DockLayoutInput, DockLayoutNode, DockLayoutSnapshot, DockPanesOptions, DockSplitNode, DockStackNode } from '@mintplayer/ng-bootstrap/dock';
import { DRAWING_PANE, isRecord, isSketchPane, SKETCH_PREFIX, snapshotOf } from './tool-windows';

/*
 * The drawing's sketches in the dock (owner, 2026-12-03; docs/mercator_PRD.md §5.56): a pane per layout, side by side.
 * Where the tool windows stand is one arrangement for every drawing (`tool-windows.ts`); how a drawing's sketches stand is
 * its own. So the dock's layout is kept in two parts: folded, with the drawing's pane alone, and the tree of its sketches.
 */

/** A layout of the drawing as the dock shows it. */
export interface Sketch {
  readonly pane: string;
  /** Its layout, by its block record's handle. */
  readonly owner: string;
  readonly title: string;
  /** Paper, and not model space or a board. */
  readonly sheet: boolean;
}

/** The drawing's sketches, in the order of its layouts: model space stands in the drawing's own pane (D80). */
export function sketchesOf<T extends { readonly owner: string; readonly model: boolean }>(layouts: readonly T[], nameOf: (layout: T) => string): readonly Sketch[] {
  return layouts.map((layout, index) => ({
    pane: index === 0 ? DRAWING_PANE : SKETCH_PREFIX + layout.owner,
    owner: layout.owner,
    title: nameOf(layout),
    sheet: !layout.model,
  }));
}

/**
 * The sketches' panes (D82): documents of the dock, as the drawing's pane always was. The only one open has no tab and
 * never moves or closes. With two or more, the dock gives each its tab with a ×, which moves it beside another pane or among
 * its tabs. None floats: it would cover another sketch.
 *
 * They are never tools: the dock lays a tool window out by where it stands from the nearest document. Without one, every
 * docked window would be a single row with "More" (D93).
 */
export function sketchPaneOptions(sketches: readonly Sketch[], open: ReadonlySet<string>): DockPanesOptions {
  const alone = sketches.filter(({ pane }) => open.has(pane)).length < 2;
  return Object.fromEntries(
    sketches.map(({ pane, title }) => [
      pane,
      alone && open.has(pane) ? { title, chrome: 'none' as const, closable: false, movable: false, floatable: false } : { title, floatable: false },
    ]),
  );
}

const panesOf = (node: DockLayoutNode): string[] => (node.kind === 'stack' ? node.panes : node.children.flatMap(panesOf));

const weightsOf = (split: DockSplitNode): number[] => split.children.map((_, i) => split.sizes?.[i] ?? 1);

/**
 * A split's children, or what is left of it: a split of one is that one. A split that had no weights (`weighted` false) gets
 * none while its parts stay even (library update PRD D23): the dock fits such a split to the windows in it (ng-bootstrap#498),
 * and keeps weights it is given as the app's own, so weights of 1 each would hold a phone's tools at half the screen.
 */
function splitOf(direction: DockSplitNode['direction'], parts: readonly { readonly node: DockLayoutNode; readonly weight: number }[], weighted: boolean): DockLayoutNode | null {
  if (parts.length < 2) return parts[0]?.node ?? null;
  const children = parts.map(({ node }) => node);
  const even = parts.every(({ weight }) => weight === parts[0].weight);
  return weighted || !even ? { kind: 'split', direction, children, sizes: parts.map(({ weight }) => weight) } : { kind: 'split', direction, children };
}

const hasWeights = (split: DockSplitNode): boolean => split.sizes !== undefined;

/** A stack with other panes; null when there are none. The pane in front stays there if it is still in it. */
function stackOf(panes: readonly string[], front: string | undefined): DockStackNode | null {
  const [first] = panes;
  if (first === undefined) return null;
  return { kind: 'stack', panes: [...panes], activePane: front !== undefined && panes.includes(front) ? front : first };
}

/** The node with each of its stacks as `change` makes it; one that is null goes, and leaves its place to the others. */
function withStacks(node: DockLayoutNode, change: (stack: DockStackNode) => DockLayoutNode | null): DockLayoutNode | null {
  if (node.kind === 'stack') return change(node);
  const weights = weightsOf(node);
  return splitOf(
    node.direction,
    node.children.flatMap((child, i) => {
      const changed = withStacks(child, change);
      return changed === null ? [] : [{ node: changed, weight: weights[i] }];
    }),
    hasWeights(node),
  );
}

const withRoot = (layout: DockLayoutSnapshot, change: (stack: DockStackNode) => DockLayoutNode | null): DockLayoutNode | null =>
  layout.root === null ? null : withStacks(layout.root, change);

/** The closed panes the dock remembers the places of, without these: a sketch's place is its button's to choose. */
const closedWithout = (layout: DockLayoutSnapshot, gone: (pane: string) => boolean) => layout.closed?.filter(({ pane }) => !gone(pane));

/** A closed sketch in an open one's place, as its button shows it (D81). */
export function withSketchInPlace(layout: DockLayoutSnapshot, pane: string, of: string): DockLayoutSnapshot {
  return {
    ...layout,
    root: withRoot(layout, (stack) => (stack.panes.includes(of) ? stackOf(stack.panes.map((other) => (other === of ? pane : other)), pane) : stack)),
    closed: closedWithout(layout, (closed) => closed === pane),
  };
}

/**
 * A closed sketch beside an open one, or below it: it takes half of that one's pane, and of no other (D81). The two are a split of
 * their own, also in a split that runs the same way (library update PRD D23): spliced into it, they would give it weights, and a
 * phone's tools, fitted by the dock only in a split without them, would take half the screen. The dock merges the nest into a
 * weighted split itself, and keeps it in one without weights (ng-bootstrap#504).
 */
export function withSketchBeside(layout: DockLayoutSnapshot, pane: string, beside: string, direction: DockSplitNode['direction']): DockLayoutSnapshot {
  const opened: DockStackNode = { kind: 'stack', panes: [pane], activePane: pane };
  const split = (node: DockLayoutNode): DockLayoutNode => {
    if (node.kind === 'stack') return node.panes.includes(beside) ? { kind: 'split', direction, children: [node, opened], sizes: [1, 1] } : node;
    const weights = weightsOf(node);
    // A split keeps the children it had.
    return splitOf(
      node.direction,
      node.children.map((child, i) => ({ node: split(child), weight: weights[i] })),
      hasWeights(node),
    )!;
  };
  return {
    ...layout,
    root: layout.root === null ? opened : split(layout.root),
    closed: closedWithout(layout, (closed) => closed === pane),
  };
}

/**
 * The layout without a sketch's pane. Its room goes to the sketch next to it, where it came from (D81): the tool windows
 * docked beside them keep their size.
 */
export function withoutSketch(layout: DockLayoutSnapshot, pane: string): DockLayoutSnapshot {
  const without = (node: DockLayoutNode): DockLayoutNode | null => {
    if (node.kind === 'stack') return node.panes.includes(pane) ? stackOf(node.panes.filter((other) => other !== pane), node.activePane) : node;
    const weights = weightsOf(node);
    const parts: { node: DockLayoutNode; weight: number }[] = [];
    let gone: { readonly at: number; readonly weight: number } | undefined;
    node.children.forEach((child, i) => {
      const left = without(child);
      if (left === null) gone = { at: parts.length, weight: weights[i] };
      else parts.push({ node: left, weight: weights[i] });
    });
    if (gone !== undefined) {
      const { at, weight } = gone;
      // The one before it first: a sketch opens after the one it is put beside.
      const heir = [parts[at - 1], parts[at], ...parts].find((part) => part !== undefined && hasSketch(part.node));
      if (heir !== undefined) heir.weight += weight;
    }
    return splitOf(node.direction, parts, hasWeights(node));
  };
  return {
    ...layout,
    root: layout.root === null ? null : without(layout.root),
    closed: closedWithout(layout, (closed) => closed === pane),
  };
}

/**
 * The layout without the panes of layouts that the drawing no longer has (a board or a sheet was deleted); `sketches` are the panes of those it
 * has. With none of them open, `next` takes the place of the first one that goes: the dock, asked to open it, has no place for it and floats it.
 */
export function withoutGoneSketches(layout: DockLayoutSnapshot, sketches: ReadonlySet<string>, next: string): DockLayoutSnapshot {
  const open = layout.root === null ? [] : panesOf(layout.root);
  const gone = open.filter((pane) => isSketchPane(pane) && !sketches.has(pane));
  const [first] = gone;
  if (first === undefined) return layout;
  const kept = open.some((pane) => sketches.has(pane)) ? layout : withSketchInPlace(layout, next, first);
  return gone.reduce((left, pane) => withoutSketch(left, pane), kept);
}

/** Which panes stand where, without their sizes and which is in front. */
const shapeOf = (node: DockLayoutNode): string => (node.kind === 'stack' ? `[${node.panes.join()}]` : `${node.direction}(${node.children.map(shapeOf).join()})`);

const windowsOf = (node: DockLayoutNode): string =>
  panesOf(node)
    .filter((pane) => !isSketchPane(pane))
    .sort()
    .join();

const hasSketch = (node: DockLayoutNode): boolean => panesOf(node).some(isSketchPane);

const splitsIn = (node: DockLayoutNode): DockSplitNode[] => (node.kind === 'stack' ? [] : [node, ...node.children.flatMap(splitsIn)]);

/**
 * What the user did in the dock, with the tool windows docked beside the sketches as large as they were when a sketch moved
 * (D81): the dock shares the room a pane leaves among all that is left in its split, the windows too. A divider's drag and
 * a window's own move stay as the dock has them.
 */
export function withWindowsKept(before: DockLayoutSnapshot, after: DockLayoutSnapshot): DockLayoutSnapshot {
  if (before.root === null || after.root === null || shapeOf(before.root) === shapeOf(after.root)) return after;
  const splits = splitsIn(before.root);
  let changed = false;
  const keep = (node: DockLayoutNode): DockLayoutNode => {
    if (node.kind === 'stack') return node;
    const children = node.children.map(keep);
    const weights = weightsOf(node);
    const windows = windowsOf(node);
    const was = windows === '' ? undefined : splits.find((split) => split.direction === node.direction && windowsOf(split) === windows);
    // A split without weights is the dock's to fit to its windows (library update PRD D23): there is no size to keep, and weights of 1
    // each would hold a phone's tools at half the screen, as the dock keeps the weights it is given.
    if (was === undefined || !hasWeights(was)) return { ...node, children };
    const total = weightsOf(was).reduce((sum, weight) => sum + weight, 0);
    const shareOf = (child: DockLayoutNode): number | undefined => {
      const at = was.children.findIndex((other) => !hasSketch(other) && windowsOf(other) === windowsOf(child));
      return at < 0 ? undefined : weightsOf(was)[at] / total;
    };
    const shares = children.map((child) => (hasSketch(child) ? null : shareOf(child)));
    // Windows that stand to each other in another way than before have no size to keep.
    if (shares.includes(undefined) || !shares.includes(null)) return { ...node, children };
    const rest = 1 - shares.reduce<number>((sum, share) => sum + (share ?? 0), 0);
    const sketches = weights.reduce((sum, weight, i) => (shares[i] === null ? sum + weight : sum), 0);
    changed = true;
    return { ...node, children, sizes: shares.map((share, i) => share ?? (weights[i] / sketches) * rest) };
  };
  const root = keep(after.root);
  return changed ? { ...after, root } : after;
}

/**
 * `withWindowsKept` across every layout the dock tells of one move, until the sizes have gone back to it (D81).
 *
 * The dock can tell of a move more than once: a pane docked by a drop is fitted a frame later, and that fit commits the
 * split's weights again, in the same shape. Measured against the layout it told of last, that second one has the same shape
 * and keeps nothing, so the windows kept the room the dock had shared with them (the sketch panes E2E, on CI only, where the
 * frame came before the editor's timer). Each is measured against the layout before the move instead, until the editor has
 * given the dock the sizes (`given`).
 */
export class KeptWindows {
  private move: { before: DockLayoutSnapshot; told: DockLayoutInput } | null = null;

  /**
   * The layout to give the dock back for `after`, which it told of while the editor showed `current`: the windows as large
   * as before the move, or null when there is none. The move goes on only from the layout it told of last; a layout the
   * editor set in between starts another.
   */
  told(current: DockLayoutInput, after: DockLayoutInput): DockLayoutSnapshot | null {
    const before = this.move !== null && this.move.told === current ? this.move.before : snapshotOf(current);
    const next = snapshotOf(after);
    const kept = withWindowsKept(before, next);
    this.move = kept === next ? null : { before, told: after };
    return kept === next ? null : kept;
  }

  /** The dock has the sizes: the next move starts from what it shows. */
  given(): void {
    this.move = null;
  }
}

/** How the sketches stand to each other, without the tool windows docked among them; null when none is open. */
export function sketchTree(layout: DockLayoutSnapshot): DockLayoutNode | null {
  return withRoot(layout, (stack) => stackOf(stack.panes.filter(isSketchPane), stack.activePane));
}

/**
 * The layout with the drawing's pane alone, as it is kept for every drawing (D88): it stands where the first sketch does,
 * and takes the room of the others.
 */
export function foldSketches(layout: DockLayoutSnapshot): DockLayoutSnapshot {
  let placed = false;
  const fold = (node: DockLayoutNode): DockLayoutNode | null => {
    if (node.kind === 'stack') {
      const at = node.panes.findIndex(isSketchPane);
      if (at < 0) return node;
      const tools = (panes: readonly string[]) => panes.filter((pane) => !isSketchPane(pane));
      if (placed) return stackOf(tools(node.panes), node.activePane);
      placed = true;
      const front = node.activePane === undefined || isSketchPane(node.activePane) ? DRAWING_PANE : node.activePane;
      return stackOf([...node.panes.slice(0, at), DRAWING_PANE, ...tools(node.panes.slice(at))], front);
    }
    const weights = weightsOf(node);
    const parts: { node: DockLayoutNode; weight: number }[] = [];
    let drawing: { weight: number } | undefined;
    let freed = 0;
    node.children.forEach((child, i) => {
      const before = placed;
      const folded = fold(child);
      if (folded === null) {
        freed += weights[i];
        return;
      }
      const part = { node: folded, weight: weights[i] };
      parts.push(part);
      if (placed && !before) drawing = part;
    });
    if (drawing !== undefined) drawing.weight += freed;
    return splitOf(node.direction, parts, hasWeights(node));
  };
  return { ...layout, root: layout.root === null ? null : fold(layout.root), closed: closedWithout(layout, isSketchPane) };
}

/**
 * A folded layout with a drawing's sketches where its one pane stands (D88). A sketch the drawing no longer has is left
 * out; without any, the drawing's pane stays alone.
 */
export function unfoldSketches(layout: DockLayoutSnapshot, tree: DockLayoutNode | null, sketches: ReadonlySet<string>): DockLayoutSnapshot {
  const known = tree === null ? null : withStacks(tree, (stack) => stackOf(stack.panes.filter((pane) => sketches.has(pane)), stack.activePane));
  if (known === null) return layout;
  const root = withRoot(layout, (stack) => {
    if (!stack.panes.includes(DRAWING_PANE)) return stack;
    // The windows among the drawing's tabs go with the first sketch.
    let tools = stack.panes.filter((pane) => pane !== DRAWING_PANE);
    const front = stack.activePane !== undefined && tools.includes(stack.activePane) ? stack.activePane : undefined;
    return withStacks(known, (first) => {
      if (tools.length === 0) return first;
      const joined = stackOf([...first.panes, ...tools], front ?? first.activePane);
      tools = [];
      return joined;
    });
  });
  return { ...layout, root, closed: closedWithout(layout, isSketchPane) };
}

/** How a drawing's sketches were left: how they stand to each other, and which was active. */
export interface KeptSketches {
  readonly root: DockLayoutNode;
  /** The active one's pane. */
  readonly active: string;
  /** The board the page was about, by its id, also while a sheet was in view; absent for a design's first one (multi-board PRD D42). */
  readonly board?: number;
}

interface KeptDrawing extends KeptSketches {
  readonly drawing: string;
}

/** The browser keeps the drawings the user left last. */
const KEPT_DRAWINGS = 50;

function isNode(value: unknown): value is DockLayoutNode {
  if (!isRecord(value)) return false;
  if (value['kind'] === 'stack') {
    const panes = value['panes'];
    return Array.isArray(panes) && panes.length > 0 && panes.every((pane) => typeof pane === 'string');
  }
  const { kind, direction, children, sizes } = value;
  return (
    kind === 'split' &&
    (direction === 'horizontal' || direction === 'vertical') &&
    Array.isArray(children) &&
    children.every(isNode) &&
    (sizes === undefined || (Array.isArray(sizes) && sizes.every((size) => typeof size === 'number' && size > 0)))
  );
}

const isKeptDrawing = (value: unknown): value is KeptDrawing => {
  if (!isRecord(value) || typeof value['drawing'] !== 'string' || typeof value['active'] !== 'string' || !isNode(value['root'])) return false;
  if (value['board'] !== undefined && typeof value['board'] !== 'number') return false;
  const panes = panesOf(value['root']);
  // The dock shows a pane once.
  return new Set(panes).size === panes.length;
};

/** What the browser kept, however it was changed by hand since. */
const keptDrawings = (store: unknown): KeptDrawing[] => (Array.isArray(store) ? store.filter(isKeptDrawing) : []);

/** A drawing's sketches as they were left (D88), or null. */
export function keptSketches(store: unknown, drawing: string): KeptSketches | null {
  return keptDrawings(store).find((kept) => kept.drawing === drawing) ?? null;
}

/**
 * The pane a drawing opens on when the browser keeps nothing for it: model space's, but a PCB design's first sheet, its schematic
 * (docs/mercator_command_ui_PRD.md D1). A design without a sheet opens on its board.
 */
export const openingPane = (sketches: readonly Sketch[], design: boolean): string =>
  (design ? sketches.find(({ sheet }) => sheet)?.pane : undefined) ?? DRAWING_PANE;

/** The store with a drawing's sketches as they are now; with the pane it opens on alone (`opening`), there is nothing to keep. */
export function keepSketches(store: unknown, drawing: string, { root, active, board }: KeptSketches, opening: string = DRAWING_PANE): readonly KeptDrawing[] {
  const others = keptDrawings(store).filter((kept) => kept.drawing !== drawing);
  const asOpened = board === undefined && root.kind === 'stack' && root.panes.length === 1 && root.panes[0] === opening;
  return asOpened ? others : [{ drawing, root, active, ...(board === undefined ? {} : { board }) }, ...others].slice(0, KEPT_DRAWINGS);
}
