import type { RecordObject, RecordValue } from './records';

// The shape clipboard's payload (docs/mercator_shortcuts_PRD.md §4.6, D29-D32), as plain data: what a copy takes from one
// drawing and a paste needs in another. Everything here is pure, over the record format of records.ts, so the worker, the
// page and the tests share it.
//
// - A shape is a group of records as `builder.entityRecords` returns them: the entity's own record first, then what
//   travels with it (extended data, extension dictionary, an insert's attributes).
// - A record refers to a head row (a layer, linetype, text style, dimension style, block, and the application id an extended
//   data group names) by handle, {"$h": handle}, and a
//   handle means nothing in another drawing. The payload therefore also holds those rows, and a paste maps each reference
//   BY NAME to the target's handle (`shapeRemapper`), case-insensitively as `layerNameRefusal` compares.
// - "$k" (the entity's place in its block's list) and "$d" (its draw-order sorter, which names the source block's sort
//   table) are the source's own and stay in the records, as stored. A paste does not use them: `newEntitiesCommand`
//   encodes each pasted entity again at the place above everything (2^40 + its new handle), and the encoder writes a new
//   sorter when the block has a draw-order table. `withoutPlacement` removes them for a caller that wants records free of them.

/** The payload's format; a reader refuses another version. 2: the heads carry the application ids (styles PRD S7). */
export const CLIPBOARD_VERSION = 2;

/** One shape: the entity's record first, then what travels with it. */
export type ClipboardShape = readonly (readonly [string, RecordObject])[];

/** The selection's extents in drawing units, or null when it has none. */
export interface ClipboardExtents {
  readonly min: readonly [number, number];
  readonly max: readonly [number, number];
}

/** A head row in the source drawing: its handle there, its name, and its full record (for creating it in the target). */
export interface ClipboardRow {
  readonly handle: string;
  readonly name: string;
  readonly record: RecordObject;
}

/**
 * A block the shapes refer to. Its name always travels; since D45 (docs/mercator_styles_symbols_PRD.md) its definition does
 * too: `entities` are the records of the shapes in the block, as `builder.entityRecords` returns them (null when the copy
 * had no way to read the definition), and `base` its base point, so a paste into a drawing without the block can create it.
 * A block the definition's entities insert is in the payload's list as well (nested definitions).
 */
export interface ClipboardBlock {
  readonly handle: string;
  readonly name: string;
  readonly base: readonly [number, number];
  readonly entities: readonly ClipboardShape[] | null;
}

/** What a copy can tell about a block: its base point and its entities' shapes. */
export interface BlockDefinition {
  readonly base: readonly [number, number];
  readonly entities: readonly ClipboardShape[];
}

/** The head rows the shapes refer to, by name. */
export interface ClipboardHeads {
  readonly layers: readonly ClipboardRow[];
  readonly lineTypes: readonly ClipboardRow[];
  readonly textStyles: readonly ClipboardRow[];
  readonly dimStyles: readonly ClipboardRow[];
  readonly blocks: readonly ClipboardBlock[];
  /** The application ids the shapes' extended data names: a file's xdata refers to its APPID table's record by handle. */
  readonly appIds: readonly ClipboardRow[];
}

/** What a copy leaves on the clipboard. */
/**
 * A picture or a PDF page that travels with a copy. Their definitions live outside the records (D32), so a picture is carried as what it
 * shows (the file, by the id it has in the source drawing) and where it lies: the paste copies the file and places it anew, in the
 * same undo step as the shapes.
 */
export interface ClipboardPicture {
  readonly kind: 'image' | 'underlay';
  readonly file: { readonly id: string; readonly name: string; readonly pixelsWide: number; readonly pixelsHigh: number };
  /** The place: an image's unit square, or a page's scale, turn and insertion, as [a, b, c, d, e, f]. */
  readonly matrix: readonly [number, number, number, number, number, number];
  /** How it looks, as the drawing has it: what a paste gives the new picture back (brightness, contrast, fade, display flags, clip, layer). */
  readonly look?: {
    readonly brightness?: number;
    readonly contrast: number;
    readonly fade: number;
    readonly flags: number;
    /** The clip boundary in the picture's own units (pixels, or page units), and whether it is on. */
    readonly clip: readonly (readonly [number, number])[];
    readonly clipping?: boolean;
    readonly clipMode?: number;
    /** The name of its layer; null for the default one. */
    readonly layer: string | null;
  };
  /** A page: its 1-based number, size and the layers off. */
  readonly page?: { readonly number: number; readonly width: number; readonly height: number; readonly layersOff: readonly string[] };
}

