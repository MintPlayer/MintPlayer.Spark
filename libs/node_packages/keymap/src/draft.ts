import { clashes, type Binding, type BindingKind, type Change, type CommandBindings, type Keymap, type KeymapRules } from './keymap.js';

// A settings page's working copy of a user's bindings, and its two-way translation to the stored diff over a preset.

/** A row's effective bindings, in the stored form. */
export interface RowBindings {
  readonly keys: readonly string[];
  readonly aliases: readonly string[];
  readonly gestures: readonly string[];
}

/** Every listed command's effective bindings, by command id. */
export type Draft = Readonly<Record<string, RowBindings>>;

const EMPTY: RowBindings = { keys: [], aliases: [], gestures: [] };

const FIELD = { key: 'keys', alias: 'aliases', gesture: 'gestures' } as const satisfies Record<BindingKind, keyof RowBindings>;
const KINDS: readonly BindingKind[] = ['key', 'alias', 'gesture'];

/** The bindings a keymap gives each of `ids` and every other command it binds (they can clash with a row's). */
export function draftOf(keymap: Keymap, ids: readonly string[]): Draft {
  const draft: Record<string, RowBindings> = {};
  for (const id of new Set([...ids, ...keymap.bindings.map((b) => b.command)])) {
    const own: CommandBindings = keymap.of(id);
    draft[id] = { keys: [...own.keys], aliases: [...own.aliases], gestures: [...own.gestures] };
  }
  return draft;
}

const rowOf = (draft: Draft, id: string): RowBindings => draft[id] ?? EMPTY;

/** One kind of a row's bindings. */
export const valuesOf = (draft: Draft, id: string, kind: BindingKind): readonly string[] => rowOf(draft, id)[FIELD[kind]];

/** The draft with `value` added to a row, unless it is there. */
export function withBinding(draft: Draft, id: string, kind: BindingKind, value: string): Draft {
  const row = rowOf(draft, id);
  if (row[FIELD[kind]].includes(value)) return draft;
  return { ...draft, [id]: { ...row, [FIELD[kind]]: [...row[FIELD[kind]], value] } };
}

/** The draft with `value` taken off a row. */
export function withoutBinding(draft: Draft, id: string, kind: BindingKind, value: string): Draft {
  const row = rowOf(draft, id);
  if (!row[FIELD[kind]].includes(value)) return draft;
  return { ...draft, [id]: { ...row, [FIELD[kind]]: row[FIELD[kind]].filter((v) => v !== value) } };
}

/** The draft with a row put back to what `base` has for it (the row's own reset). */
export function withRowReset(draft: Draft, base: Draft, id: string): Draft {
  return { ...draft, [id]: rowOf(base, id) };
}

/** The draft as the engine reads bindings, for {@link clashes}. */
export function bindingsOf(draft: Draft): Binding[] {
  const bindings: Binding[] = [];
  for (const [command, row] of Object.entries(draft)) {
    for (const kind of KINDS) for (const value of row[FIELD[kind]]) bindings.push({ command, kind, value });
  }
  return bindings;
}

/**
 * The other commands that already hold `value` as a `kind`, were it added to `id`: a key or a gesture used elsewhere, or
 * an alias that is another command's id or alias. Empty when nothing stands in the way.
 */
export function ownersOf(draft: Draft, ids: readonly string[], id: string, kind: BindingKind, value: string, rules: KeymapRules = {}): string[] {
  const trial = bindingsOf(withBinding(draft, id, kind, value));
  const clash = clashes(trial, ids, rules).find((c) => c.kind === kind && c.value === value && c.commands.includes(id));
  return clash === undefined ? [] : clash.commands.filter((command) => command !== id);
}

/** Whether a row differs from `base`. */
export function rowChanged(draft: Draft, base: Draft, id: string): boolean {
  const a = rowOf(draft, id);
  const b = rowOf(base, id);
  return KINDS.some((kind) => {
    const mine = a[FIELD[kind]];
    const theirs = b[FIELD[kind]];
    return mine.length !== theirs.length || mine.some((v) => !theirs.includes(v));
  });
}

/** The user's diff over the preset: what the draft adds to `base` and what it takes off. */
export function diffOf(draft: Draft, base: Draft): Change[] {
  const changes: Change[] = [];
  for (const command of new Set([...Object.keys(draft), ...Object.keys(base)])) {
    for (const kind of KINDS) {
      const mine = valuesOf(draft, command, kind);
      const theirs = valuesOf(base, command, kind);
      for (const value of mine) if (!theirs.includes(value)) changes.push({ command, kind, op: 'add', value });
      for (const value of theirs) if (!mine.includes(value)) changes.push({ command, kind, op: 'remove', value });
    }
  }
  return changes;
}

/**
 * The stored changes the page does not edit, because this version of the app has no such command. Store them again with
 * the diff, so a save never drops what a newer version wrote.
 */
export const unknownChanges = (changes: readonly Change[], ids: readonly string[]): Change[] =>
  changes.filter((change) => !ids.includes(change.command));

/** Whether a stored value is a {@link Change}. Its binding may still be one the grammar refuses, which `resolve` ignores. */
export function isChange(value: unknown): value is Change {
  const change = value as Partial<Change> | null;
  return (
    change !== null &&
    typeof change === 'object' &&
    typeof change.command === 'string' &&
    typeof change.value === 'string' &&
    (change.kind === 'key' || change.kind === 'alias' || change.kind === 'gesture') &&
    (change.op === 'add' || change.op === 'remove')
  );
}
