import type { Command, Operation } from './edits';
import type { LinElement, LinRotation, LinType } from './lin';
import type { ClipboardShape } from './clipboard';
import { withRecordKeyValues } from './record-xdata';
import type { RecordObject, RecordValue } from './records';
import type { XDataValue } from './mercator-xdata';
import { STYLE_APP } from './mercator-xdata';
import { entryCommand, entryDeleteCommand, type TableNameRefusal } from './table-add';

// What a style item becomes in a drawing that uses it (docs/mercator_styles_symbols_PRD.md D24, D25), as commands: a NEW
// linetype from a line style's elements, and a NEW block from a symbol's shapes and hotspot. `lineTypeAddCommand` and
// `layerCopyCommand` (table-add.ts) copy a record from another drawing; these make one, and name its source in MERCATOR_STYLE
// data (the style drawing's id, the item layer's handle and the version), which "Update from library" compares.

const TEXT = 2;
const ABSOLUTE = 1;

const isObject = (value: RecordValue | undefined): value is { [key: string]: RecordValue } => value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value);

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** A command that made a linetype, and how many shape elements it could not hold. */
export type LineTypeCreated = Command & { readonly dropped: number };

/**
 * The command that adds a linetype made from elements. A dash is a segment of its length; a text element attaches to the
 * dash before it, as an LTYPE holds it (a text style by name through `textStyles`, upper-cased names to handles; an absolute or
 * upright rotation sets the absolute flag, the angle in radians). A shape element needs a compiled .shx, which Mercator does not
 * write: it is left out and counted in `dropped`. `source` is written as MERCATOR_STYLE data. Refused with the reason a name
 * earns (a DXF name is a DXF name in every table).
 */
export function lineTypeCreateCommand(
  commandName: string,
  table: readonly [string, RecordObject],
  spec: LinType,
  handle: number,
  textStyles: ReadonlyMap<string, string>,
  source: Readonly<Record<string, XDataValue>>,
  appIds?: ReadonlyMap<string, string>,
): LineTypeCreated | { refused: TableNameRefusal } {
  const { segments, dropped } = segmentsOf(spec.elements, textStyles);
  let record: RecordObject = { $t: 'LineType', owner: { $h: table[0] }, name: spec.name, segments };
  if (spec.description !== '') record['description'] = spec.description;
  record = withRecordKeyValues(record, STYLE_APP, source, appIds);
  const command = entryCommand(commandName, table, record, handle);
  return 'refused' in command ? command : { ...command, dropped };
}

/**
 * The command that gives a linetype other elements (library update PRD D1): its record keeps its handle, its name and
 * everything else it holds, so what names it keeps working; `source` takes the place of its MERCATOR_STYLE data.
 */
export function lineTypeReplaceCommand(
  commandName: string,
  current: readonly [string, RecordObject],
  elements: readonly LinElement[],
  source: Readonly<Record<string, XDataValue>>,
  appIds?: ReadonlyMap<string, string>,
): Command {
  const [handle, old] = current;
  const record = withRecordKeyValues({ ...old, segments: segmentsOf(elements, new Map()).segments }, STYLE_APP, source, appIds);
  return { name: commandName, operations: [{ op: 'put', handle, record }], inverses: [{ op: 'put', handle, record: old }] };
}

/** A linetype's elements as its record's segments, and how many it cannot hold. */
function segmentsOf(elements: readonly LinElement[], textStyles: ReadonlyMap<string, string>): { segments: { [key: string]: RecordValue }[]; dropped: number } {
  const segments: { [key: string]: RecordValue }[] = [];
  let dropped = 0;
  for (const element of elements) {
    if (element.kind === 'dash') {
      segments.push(element.length === 0 ? { $t: 'LineTypeSegment' } : { $t: 'LineTypeSegment', length: element.length });
      continue;
    }
    if (element.kind === 'shape') {
      dropped++;
      continue;
    }
    let segment = segments.at(-1);
    if (segment === undefined || segment['text'] !== undefined) segments.push((segment = { $t: 'LineTypeSegment' }));
    const absolute = element.rotation !== undefined && element.rotation.mode !== 'relative';
    segment['flags'] = TEXT | (absolute ? ABSOLUTE : 0);
    segment['text'] = element.text;
    const style = textStyles.get(element.style.toUpperCase());
    if (style !== undefined) segment['style'] = { $h: style };
    if (element.scale !== undefined && element.scale !== 1) segment['scale'] = element.scale;
    if (element.rotation !== undefined && element.rotation.angle !== 0) segment['rotation'] = (element.rotation.angle * Math.PI) / 180;
    if (element.x !== undefined || element.y !== undefined) {
      segment['offset'] = { $t: 'XY', x: element.x ?? 0, y: element.y ?? 0 };
    }
  }
  return { segments, dropped };
}

const round = (value: number): number => Math.round(value * 1e9) / 1e9;

/**
 * The elements of a linetype record: each segment is its dash, then its text element when it has one (a segment of no length
 * that holds only a text element, as `lineTypeCreateCommand` makes for a leading one, is only the text). `styles` maps the
 * text styles' handles to their names. A segment with a shape is read as a dash only.
 */
