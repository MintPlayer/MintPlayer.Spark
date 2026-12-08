import { headerCommand, type Command } from './edits';
import { layerNameRefusal, type LayerNameRefusal } from './layer-add';
import type { RecordObject, RecordValue } from './records';
import { entryCommand } from './table-add';

// User coordinate systems as records (docs/mercator_styles_symbols_PRD.md D8, D37). A named system is a record of the UCS
// table; the active one is the header's $UCSNAME, $UCSORG, $UCSXDIR and $UCSYDIR, which the model calls ucsName,
// modelSpaceOrigin, modelSpaceXAxis and modelSpaceYAxis. Mercator's systems are rotations about Z with an origin
// ("pure about rotations", D8), so a system is a name, an origin and an angle; the Y axis is the X axis turned a quarter.

/** A system's state as the core's command context carries it (core's `Ucs`): radians, X axis from world X, counter-clockwise. */
export interface ActiveUcs {
  readonly name: string | null;
  readonly origin: readonly [number, number];
  readonly angle: number;
}

/** The world coordinate system: the one a drawing is in when it names none. */
export const WORLD_UCS: ActiveUcs = { name: null, origin: [0, 0], angle: 0 };

/** A named system as the UCS table holds it. */
export interface NamedUcs extends ActiveUcs {
  readonly handle: string;
  readonly name: string;
}

/** Why a name is no system's name: the refusals of `layerNameRefusal` (a DXF name is a DXF name in every table). */
export type UcsNameRefusal = LayerNameRefusal;

const isObject = (value: RecordValue | undefined): value is { [key: string]: RecordValue } => value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value);

const numberOf = (value: RecordValue | undefined, fallback: number): number => (typeof value === 'number' ? value : fallback);

/** The x and y of a stored XYZ; a member left out is the default's. */
function pointOf(value: RecordValue | undefined, fallback: readonly [number, number]): [number, number] {
  return isObject(value) ? [numberOf(value['x'], 0), numberOf(value['y'], 0)] : [fallback[0], fallback[1]];
}

const xyz = (x: number, y: number): RecordValue => ({ $t: 'XYZ', x, y, z: 0 });

/** The X and Y axes of a system at this angle, as stored XYZ values. */
function axesOf(angle: number): { xAxis: RecordValue; yAxis: RecordValue } {
  return { xAxis: xyz(Math.cos(angle), Math.sin(angle)), yAxis: xyz(-Math.sin(angle), Math.cos(angle)) };
}

/** The systems of the drawing's UCS table, in the table's order. */
export function namedUcsList(records: Iterable<readonly [string, RecordObject]>): NamedUcs[] {
  const systems: NamedUcs[] = [];
  for (const [handle, record] of records) {
    if (record.$t !== 'UCS' || typeof record['name'] !== 'string') continue;
    const [x, y] = pointOf(record['xAxis'], [1, 0]);
    systems.push({ handle, name: record['name'], origin: pointOf(record['origin'], [0, 0]), angle: Math.atan2(y, x) });
  }
  return systems;
}

/** The active system the head's header record holds; World when it holds none (`undefined`: a default header has no record). */
export function activeUcsOf(header: RecordObject | undefined): ActiveUcs {
  const name = typeof header?.['ucsName'] === 'string' && header['ucsName'] !== '' ? header['ucsName'] : null;
  const [x, y] = pointOf(header?.['modelSpaceXAxis'], [1, 0]);
  return { name, origin: pointOf(header?.['modelSpaceOrigin'], [0, 0]), angle: Math.atan2(y, x) };
}

/**
 * The command that makes a system active: the header's four members for a user system, or every member back at its default
 * for World (the temporary system of D37 is not saved, so it is never passed here). Its inverses restore the old members.
 */
export function ucsActivateCommand(name: string, header: RecordObject | undefined, ucs: ActiveUcs): Command {
  const members = ['ucsName', 'modelSpaceOrigin', 'modelSpaceXAxis', 'modelSpaceYAxis'];
  if (ucs.name === null) return headerCommand(name, header, {}, members);
  const { xAxis, yAxis } = axesOf(ucs.angle);
  return headerCommand(name, header, { ucsName: ucs.name, modelSpaceOrigin: xyz(ucs.origin[0], ucs.origin[1]), modelSpaceXAxis: xAxis, modelSpaceYAxis: yAxis }, []);
}

/** The command that adds a named system: its record, owned by the UCS table, and the table with the entry. */
export function ucsAddCommand(
  commandName: string,
  table: readonly [string, RecordObject],
  ucs: { readonly name: string; readonly origin: readonly [number, number]; readonly angle: number },
  handle: number,
): Command | { refused: UcsNameRefusal } {
  const record: RecordObject = { $t: 'UCS', owner: { $h: table[0] }, name: ucs.name, origin: xyz(ucs.origin[0], ucs.origin[1]), ...axesOf(ucs.angle) };
  return entryCommand(commandName, table, record, handle) as Command | { refused: UcsNameRefusal };
}

type Pairs = [string, RecordValue][];

const pairsOf = (table: RecordObject): Pairs => {
  const byName = table['byName'];
  return isObject(byName) && Array.isArray(byName['$m']) ? (byName['$m'] as Pairs) : [];
};

const itemsOf = (table: RecordObject): RecordValue[] => (Array.isArray(table['items']) ? table['items'] : []);

const indexOf = (table: RecordObject, handle: string): number => itemsOf(table).findIndex((item) => isObject(item) && item['$h'] === handle);

/** The command that renames a system: its record and the table's entry, which keeps its index. */
export function ucsRenameCommand(
  commandName: string,
  table: readonly [string, RecordObject],
  handle: string,
  record: RecordObject,
  newName: string,
): Command | { refused: UcsNameRefusal } {
  const index = indexOf(table[1], handle);
  const others = pairsOf(table[1]).filter(([, at]) => at !== index).map(([key]) => String(key));
  const refused = layerNameRefusal(newName, others);
  if (refused !== null) return { refused };
  const pairs = pairsOf(table[1]).map(([key, at]): [string, RecordValue] => (at === index ? [newName.toUpperCase(), at] : [key, at]));
  return {
    name: commandName,
    operations: [
      { op: 'put', handle, record: { ...record, name: newName } },
      { op: 'put', handle: table[0], record: { ...table[1], byName: { $m: pairs } } },
    ],
    inverses: [
      { op: 'put', handle: table[0], record: table[1] },
      { op: 'put', handle, record },
    ],
  };
}

/**
 * The command that deletes a system: its record leaves, and the table loses its entry, the later entries' indexes closing
 * the gap. The caller makes World active in the same command when the deleted system was the active one.
 */
export function ucsDeleteCommand(commandName: string, table: readonly [string, RecordObject], handle: string, record: RecordObject): Command {
  const index = indexOf(table[1], handle);
  const items = itemsOf(table[1]).filter((_, at) => at !== index);
  const pairs = pairsOf(table[1])
    .filter(([, at]) => at !== index)
    .map(([key, at]): [string, RecordValue] => [key, typeof at === 'number' && at > index ? at - 1 : at]);
  const changed: RecordObject = { ...table[1], items };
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