export interface ClipboardPayload {
  readonly version: typeof CLIPBOARD_VERSION;
  readonly id: string;
  /** The print scale of the space the shapes were copied from (print spaces round): a print-size shape takes the one of the space it is pasted into. Absent: they are placed as they are. */
  readonly printScale?: number;
  readonly source: { readonly drawingKey: string; readonly crs: string };
  readonly count: number;
  readonly extents: ClipboardExtents | null;
  readonly shapes: readonly ClipboardShape[];
  readonly heads: ClipboardHeads;
  /** The pictures and pages copied with the shapes; absent in a payload of an older copy. */
  readonly pictures?: readonly ClipboardPicture[];
}

/** The head kinds, as the keys of `ClipboardHeads`. */
export type HeadKind = keyof ClipboardHeads;

const KIND_OF_CLASS: Readonly<Record<string, HeadKind>> = {
  Layer: 'layers',
  LineType: 'lineTypes',
  TextStyle: 'textStyles',
  DimensionStyle: 'dimStyles',
  BlockRecord: 'blocks',
  AppId: 'appIds',
};

const upper = (name: string): string => name.toUpperCase();

const isObject = (value: RecordValue | undefined): value is { [key: string]: RecordValue } => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Calls `visit` for every {"$h"} reference in the value, in place. The `owner` member is skipped: it names the container
 * (the block record, the table), which the paste sets itself.
 */
function eachReference(value: RecordValue | undefined, visit: (handle: string) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) eachReference(item, visit);
  } else if (isObject(value)) {
    if (typeof value['$h'] === 'string') visit(value['$h']);
    for (const [key, member] of Object.entries(value)) if (key !== 'owner' && key !== '$h') eachReference(member, visit);
  }
}

/**
 * The shape without the reactors that point outside it (S7). A reactor is a back-pointer from an object that watches the
 * entity (an associative network, a proxy application's object); the copy has no such watcher, as AutoCAD's COPY drops
 * persistent reactors, and in another drawing the handle means nothing: its decoding failed the import of a survey DWG
 * ("Record D5141558 is referred to, but missing"). A reactor inside the shape (its extension dictionary's, back to the
 * entity) stays. A record without a change is the same object.
 */
export function withoutOutsideReactors(shape: ClipboardShape): ClipboardShape {
  const keys = new Set(shape.map(([key]) => key));
  const inside = (item: RecordValue): boolean => isObject(item) && typeof item['$h'] === 'string' && keys.has(item['$h']);
  return shape.map(([key, record]): readonly [string, RecordObject] => {
    const reactors = record['reactors'];
    if (!Array.isArray(reactors) || reactors.every(inside)) return [key, record];
    return [key, { ...record, reactors: reactors.filter(inside) }];
  });
}

/**
 * The payload of a copy. `heads` are the drawing's head records by handle (at least the layers, linetypes, styles and
 * block records the shapes can name); the rows the shapes refer to, and the rows those refer to (a layer's linetype, a
 * linetype's text style), are taken into the payload. A reference to a handle `heads` lacks is not a head row and stays as
 * it is.
 */
export function buildClipboardPayload(
  id: string,
  source: { drawingKey: string; crs: string },
  extents: ClipboardExtents | null,
  shapes: readonly ClipboardShape[],
  heads: ReadonlyMap<string, RecordObject>,
  definitionOf?: (blockHandle: string) => BlockDefinition | undefined,
): ClipboardPayload {
  const taken = new Map<string, HeadKind>();
  const pending: RecordValue[] = [];
  const definitions = new Map<string, BlockDefinition>();
  const visit = (handle: string): void => {
    if (taken.has(handle)) return;
    const record = heads.get(handle);
    const kind = record === undefined ? undefined : KIND_OF_CLASS[record.$t];
    if (record === undefined || kind === undefined || typeof record['name'] !== 'string') return;
    taken.set(handle, kind);
    if (kind !== 'blocks') pending.push(record);
    else {
      // The definition's entities refer to layers, linetypes and nested blocks, which travel too.
      const definition = definitionWithin?.(handle);
      if (definition === undefined) return;
      definitions.set(handle, definition);
      for (const shape of definition.entities) for (const [, entity] of shape) pending.push(entity);
    }
  };
  const copied = shapes.map(withoutOutsideReactors);
  const definitionWithin = definitionOf === undefined ? undefined : (handle: string): BlockDefinition | undefined => {
    const definition = definitionOf(handle);
    return definition === undefined ? undefined : { base: definition.base, entities: definition.entities.map(withoutOutsideReactors) };
  };
  for (const shape of copied) for (const [, record] of shape) eachReference(record, visit);
  for (let i = 0; i < pending.length; i++) eachReference(pending[i], visit);

  const layers: ClipboardRow[] = [];
  const lineTypes: ClipboardRow[] = [];
  const textStyles: ClipboardRow[] = [];
  const dimStyles: ClipboardRow[] = [];
  const blocks: ClipboardBlock[] = [];
  const appIds: ClipboardRow[] = [];
  for (const [handle, kind] of taken) {
    const record = heads.get(handle)!;
    const name = record['name'] as string;
    if (kind === 'blocks') {
      const definition = definitions.get(handle);
      blocks.push({ handle, name, base: definition?.base ?? [0, 0], entities: definition?.entities ?? null });
    }
    else ({ layers, lineTypes, textStyles, dimStyles, appIds }[kind] as ClipboardRow[]).push({ handle, name, record });
  }
  return {
    version: CLIPBOARD_VERSION,
    id,
    source: { drawingKey: source.drawingKey, crs: source.crs },
    count: copied.length,
    extents,
    shapes: copied,
    heads: { layers, lineTypes, textStyles, dimStyles, blocks, appIds },
  };
}