export function lineTypeElementsOf(record: RecordObject, styles: ReadonlyMap<string, string>): LinElement[] {
  const elements: LinElement[] = [];
  const segments = Array.isArray(record['segments']) ? record['segments'] : [];
  for (const raw of segments) {
    if (!isObject(raw)) continue;
    const length = typeof raw['length'] === 'number' ? raw['length'] : 0;
    const flags = typeof raw['flags'] === 'number' ? raw['flags'] : 0;
    const isText = (flags & TEXT) !== 0 && typeof raw['text'] === 'string';
    if (!isText || length !== 0) elements.push({ kind: 'dash', length });
    if (!isText) continue;
    const styleHandle = isObject(raw['style']) && typeof raw['style']['$h'] === 'string' ? raw['style']['$h'] : undefined;
    const offset = isObject(raw['offset']) ? raw['offset'] : undefined;
    const angle = typeof raw['rotation'] === 'number' ? round((raw['rotation'] * 180) / Math.PI) : 0;
    const rotation: LinRotation | undefined = (flags & ABSOLUTE) !== 0 ? { mode: 'absolute', angle } : angle !== 0 ? { mode: 'relative', angle } : undefined;
    elements.push({
      kind: 'text',
      text: raw['text'] as string,
      style: (styleHandle === undefined ? undefined : styles.get(styleHandle)) ?? 'Standard',
      ...(typeof raw['scale'] === 'number' && raw['scale'] !== 1 ? { scale: raw['scale'] } : {}),
      ...(rotation === undefined ? {} : { rotation }),
      ...(offset !== undefined && typeof offset['x'] === 'number' && offset['x'] !== 0 ? { x: offset['x'] } : {}),
      ...(offset !== undefined && typeof offset['y'] === 'number' && offset['y'] !== 0 ? { y: offset['y'] } : {}),
    });
  }
  return elements;
}

/** A symbol's block: its name, its base point (the hotspot), the shapes it holds (as the clipboard holds them), and their layer. */
export interface BlockSpec {
  readonly name: string;
  readonly base: readonly [number, number];
  /** The entities, each as `builder.entityRecords` returns it: the entity's record first, then what travels with it. */
  readonly shapes: readonly ClipboardShape[];
  /** The handle of the layer the block's own BLOCK and ENDBLK, and every shape, are on (AutoCAD's layer 0 for a symbol, D24). */
  readonly layer: string;
  /** Keeps each shape's own layer (a pasted block definition, D45) instead of putting every shape on `layer`. */
  readonly keepLayers?: boolean;
  /**
   * Makes the shapes' ByLayer colour, linetype and lineweight ByBlock, so that the INSERT's own properties apply (D24).
   * `lineType` is the handle of the ByBlock linetype; a shape's linetype that is none, or one of `byLayerLineTypes`, becomes it.
   */
  readonly byBlock?: { readonly lineType: string | null; readonly byLayerLineTypes?: ReadonlySet<string> };
}

const BY_BLOCK_COLOR: RecordValue = { $t: 'Color', value: 0 };
const BY_BLOCK_WEIGHT = -2;
const BY_LAYER_WEIGHT = -1;

/** The value with every {"$h"} reference to a key of `handles` rewritten, `owner` members included. */
function remapped(value: RecordValue, handles: ReadonlyMap<string, string>): RecordValue {
  if (Array.isArray(value)) return value.map((item) => remapped(item, handles));
  if (!isObject(value)) return value;
  const copy: { [key: string]: RecordValue } = {};
  for (const [key, member] of Object.entries(value)) {
    copy[key] = key === '$h' && typeof member === 'string' && handles.has(member) ? handles.get(member)! : remapped(member, handles);
  }
  return copy;
}

/**
 * The command that adds a block made from shapes (a symbol, D24): the block record, its BLOCK (with the base point) and ENDBLK,
 * and the shapes' records, each under a handle `take` gives, in the order they are given, with the references among them
 * (a hatch's boundary entities) following. The shapes' own records are not changed. `source` is written as MERCATOR_STYLE data
 * on the block record. Refused with the reason a name earns.
 */
export function blockCreateCommand(
  commandName: string,
  table: readonly [string, RecordObject],
  spec: BlockSpec,
  take: () => number,
  source: Readonly<Record<string, XDataValue>>,
  appIds?: ReadonlyMap<string, string>,
): Command | { refused: TableNameRefusal } {
  const block = hex(take());
  const begin = hex(take());
  const end = hex(take());
  let record: RecordObject = {
    $t: 'BlockRecord',
    owner: { $h: table[0] },
    name: spec.name,
    begin: { $h: begin },
    end: { $h: end },
  };
  record = withRecordKeyValues(record, STYLE_APP, source, appIds);
  const added = entryCommand(commandName, table, record, parseInt(block, 16));
  if ('refused' in added) return added;

  const shapes = shapeOperations(spec, block, take);
  const operations: Operation[] = [
    ...added.operations,
    { op: 'put', handle: begin, record: { $t: 'Block', owner: { $h: block }, layer: { $h: spec.layer }, basePoint: basePointOf(spec) } },
    { op: 'put', handle: end, record: { $t: 'BlockEnd', owner: { $h: block }, layer: { $h: spec.layer } } },
    ...shapes.operations,
  ];
  const inverses: Operation[] = [...shapes.removals, ...added.inverses, { op: 'remove', handle: begin }, { op: 'remove', handle: end }];
  return { name: commandName, operations, inverses };
}

