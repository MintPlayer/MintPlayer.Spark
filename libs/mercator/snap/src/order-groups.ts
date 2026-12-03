import type { GroupInfo } from '@mintplayer/mercator-cad';
import type { SelectedEntity } from './selection';

// Draw order, groups, hide and isolate (docs/mercator_PRD.md §5.41), as plain logic the worker and the page share.

/** DRAWORDER's options: above or under reference objects, or at the front or the back of the block's entities. */
export type OrderMode = 'front' | 'back' | 'above' | 'under';

/** An entity of a block, and its place in the block's draw order (`$k`, §5.33). */
export interface Placed {
  readonly handle: string;
  readonly place: number;
}

/**
 * The places the `moving` entities take (§5.41), among `siblings`, the entities they are drawn with. They keep their own
 * order. At the front or the back they take places beyond every other sibling's; above or under `reference` they take
 * places between it and the neighbour on that side, dividing the gap, so no other entity has to move.
 *
 * Null when it cannot be done: a reference that is not a sibling, or is itself moving, or no reference where one is
 * needed, or a gap too small to divide (two entities at one place). Nothing but the moving entities' places change.
 */
export function orderPlaces(siblings: readonly Placed[], moving: readonly string[], mode: OrderMode, reference?: string): Map<string, number> | null {
  const going = new Set(moving);
  const current = new Map(siblings.map((s) => [s.handle, s.place]));
  // The moving entities in their current order; one that is no sibling goes last, in the order given.
  const order = moving
    .map((handle, i) => ({ handle, place: current.get(handle) ?? Infinity, i }))
    .sort((a, b) => (a.place === b.place ? a.i - b.i : a.place - b.place))
    .map((entry) => entry.handle);
  const others = siblings.filter((s) => !going.has(s.handle)).sort((a, b) => a.place - b.place);
  const n = order.length;
  const result = new Map<string, number>();
  if (n === 0) return result;
  if (others.length === 0 && (mode === 'front' || mode === 'back')) {
    for (const handle of order) result.set(handle, current.get(handle) ?? 0);
    return result;
  }
  let lo = -Infinity;
  let hi = Infinity;
  if (mode === 'front') {
    lo = others[others.length - 1].place;
  } else if (mode === 'back') {
    hi = others[0].place;
  } else {
    const at = reference === undefined ? -1 : others.findIndex((s) => s.handle === reference);
    if (at < 0) return null;
    if (mode === 'above') {
      lo = others[at].place;
      hi = at + 1 < others.length ? others[at + 1].place : Infinity;
    } else {
      hi = others[at].place;
      lo = at > 0 ? others[at - 1].place : -Infinity;
    }
  }
  const places = order.map((_, i) => {
    if (hi === Infinity) return lo + 1 + i;
    if (lo === -Infinity) return hi - n + i;
    return lo + ((hi - lo) * (i + 1)) / (n + 1);
  });
  // Each place lies strictly between its neighbours (the gap held enough precision).
  let before = lo;
  for (const place of places) {
    if (!(place > before)) return null;
    before = place;
  }
  if (!(before < hi)) return null;
  order.forEach((handle, i) => result.set(handle, places[i]));
  return result;
}

/** The kinds TEXTTOFRONT brings forward. */
export type AnnotationKind = 'text' | 'dimension' | 'leader';

/**
 * What the organising commands do to entities (§5.41), as the `Modification` union takes them. The entities a command
 * changes come with it; GROUPEDIT's `entities` only name the group (a group they are all members of), and what it adds
 * or removes is in the change. Hide and isolate change no record: they are a view state.
 */