/** The names a drawing has, by kind (the keys are upper-cased on lookup, so any case goes in). */
export type HeadNames = { readonly [kind in HeadKind]: Iterable<string> };

/** What the target lacks of what the shapes name, in the order to create it: linetypes and text styles before the layers that use them. */
export interface MissingHeads {
  readonly lineTypes: readonly ClipboardRow[];
  readonly textStyles: readonly ClipboardRow[];
  readonly layers: readonly ClipboardRow[];
  /** The dimension styles that cannot be created here: the shapes using them lose the reference. */
  readonly dimStyles: readonly ClipboardRow[];
  /** The blocks that cannot be created here: an insert of one is skipped (D32). */
  readonly blocks: readonly ClipboardBlock[];
  /** The application ids to register in the target's APPID table, so the extended data keeps its group. */
  readonly appIds: readonly ClipboardRow[];
}

/** The head rows of the payload that the target lacks, compared by name, case-insensitively. */
export function missingHeads(heads: ClipboardHeads, target: HeadNames): MissingHeads {
  const lacking = <T extends { name: string }>(rows: readonly T[], names: Iterable<string>): T[] => {
    const have = new Set([...names].map(upper));
    return rows.filter((row) => !have.has(upper(row.name)));
  };
  return {
    lineTypes: lacking(heads.lineTypes, target.lineTypes),
    textStyles: lacking(heads.textStyles, target.textStyles),
    layers: lacking(heads.layers, target.layers),
    dimStyles: lacking(heads.dimStyles, target.dimStyles),
    blocks: lacking(heads.blocks, target.blocks),
    appIds: lacking(heads.appIds, target.appIds),
  };
}

/** The target's handle for each name, by kind; the names are upper-cased on lookup. */
export type HeadTargets = { readonly [kind in HeadKind]: ReadonlyMap<string, string> };

/** The handles of a table's entries by upper-cased name, from (name, handle) pairs. */
export function headTargetsOf(pairs: Iterable<readonly [string, string]>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [name, handle] of pairs) map.set(upper(name), handle);
  return map;
}

/**
 * Takes the shapes of another drawing to the target (D31, S7): a shape's records under the keys `keyOf` gives their handles,
 * with the references among them following, and every reference to a head row of `heads` led to the target's row of the same
 * name, all in one pass. The input is not changed, and a reference's `$t` stays.
 *
 * Both drawings number their records from the same small numbers, so a shape that kept its own handles next to head
 * references already led to the target would mix the two: a block reference led to the target's block 34 found the shape's own
 * record 34, an insert's SEQEND, and the import of 5,000 numbered points into a new drawing failed on it (surveying PRD S2).
 * So `keyOf` gives a handle from the target's seed, or a key that is no handle at all.
 *
 * A reference whose name the target lacks cannot be kept: the member is removed (it decodes to its default, null), or an
 * array item becomes null. Create what `missingHeads` lists first and put it in `targets`, which is read at each reference.
 *
 * A reference to anything else is dropped, an array item left out: in the target it names nothing (a survey DWG's import
 * failed on a proxy object an insert's reactor named, then on others), or worse, another record that happens to have the same
 * handle. A record of another pasted shape counts as such too: each shape is decoded on its own. The entity's `owner`, the
 * source's block, goes the same way; the paste gives it its new one.
 */
