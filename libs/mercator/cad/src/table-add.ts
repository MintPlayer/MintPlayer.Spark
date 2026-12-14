import type { Command } from './edits';
import { layerNameRefusal, type LayerNameRefusal } from './layer-add';
import type { RecordObject, RecordValue } from './records';

// Table entries added from another drawing's records (docs/mercator_shortcuts_PRD.md D31): the layer, linetype and text
// style a pasted shape names, which the target drawing lacks. Each is one `Command`, written as `layerAddCommand` is (the
// new record and the table's record with the entry, appended), so a paste composes them with its entities into one
// command and one undo takes everything back.
//
// The source record is taken as the clipboard holds it, except for what is the source drawing's own: its extension
// dictionary, reactors and extended data (handles of objects the target lacks), and the owner, which becomes the target's
// table. A reference inside it to another head row (a layer's linetype, a linetype segment's text style) has to be
// remapped to the target's handle first (`shapeRemapper` in clipboard.ts).

/** Why a name is no table entry name: the refusals of `layerNameRefusal` (a DXF name is a DXF name in every table). */
export type TableNameRefusal = LayerNameRefusal;

const frozenAndLocked = 1 | 4;

const pairsOf = (table: RecordObject): [string, RecordValue][] => {
  const byName = table['byName'];
  return byName !== null && typeof byName === 'object' && !Array.isArray(byName) && Array.isArray(byName['$m']) ? (byName['$m'] as [string, RecordValue][]) : [];
};

/** The record the source gives the table: its members, with what is the source drawing's own dropped and the table as owner. */
function ownRecord(source: RecordObject, table: readonly [string, RecordObject]): RecordObject {
  const record: RecordObject = { ...source };
  delete record['xDictionary'];
  delete record['reactors'];
  delete record['extendedData'];
  record['owner'] = { $h: table[0] };
  return record;
}

/**
 * The command that puts `record` (which names the table as its owner) under `handle` and appends its entry to the table, or
 * the refusal its name earns. The other table commands of the library (a new linetype, a UCS) are built on it.
 */
export function entryCommand(commandName: string, table: readonly [string, RecordObject], record: RecordObject, handle: number): Command | { refused: TableNameRefusal } {
  const name = typeof record['name'] === 'string' ? record['name'] : '';
  const pairs = pairsOf(table[1]);
  const refused = layerNameRefusal(name, pairs.map(([key]) => String(key)));
  if (refused !== null) return { refused };
  const items = Array.isArray(table[1]['items']) ? (table[1]['items'] as RecordValue[]) : [];
  const key = handle.toString(16).toUpperCase();
  const changed: RecordObject = {
    ...table[1],
    byName: { $m: [...pairs, [name.toUpperCase(), items.length]] },
    items: [...items, { $h: key }],
  };
  return {
    name: commandName,
    operations: [
      { op: 'put', handle: table[0], record: changed },
      { op: 'put', handle: key, record },
    ],
    inverses: [
      { op: 'remove', handle: key },
      { op: 'put', handle: table[0], record: table[1] },
    ],
  };
}

/**
 * The command that takes an entry out of its table: its record leaves, and the table loses the entry, the later entries'
 * indexes closing the gap. Nothing may refer to the record any more.
 */
export function entryDeleteCommand(commandName: string, table: readonly [string, RecordObject], handle: string, record: RecordObject): Command {
  const items = Array.isArray(table[1]['items']) ? (table[1]['items'] as RecordValue[]) : [];
  const index = items.findIndex((item) => item !== null && typeof item === 'object' && !Array.isArray(item) && item['$h'] === handle);
  const pairs = pairsOf(table[1])
    .filter(([, at]) => at !== index)
    .map(([key, at]): [string, RecordValue] => [key, typeof at === 'number' && at > index ? at - 1 : at]);
  const changed: RecordObject = { ...table[1], items: items.filter((_, at) => at !== index) };
  if (pairs.length === 0) delete changed['byName'];
  else changed['byName'] = { $m: pairs };
  return {
    name: commandName,
    operations: [
      { op: 'put', handle: table[0], record: changed },
      { op: 'remove', handle },
    ],
    inverses: [
      { op: 'put', handle, record },
      { op: 'put', handle: table[0], record: table[1] },
    ],
  };
}

/**
 * The command that adds a layer copied from another drawing: the source layer's record, with its name, colour, lineweight,
 * plot flags and the rest kept, where `layerAddCommand` copies layer 0's. `lineType` is the target's handle for the
 * source layer's linetype, found by name (null leaves the layer on the default); a `lineType` in the source record is never
 * taken as it stands, because the handle means nothing here. The layer keeps its on/off state, and is neither frozen nor
 * locked, so pasting never hides a shape or makes it hard to edit; its material, which is another object's handle, is left
 * out.
 */
export function layerCopyCommand(
  commandName: string,
  table: readonly [string, RecordObject],
  source: RecordObject,
  lineType: string | null,
  handle: number,
): Command | { refused: TableNameRefusal } {
  const record = ownRecord(source, table);
  delete record['material'];
  if (lineType === null) delete record['lineType'];
  else record['lineType'] = { $h: lineType };
  record['flags'] = (typeof source['flags'] === 'number' ? source['flags'] : 0) & ~frozenAndLocked;
  return entryCommand(commandName, table, record, handle);
}

/** The command that adds a linetype copied from another drawing: the source record, whose segments' text styles are already the target's. */
export function lineTypeAddCommand(commandName: string, table: readonly [string, RecordObject], source: RecordObject, handle: number): Command | { refused: TableNameRefusal } {
  return entryCommand(commandName, table, ownRecord(source, table), handle);
}

/** The command that adds a text style copied from another drawing: the source record, with its font, height, width and oblique angle. */
export function textStyleAddCommand(commandName: string, table: readonly [string, RecordObject], source: RecordObject, handle: number): Command | { refused: TableNameRefusal } {
  return entryCommand(commandName, table, ownRecord(source, table), handle);
}
