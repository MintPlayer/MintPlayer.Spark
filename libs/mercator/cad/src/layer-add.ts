import type { Command } from './edits';
import type { RecordObject, RecordValue } from './records';

// A layer added to the drawing (docs/spark_client_objects_PRD.md D13): the new record of the head and the layer table
// with its entry, written through the edit layer as the application id of link-mode.ts is.

/** Why a name is no layer name: it is empty, it has a character a DXF name cannot have or is too long, or a layer has it. */
export type LayerNameRefusal = 'empty' | 'invalid' | 'duplicate';

const invalidCharacters = /[<>/\\":;?*|,=`]/;
const frozenAndLocked = 1 | 4;
const LONGEST_NAME = 255;

/** A layer's name from somewhere else, a code library for one, as a drawing can have it: what a name can't hold becomes `_`. */
export const layerNameFrom = (text: string): string => text.trim().replace(new RegExp(invalidCharacters, 'g'), '_').slice(0, LONGEST_NAME);

/** The refusal a name earns, or null when it can name a new layer. `existing` are the names the table has. */
export function layerNameRefusal(name: string, existing: Iterable<string>): LayerNameRefusal | null {
  if (name.trim().length === 0) return 'empty';
  if (name.length > LONGEST_NAME || invalidCharacters.test(name)) return 'invalid';
  const upper = name.toUpperCase();
  for (const known of existing) if (known.toUpperCase() === upper) return 'duplicate';
  return null;
}

/**
 * The command that adds a layer: its record, a copy of the template (layer 0's) with the new name, owned by the table,
 * switched on, not frozen and not locked, and with none of the template's extension dictionary, reactors or extended
 * data; and the table's record with the entry, appended, so the indexes of the layers there are stay valid. Its inverses
 * remove the record and put the old table back.
 */
export function layerAddCommand(
  commandName: string,
  name: string,
  table: readonly [string, RecordObject],
  template: RecordObject,
  handle: number,
): Command | { refused: LayerNameRefusal } {
  const byName = table[1]['byName'];
  const pairs = byName !== null && typeof byName === 'object' && !Array.isArray(byName) && Array.isArray(byName['$m']) ? (byName['$m'] as [string, RecordValue][]) : [];
  const refused = layerNameRefusal(name, pairs.map(([key]) => String(key)));
  if (refused !== null) return { refused };
  const items = Array.isArray(table[1]['items']) ? (table[1]['items'] as RecordValue[]) : [];
  const key = handle.toString(16).toUpperCase();
  const record: RecordObject = { ...template };
  delete record['xDictionary'];
  delete record['reactors'];
  delete record['extendedData'];
  record['name'] = name;
  record['owner'] = { $h: table[0] };
  record['isOn'] = true;
  record['flags'] = (typeof template['flags'] === 'number' ? template['flags'] : 0) & ~frozenAndLocked;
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