export type OrganiseChange =
  /** DRAWORDER: the entities move, above or under the `reference`, or to the front or the back. */
  | { readonly kind: 'order'; readonly mode: OrderMode; readonly reference?: SelectedEntity }
  /** TEXTTOFRONT: the annotations of these kinds, among the cells the page draws, come to the front. */
  | { readonly kind: 'textToFront'; readonly annotations: readonly AnnotationKind[] }
  /** GROUP: the entities become a group; an empty name is an unnamed one (`*A1`). */
  | { readonly kind: 'group'; readonly name: string; readonly description: string; readonly selectable: boolean }
  /** UNGROUP: every group the entities are members of is dissolved. */
  | { readonly kind: 'ungroup' }
  | {
      readonly kind: 'groupEdit';
      readonly add?: readonly SelectedEntity[];
      readonly remove?: readonly SelectedEntity[];
      readonly name?: string;
      readonly description?: string;
      readonly selectable?: boolean;
    }
  | { readonly kind: 'hide' }
  | { readonly kind: 'isolate' }
  | { readonly kind: 'unisolate' };

/** Whether a change is one of the organising commands'. */
export const isOrganiseChange = (change: { readonly kind: string }): change is OrganiseChange =>
  ['order', 'textToFront', 'group', 'ungroup', 'groupEdit', 'hide', 'isolate', 'unisolate'].includes(change.kind);

/** The kind of annotation an entity is, by the class it is stored as; null for any other entity. */
export function annotationKind(className: string): AnnotationKind | null {
  if (className === 'TextEntity' || className === 'MText') return 'text';
  if (className.startsWith('Dimension')) return 'dimension';
  if (className === 'Leader' || className === 'MultiLeader') return 'leader';
  return null;
}

/**
 * What the session hides (§5.41), a view state that is not saved: entities hidden by handle, or all but those isolated.
 * What is made after an isolate shows: its handle is not below the seed the isolate took (handles only go up, §5.33).
 */
export class HiddenObjects {
  private readonly hidden = new Set<string>();
  private isolated: Set<string> | null = null;
  private base = 0;

  /** The state a worker states and a page takes: plain data. */
  static from(state: HiddenState): HiddenObjects {
    const objects = new HiddenObjects();
    for (const handle of state.hidden) objects.hidden.add(handle);
    if (state.isolated !== null) {
      objects.isolated = new Set(state.isolated);
      objects.base = state.base;
    }
    return objects;
  }

  /** Whether anything is hidden. */
  get active(): boolean {
    return this.hidden.size > 0 || this.isolated !== null;
  }

  isHidden(handle: string): boolean {
    if (this.hidden.has(handle)) return true;
    if (this.isolated === null || this.isolated.has(handle)) return false;
    return Number.parseInt(handle, 16) < this.base;
  }

  /** HIDEOBJECTS: these are hidden, with what already is. */
  hide(handles: Iterable<string>): void {
    for (const handle of handles) this.hidden.add(handle);
  }

  /** ISOLATEOBJECTS: only these show, with what is made from `base` (the handle seed) on. Hidden objects among them show. */
  isolate(handles: Iterable<string>, base: number): void {
    this.isolated = new Set(handles);
    this.base = base;
    for (const handle of this.isolated) this.hidden.delete(handle);
  }

  /** UNISOLATEOBJECTS: everything shows again, what was hidden too, as AutoCAD's does. */
  unisolate(): void {
    this.hidden.clear();
    this.isolated = null;
  }

  state(): HiddenState {
    return { hidden: [...this.hidden], isolated: this.isolated === null ? null : [...this.isolated], base: this.base };
  }
}

/** A `HiddenObjects` as data, to post between the worker and the page. */
export interface HiddenState {
  readonly hidden: string[];
  readonly isolated: string[] | null;
  readonly base: number;
}

/**
 * The entities a pick of `handle` selects when groups select (PICKSTYLE 1, §5.41): every member of every selectable
 * group it is in, and itself.
 */
export function selectionOfGroups(groups: readonly GroupInfo[], handle: string): string[] {
  const selected = new Set<string>([handle]);
  for (const group of groups) {
    if (!group.selectable || !group.members.includes(handle)) continue;
    for (const member of group.members) selected.add(member);
  }
  return [...selected];
}
