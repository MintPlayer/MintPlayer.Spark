import type { TypedMode, TypedNumberRow } from '@mintplayer/mercator-snap';

// The typed numbers panel as data (annotation PRD D23): which rows it lists, what is ticked, what each button does to the ticked rows.
// The rows come from the worker (`typedNumberRows`); nothing here knows it.

/** The rows the list shows: all, or only the ones that differ from their measured length (settled ones too: the owner may want to look again). */
export const visibleRows = (rows: readonly TypedNumberRow[], onlyDiffering: boolean): readonly TypedNumberRow[] => (onlyDiffering ? rows.filter((r) => r.differs) : rows);

/** A row with its tick put on or off. */
export function toggled(selected: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> {
  if (selected.has(id) === on) return selected;
  const next = new Set(selected);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}

/** Ticks only rows that are listed: a dimension that left the list (settled, or text taken away) loses its tick. */
export function pruned(selected: ReadonlySet<string>, rows: readonly TypedNumberRow[]): ReadonlySet<string> {
  const ids = new Set(rows.map((r) => r.id));
  const kept = [...selected].filter((id) => ids.has(id));
  return kept.length === selected.size ? selected : new Set(kept);
}

/** All the listed rows ticked, or none of them. */
export const allTicked = (rows: readonly TypedNumberRow[], on: boolean): ReadonlySet<string> => new Set(on ? rows.map((r) => r.id) : []);

/** The ids a button acts on: "meant this way" skips the rows that are settled already; "mark again" takes only those; "measured" takes every ticked one. */
export function idsFor(rows: readonly TypedNumberRow[], selected: ReadonlySet<string>, mode: TypedMode): string[] {
  return rows.filter((r) => selected.has(r.id) && (mode === 'settle' ? !r.settled : mode === 'unsettle' ? r.settled : true)).map((r) => r.id);
}

/** What the panel's header says: how many numbers there are, and how many of them differ and nobody settled. */
export function counts(rows: readonly TypedNumberRow[]): { readonly total: number; readonly differing: number; readonly marked: number } {
  return { total: rows.length, differing: rows.filter((r) => r.differs).length, marked: rows.filter((r) => r.marked).length };
}

/** The difference as a person reads it: `+0.05 m`, in the language's own decimal sign, with the decimals of the typed number (two at least). */
export function differenceText(row: Pick<TypedNumberRow, 'difference' | 'decimals' | 'unit'>, language: string): string {
  const digits = Math.max(row.decimals, 2);
  const number = new Intl.NumberFormat(language, { minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: 'exceptZero' }).format(row.difference);
  return row.unit === '' ? number : `${number} ${row.unit}`;
}
