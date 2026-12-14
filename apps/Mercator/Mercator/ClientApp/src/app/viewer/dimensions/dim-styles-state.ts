import { defaultDimStyle, type DimStyle } from '@mintplayer/mercator-annotate';
import type { DimStyleInfo, DimStyleOp } from '@mintplayer/mercator-snap';
import { copyName } from './dim-fields';

// What the dimension style form holds while it is open (annotation PRD D4, M10): the list of styles with what the user did to it, and
// the ops that say so when he presses OK. All pure; the dialog keeps one `StylesState` in a signal.

/** One line of the list: a style of the drawing (`origin` is its name there) or a new one. */
export interface StyleEntry {
  /** Stable while the form is open; the name can change. */
  readonly id: number;
  readonly name: string;
  readonly style: DimStyle;
  /** How many dimensions use it; null where the page cannot tell. */
  readonly uses: number | null;
  /** The name the drawing has for it; null for a new style. */
  readonly origin: string | null;
  /** The style a new one is a copy of (by its name in the drawing), null for one from scratch. */
  readonly from: string | null;
}

export interface StylesState {
  readonly entries: readonly StyleEntry[];
  /** The entries the user took away (only those the drawing has). */
  readonly removed: readonly StyleEntry[];
  readonly current: number | null;
  /** The entry that is being edited. */
  readonly selected: number | null;
  readonly next: number;
}

export function startState(styles: readonly DimStyleInfo[], current: string | null): StylesState {
  const entries = styles.map<StyleEntry>((s, id) => ({ id, name: s.name, style: s.style, uses: s.uses, origin: s.name, from: null }));
  const chosen = entries.find((e) => e.name === current) ?? entries[0];
  return { entries, removed: [], current: chosen?.id ?? null, selected: chosen?.id ?? null, next: entries.length };
}

const replace = (state: StylesState, id: number, patch: Partial<StyleEntry>): StylesState => ({ ...state, entries: state.entries.map((e) => (e.id === id ? { ...e, ...patch } : e)) });

export const entryOf = (state: StylesState, id: number | null): StyleEntry | null => state.entries.find((e) => e.id === id) ?? null;

export const select = (state: StylesState, id: number): StylesState => ({ ...state, selected: id });

/** A style is used when a dimension uses it, or when the page cannot tell and it is the one in force. */
export const isUsed = (state: StylesState, entry: StyleEntry): boolean => (entry.uses ?? 0) > 0 || (entry.uses === null && entry.origin !== null && entry.id === state.current);

export const setStyle = (state: StylesState, id: number, changes: Partial<DimStyle>): StylesState => {
  const entry = entryOf(state, id);
  return entry === null ? state : replace(state, id, { style: { ...entry.style, ...changes } });
};

/** A name is free when no other style has it (case does not count, as in the drawing's table). */
export const nameTaken = (state: StylesState, name: string, except: number | null): boolean => state.entries.some((e) => e.id !== except && e.name.toLowerCase() === name.trim().toLowerCase());

/** Why a name cannot be taken; null when it can. */
export function nameProblem(state: StylesState, name: string, id: number | null): 'empty' | 'taken' | null {
  if (name.trim() === '') return 'empty';
  return nameTaken(state, name, id) ? 'taken' : null;
}

export function rename(state: StylesState, id: number, name: string): StylesState {
  return nameProblem(state, name, id) === null ? replace(state, id, { name: name.trim() }) : state;
}

/** A new style that starts as a copy of the one with this id, or of the default style. */
export function add(state: StylesState, from: number | null, name?: string): StylesState {
  const source = entryOf(state, from);
  const taken = new Set(state.entries.map((e) => e.name));
  const entry: StyleEntry = {
    id: state.next,
    name: name ?? copyName(source?.name ?? 'Standard', taken),
    style: source?.style ?? defaultDimStyle,
    uses: 0,
    origin: null,
    from: source?.origin ?? null,
  };
  return { ...state, entries: [...state.entries, entry], selected: entry.id, next: state.next + 1 };
}

/** A style in use cannot go. The current one goes when another takes its place. */
export function remove(state: StylesState, id: number): StylesState {
  const entry = entryOf(state, id);
  if (entry === null || isUsed(state, entry) || state.entries.length < 2) return state;
  const entries = state.entries.filter((e) => e.id !== id);
  const fallback = entries[0].id;
  return {
    ...state,
    entries,
    removed: entry.origin === null ? state.removed : [...state.removed, entry],
    current: state.current === id ? fallback : state.current,
    selected: state.selected === id ? fallback : state.selected,
  };
}

export const setCurrent = (state: StylesState, id: number): StylesState => (entryOf(state, id) === null ? state : { ...state, current: id });

/** What differs between two styles. */
export function styleChanges(before: DimStyle, after: DimStyle): Partial<DimStyle> {
  const changes: Record<string, unknown> = {};
  for (const key of Object.keys(after) as (keyof DimStyle)[]) {
    if (key !== 'name' && after[key] !== before[key]) changes[key] = after[key];
  }
  return changes as Partial<DimStyle>;
}

/** Whether the form changed anything: OK is only for that. */
export const hasOps = (state: StylesState, original: readonly DimStyleInfo[], current: string | null): boolean => styleOps(state, original, current).length > 0;

/**
 * The ops the form answers with, in the order the worker applies them: renames, changes, new styles, the current one, and the removals.
 * A new style is created from the style it was copied from, with only what differs.
 */
export function styleOps(state: StylesState, original: readonly DimStyleInfo[], originalCurrent: string | null): DimStyleOp[] {
  const ops: DimStyleOp[] = [];
  const before = new Map(original.map((s) => [s.name, s.style]));
  for (const entry of state.entries) {
    if (entry.origin === null) continue;
    if (entry.name !== entry.origin) ops.push({ op: 'rename', name: entry.origin, to: entry.name });
  }
  for (const entry of state.entries) {
    if (entry.origin === null) continue;
    const changes = styleChanges(before.get(entry.origin) ?? entry.style, entry.style);
    if (Object.keys(changes).length > 0) ops.push({ op: 'change', name: entry.name, changes });
  }
  for (const entry of state.entries) {
    if (entry.origin !== null) continue;
    const base = (entry.from === null ? undefined : before.get(entry.from)) ?? defaultDimStyle;
    ops.push({ op: 'create', name: entry.name, from: entry.from, changes: styleChanges(base, entry.style) });
  }
  const current = entryOf(state, state.current);
  if (current !== null && current.origin !== originalCurrent) ops.push({ op: 'current', name: current.name });
  for (const entry of state.removed) ops.push({ op: 'remove', name: entry.origin as string });
  return ops;
}
