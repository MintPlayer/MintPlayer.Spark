import type { RecordObject, RecordValue } from './records';

// The shape clipboard's payload (docs/mercator_shortcuts_PRD.md §4.6, D29-D32), as plain data: what a copy takes from one
// drawing and a paste needs in another. Everything here is pure, over the record format of records.ts, so the worker, the
// page and the tests share it.
//
// - A shape is a group of records as `builder.entityRecords` returns them: the entity's own record first, then what
//   travels with it (extended data, extension dictionary, an insert's attributes).
// - A record refers to a head row (a layer, linetype, text style, dimension style, block) by handle, {"$h": handle}, and a
//   handle means nothing in another drawing. The payload therefore also holds those rows, and a paste maps each reference
//   BY NAME to the target's handle (`remapHeadReferences`), case-insensitively as `layerNameRefusal` compares.
// - "$k" (the entity's place in its block's list) and "$d" (its draw-order sorter, which names the source block's sort
//   table) are the source's own and stay in the records, as stored. A paste does not use them: `newEntitiesCommand`
//   encodes each pasted entity again at the place above everything (2^40 + its new handle), and the encoder writes a new
//   sorter when the block has a draw-order table. `withoutPlacement` removes them for a caller that wants records free of them.

/** The payload's format; a reader refuses another version. */
export const CLIPBOARD_VERSION = 1;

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
}

/** What a copy leaves on the clipboard. */
export interface ClipboardPayload {
  readonly version: typeof CLIPBOARD_VERSION;
  readonly id: string;
  readonly source: { readonly drawingKey: string; readonly crs: string };
  readonly count: number;
  readonly extents: ClipboardExtents | null;
  readonly shapes: readonly ClipboardShape[];
  readonly heads: ClipboardHeads;
}

/** The head kinds, as the keys of `ClipboardHeads`. */
export type HeadKind = keyof ClipboardHeads;

const KIND_OF_CLASS: Readonly<Record<string, HeadKind>> = {
  Layer: 'layers',
  LineType: 'lineTypes',
  TextStyle: 'textStyles',
  DimensionStyle: 'dimStyles',
  BlockRecord: 'blocks',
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
      const definition = definitionOf?.(handle);
      if (definition === undefined) return;
      definitions.set(handle, definition);
      for (const shape of definition.entities) for (const [, entity] of shape) pending.push(entity);
    }
  };
  for (const shape of shapes) for (const [, record] of shape) eachReference(record, visit);
  for (let i = 0; i < pending.length; i++) eachReference(pending[i], visit);

  const layers: ClipboardRow[] = [];
  const lineTypes: ClipboardRow[] = [];
  const textStyles: ClipboardRow[] = [];
  const dimStyles: ClipboardRow[] = [];
  const blocks: ClipboardBlock[] = [];
  for (const [handle, kind] of taken) {
    const record = heads.get(handle)!;
    const name = record['name'] as string;
    if (kind === 'blocks') {
      const definition = definitions.get(handle);
      blocks.push({ handle, name, base: definition?.base ?? [0, 0], entities: definition?.entities ?? null });
    }
    else ({ layers, lineTypes, textStyles, dimStyles }[kind] as ClipboardRow[]).push({ handle, name, record });
  }
  return {
    version: CLIPBOARD_VERSION,
    id,
    source: { drawingKey: source.drawingKey, crs: source.crs },
    count: shapes.length,
    extents,
    shapes,
    heads: { layers, lineTypes, textStyles, dimStyles, blocks },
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

/** A reference the target could not satisfy: its kind and the source's name for it. */
export interface UnmappedReference {
  readonly kind: HeadKind;
  readonly name: string;
}

/**
 * The value with every head reference rewritten to the target's handle for the same name (D31): a layer, linetype, text
 * style, dimension style or block the payload's `heads` hold. Its `$t` stays. A reference to anything else (an entity of the
 * payload, another handle) is left alone, as is every `owner` member. A reference whose name the target lacks cannot be
 * kept: the member is removed (it decodes to its default, null), or an array item becomes null, and the reference is
 * reported in `unmapped`. Create what `missingHeads` lists first and put it in `targets`.
 *
 * Apply it to the shapes' records and to a head row's record before it is added (a layer's linetype, a linetype segment's
 * text style). The input is not changed.
 */
export function remapHeadReferences<T extends RecordValue>(value: T, heads: ClipboardHeads, targets: HeadTargets): { value: T; unmapped: UnmappedReference[] } {
  const sources = new Map<string, { kind: HeadKind; name: string }>();
  for (const kind of ['layers', 'lineTypes', 'textStyles', 'dimStyles', 'blocks'] as const) {
    for (const row of heads[kind]) sources.set(row.handle, { kind, name: row.name });
  }
  const unmapped: UnmappedReference[] = [];
  const seen = new Set<string>();
  const NONE = Symbol('none');
  const walk = (node: RecordValue): RecordValue | typeof NONE => {
    if (Array.isArray(node)) return node.map((item) => {
      const mapped = walk(item);
      return mapped === NONE ? null : mapped;
    });
    if (!isObject(node)) return node;
    if (typeof node['$h'] === 'string') {
      const source = sources.get(node['$h']);
      if (source === undefined) return node;
      const handle = targets[source.kind].get(upper(source.name));
      if (handle === undefined) {
        if (!seen.has(`${source.kind}\0${upper(source.name)}`)) {
          seen.add(`${source.kind}\0${upper(source.name)}`);
          unmapped.push({ kind: source.kind, name: source.name });
        }
        return NONE;
      }
      return { ...node, $h: handle };
    }
    const copy: { [key: string]: RecordValue } = {};
    for (const [key, member] of Object.entries(node)) {
      if (key === 'owner') {
        copy[key] = member;
        continue;
      }
      const mapped = walk(member);
      if (mapped !== NONE) copy[key] = mapped;
    }
    return copy;
  };
  const result = walk(value);
  return { value: (result === NONE ? null : result) as T, unmapped };
}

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
 * and an insert whose block the payload does not name is skipped too). The shapes keep their order.
 */
export function skipUnsupported(payload: ClipboardPayload, blocks: Iterable<string>): { shapes: ClipboardShape[]; skipped: SkippedShapes[] } {
  const have = new Set([...blocks].map(upper));
  const names = new Map(payload.heads.blocks.map((block) => [block.handle, block.name]));
  const kept: ClipboardShape[] = [];
  const counts = new Map<string, number>();
  for (const shape of payload.shapes) {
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
    else kept.push(shape);
  }
  return { shapes: kept, skipped: [...counts].map(([typeName, n]) => ({ typeName, n })) };
}
