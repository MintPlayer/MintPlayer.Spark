import type { Command, RecordObject, RecordValue } from '@mintplayer/mercator-cad';

// Renaming an entry of a symbol table (a block, a text style): its record takes the new name and the table's index by name
// follows, so everything that refers to the record, by handle, keeps working. Shared by the block and the text style commands.

const pairsOf = (table: RecordObject): [string, RecordValue][] => {
  const byName = table['byName'];
  return byName !== null && typeof byName === 'object' && !Array.isArray(byName) && Array.isArray(byName['$m']) ? (byName['$m'] as [string, RecordValue][]) : [];
};

/** The names a table has, in upper case, as its index holds them. */
export const tableNames = (table: RecordObject): string[] => pairsOf(table).map(([key]) => String(key));

/**
 * The command that renames the entry `record` of `table`. `refuse` judges the new name against the table's other names (the
 * entry's own is not among them, so a change of letter case is allowed).
 */
export function entryRenameCommand<R extends string>(
  name: string,
  table: readonly [string, RecordObject],
  record: readonly [string, RecordObject],
  newName: string,
  refuse: (name: string, others: readonly string[]) => R | null,
): Command | { readonly refused: R } {
  const oldName = String(record[1]['name'] ?? '');
  const others = tableNames(table[1]).filter((key) => key !== oldName.toUpperCase());
  const refusal = refuse(newName, others);
  if (refusal !== null) return { refused: refusal };
  const trimmed = newName.trim();
  const pairs = pairsOf(table[1]).map(([key, at]): [string, RecordValue] => (key === oldName.toUpperCase() ? [trimmed.toUpperCase(), at] : [key, at]));
  return {
    name,
    operations: [
      { op: 'put', handle: record[0], record: { ...record[1], name: trimmed } },
      { op: 'put', handle: table[0], record: { ...table[1], byName: { $m: pairs } } },
    ],
    inverses: [
      { op: 'put', handle: table[0], record: table[1] },
      { op: 'put', handle: record[0], record: record[1] },
    ],
  };
}