export function shapeRemapper(heads: ClipboardHeads, targets: HeadTargets, keyOf: (handle: string) => string): (shape: ClipboardShape) => [string, RecordObject][] {
  const sources = new Map<string, { kind: HeadKind; name: string }>();
  for (const kind of ['layers', 'lineTypes', 'textStyles', 'dimStyles', 'blocks', 'appIds'] as const) {
    for (const row of heads[kind]) sources.set(row.handle, { kind, name: upper(row.name) });
  }
  return (shape) => {
    const own = new Map(shape.map(([handle]) => [handle, keyOf(handle)]));
    const walk = (node: RecordValue): RecordValue | typeof NONE | typeof FOREIGN => {
      if (Array.isArray(node)) {
        const items: RecordValue[] = [];
        for (const item of node) {
          const mapped = walk(item);
          if (mapped !== FOREIGN) items.push(mapped === NONE ? null : mapped);
        }
        return items;
      }
      if (!isObject(node)) return node;
      if (typeof node['$h'] === 'string') {
        const source = sources.get(node['$h']);
        const handle = source === undefined ? own.get(node['$h']) : targets[source.kind].get(source.name);
        if (handle === undefined) return source === undefined ? FOREIGN : NONE;
        return { ...node, $h: handle };
      }
      const copy: { [key: string]: RecordValue } = {};
      for (const [key, member] of Object.entries(node)) {
        const mapped = walk(member);
        if (mapped !== NONE && mapped !== FOREIGN) copy[key] = mapped;
      }
      return copy;
    };
    return shape.map(([handle, record]): [string, RecordObject] => [own.get(handle)!, walk(record) as RecordObject]);
  };
}

/** A reference to a head row the target lacks, and one that names nothing in the target. */
const NONE = Symbol('none');
const FOREIGN = Symbol('foreign');

/** The shape's records without the source's place ("$k") and draw-order sorter ("$d"); see the header for why a paste does not need them. */
export function withoutPlacement(shape: ClipboardShape): ClipboardShape {
  return shape.map(([handle, record]) => {
    const copy: RecordObject = { ...record };
    delete copy['$k'];
    delete copy['$d'];
    return [handle, copy] as const;
  });
}

/**
 * The blocks to create in the target, in the order to create them (D45): of the `missing` blocks, those with a definition,
 * a nested block before the block that inserts it (a cycle cannot occur in a drawing; one met anyway is broken at the second
 * visit). Blocks without a definition are left out: they stay what `missingHeads` says, unusable.
 */
export function blocksInCreationOrder(missing: readonly ClipboardBlock[]): ClipboardBlock[] {
  const byHandle = new Map(missing.filter((block) => block.entities !== null).map((block) => [block.handle, block]));
  const ordered: ClipboardBlock[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (block: ClipboardBlock): void => {
    if (state.has(block.handle)) return;
    state.set(block.handle, 'visiting');
    for (const shape of block.entities ?? []) {
      const record = shape[0]?.[1];
      const reference = record?.$t === 'Insert' ? record['block'] : undefined;
      const nested = isObject(reference) && typeof reference['$h'] === 'string' ? byHandle.get(reference['$h']) : undefined;
      if (nested !== undefined) visit(nested);
    }
    state.set(block.handle, 'done');
    ordered.push(block);
  };
  for (const block of byHandle.values()) visit(block);
  return ordered;
}

/** How many shapes of one type a paste leaves out. */
export interface SkippedShapes {
  readonly typeName: string;
  readonly n: number;
}

/** Whether the type is an image or an underlay, whose definitions live outside the records (D32). */
const isUnsupportedType = (typeName: string): boolean => typeName === 'RasterImage' || typeName.endsWith('Underlay');

/**
 * The shapes a paste can write, and what it leaves out (D32), counted by type name in the order first met: images and
 * underlays, and an insert whose block the target lacks by name (case-insensitively; `blocks` are the target's block names,
 * and an insert whose block the payload does not name is skipped too). The shapes keep their order, and `places` says
 * where each was in the payload's: the payload's records are copies, so a cut finds the shapes it erases by their place.
 */
export function skipUnsupported(
  payload: ClipboardPayload,
  blocks: Iterable<string>,
): { shapes: ClipboardShape[]; places: number[]; skipped: SkippedShapes[] } {
  const have = new Set([...blocks].map(upper));
  const names = new Map(payload.heads.blocks.map((block) => [block.handle, block.name]));
  const kept: ClipboardShape[] = [];
  const places: number[] = [];
  const counts = new Map<string, number>();
  for (const [place, shape] of payload.shapes.entries()) {
    const record = shape[0]?.[1];
    if (record === undefined) continue;
    let skip = isUnsupportedType(record.$t);
    if (!skip && record.$t === 'Insert') {
      const reference = record['block'];
      const name = isObject(reference) && typeof reference['$h'] === 'string' ? names.get(reference['$h']) : undefined;
      const block = payload.heads.blocks.find((candidate) => candidate.handle === (isObject(reference) ? reference['$h'] : undefined));
      // D45: a block the target lacks is created from the payload's definition, so only a name-only block is a loss.
      skip = name === undefined || (!have.has(upper(name)) && block?.entities == null);
    }
    if (skip) counts.set(record.$t, (counts.get(record.$t) ?? 0) + 1);
    else {
      kept.push(shape);
      places.push(place);
    }
  }
  return { shapes: kept, places, skipped: [...counts].map(([typeName, n]) => ({ typeName, n })) };
}