/** A block as it stands: its record, its BLOCK and ENDBLK, and its shapes with the records that travel with them. */
export interface CurrentBlock {
  readonly record: readonly [string, RecordObject];
  readonly begin: readonly [string, RecordObject];
  readonly end: readonly [string, RecordObject];
  readonly shapes: readonly ClipboardShape[];
}

/**
 * The command that gives a block other shapes and another base point (library update PRD D1): its record and its BLOCK keep
 * their handles and everything else they hold, so every INSERT of it keeps working and shows the new shapes; the old ones go
 * and the new ones take handles from `take`. The first operation is the block's record, the second its BLOCK's, then the old
 * shapes' removals and the new ones. `source` takes the place of its MERCATOR_STYLE data. `spec.name` is not looked at: a block
 * keeps its name.
 */
export function blockReplaceCommand(
  commandName: string,
  current: CurrentBlock,
  spec: BlockSpec,
  take: () => number,
  source: Readonly<Record<string, XDataValue>>,
  appIds?: ReadonlyMap<string, string>,
): Command {
  const [block, old] = current.record;
  const [begin, oldBegin] = current.begin;
  const shapes = shapeOperations(spec, block, take);
  const before = current.shapes.flat();
  return {
    name: commandName,
    operations: [
      { op: 'put', handle: block, record: withRecordKeyValues(old, STYLE_APP, source, appIds) },
      { op: 'put', handle: begin, record: { ...oldBegin, basePoint: basePointOf(spec) } },
      ...before.map(([handle]): Operation => ({ op: 'remove', handle })),
      ...shapes.operations,
    ],
    inverses: [
      ...shapes.removals,
      { op: 'put', handle: block, record: old },
      { op: 'put', handle: begin, record: oldBegin },
      ...before.map(([handle, record]): Operation => ({ op: 'put', handle, record })),
    ],
  };
}

/** The command that takes a block out of the drawing, with everything in it. Nothing may insert it any more. */
export function blockDeleteCommand(commandName: string, table: readonly [string, RecordObject], { record, begin, end, shapes }: CurrentBlock): Command {
  const entry = entryDeleteCommand(commandName, table, record[0], record[1]);
  const before = shapes.flat();
  return {
    name: commandName,
    operations: [...before.map(([handle]): Operation => ({ op: 'remove', handle })), ...entry.operations, { op: 'remove', handle: begin[0] }, { op: 'remove', handle: end[0] }],
    inverses: [...entry.inverses, ...[begin, end, ...before].map(([handle, old]): Operation => ({ op: 'put', handle, record: old }))],
  };
}

const basePointOf = (spec: BlockSpec): RecordValue => ({ $t: 'XYZ', x: spec.base[0], y: spec.base[1], z: 0 });

/** The shapes of a spec as the records of the block `block`, each under a handle `take` gives, and what takes them away again. */
function shapeOperations(spec: BlockSpec, block: string, take: () => number): { operations: Operation[]; removals: Operation[] } {
  const handles = new Map<string, string>();
  for (const shape of spec.shapes) for (const [old] of shape) handles.set(old, hex(take()));
  const operations: Operation[] = [];
  const removals: Operation[] = [];
  spec.shapes.forEach((shape, place) => {
    shape.forEach(([old, original], index) => {
      const made = remapped(original, handles) as RecordObject;
      delete made['$d'];
      if (index === 0) {
        made['owner'] = { $h: block };
        made['$k'] = place;
        if (spec.keepLayers !== true || made['layer'] === undefined) made['layer'] = { $h: spec.layer };
        if (spec.byBlock !== undefined) {
          if (made['color'] === undefined || (isObject(made['color']) && made['color']['value'] === 256)) made['color'] = BY_BLOCK_COLOR;
          const lineType = made['lineType'];
          const byLayer = lineType === undefined || (isObject(lineType) && typeof lineType['$h'] === 'string' && spec.byBlock.byLayerLineTypes?.has(lineType['$h']) === true);
          if (byLayer && spec.byBlock.lineType !== null) made['lineType'] = { $h: spec.byBlock.lineType };
          if (made['lineWeight'] === undefined || made['lineWeight'] === BY_LAYER_WEIGHT) made['lineWeight'] = BY_BLOCK_WEIGHT;
        }
      }
      operations.push({ op: 'put', handle: handles.get(old)!, record: made });
      removals.push({ op: 'remove', handle: handles.get(old)! });
    });
  });
  return { operations, removals: removals.reverse() };
}
