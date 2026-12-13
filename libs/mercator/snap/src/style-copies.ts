import { readKeyValues, STYLE_APP, transformDraft, translation, type BlockRecord, type CadDocument, type CadObject, type Draft, type Hatch, type LineType, type XDataValue } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { styleShapeOf } from './style-drawing-data';
import { familiesOfPlane, type DrawingPattern } from './style-patterns';
import { atOrigin, pictureOfItem, type StylePicture } from './style-picture';
import {
  copyNameOf,
  lineTypePlan,
  patternPlan,
  scaledFamilies,
  styleUnits,
  type PatternLineFamily,
  type StyleDisplay,
  type StyleDrawingData,
  type StyleItem,
  type StyleItemKind,
  type StyleShapeData,
  type StyleSize,
  type StyleSource,
  type TargetDefinition,
} from './styles-library';

// The symbols, line styles and patterns a drawing has of the user's libraries, and which of them look different there now
// (docs/mercator_library_update_PRD.md D2-D4, D16). A library changes with every save, and gets another id when it is deleted and
// uploaded again, so neither its version nor its id says whether a symbol changed. The shapes do: a copy is read back from its
// block or linetype as the item it was made from, and the two are compared. That works for a copy of any age (S7).

// ---- What an item looks like ----

/**
 * Everything a copy takes of its item, in a form two of them can be compared in: what is text, and the numbers in their order.
 * Where the item lies in its library is left out, and so is a shape's own linetype, which a block doesn't take along.
 */
export interface ItemLook {
  readonly form: string;
  readonly numbers: readonly number[];
}

/** A micrometre, or a millionth of a millimetre on paper: reading a file again, or moving an item, is no change. */
const TOLERANCE = 1e-6;

export const sameLook = (a: ItemLook, b: ItemLook): boolean =>
  a.form === b.form && a.numbers.length === b.numbers.length && a.numbers.every((value, i) => Math.abs(value - b.numbers[i]) <= TOLERANCE * Math.max(1, Math.abs(value)));

/** The angles of a draft: compared by their direction, since a full turn more is the same one. */
const ANGLES: ReadonlySet<string> = new Set(['start', 'end']);

/** A draft's numbers in the order of their members' names, which `form` gets with everything that is no number. */
function draftLook(draft: Draft, form: string[], numbers: number[]): void {
  const add = (name: string, value: unknown): void => {
    if (Array.isArray(value)) {
      form.push(`${name}[${value.length}]`);
      for (const each of value as unknown[]) add('', each);
    } else if (typeof value === 'number') {
      if (ANGLES.has(name)) numbers.push(Math.cos(value), Math.sin(value));
      else numbers.push(value);
    } else {
      form.push(`${name}=${String(value)}`);
    }
  };
  const own = draft as unknown as Readonly<Record<string, unknown>>;
  for (const name of Object.keys(own).sort()) add(name, own[name]);
}

function symbolLook(item: StyleItem): ItemLook {
  const [hx, hy] = item.hotspots[0];
  const move = translation(-hx, -hy);
  const form: string[] = ['symbol', item.size, item.display, String(item.rotatable), String(item.north), `snaps ${item.snapPoints.length}`];
  const numbers: number[] = item.snapPoints.flatMap(([x, y]) => [x - hx, y - hy]);
  for (const { draft, holes = [], text, color, index, weight, filled, byLayer } of item.shapes) {
    form.push('shape', JSON.stringify([text ?? null, byLayer.color ? null : [color ?? null, index ?? null], byLayer.lineWeight ? null : (weight ?? null), filled === true, holes.length]));
    for (const outline of [draft, ...holes]) draftLook(transformDraft(outline, move), form, numbers);
  }
  return { form: form.join(' '), numbers };
}

/** No drawing: a plan made only to look at its geometry. */
const NOWHERE: StyleDrawingData = { id: '', name: '', version: '', layers: [], shapes: [] };
/** The scale at which a plan is in the item's own units, print size or not. */
const OWN_UNITS = 1000;

function lineStyleLook(item: StyleItem): ItemLook {
  const plan = lineTypePlan(item, NOWHERE, OWN_UNITS);
  const form: string[] = ['lineStyle', item.size, item.display, `elements ${plan.elements.length}`];
  const numbers: number[] = [plan.length, ...plan.elements];
  for (const { draft } of plan.shape?.shapes ?? []) draftLook(draft, form, numbers);
  return { form: form.join(' '), numbers };
}

/**
 * A pattern's lines, from the first one's origin: moving a plane moves its pattern with it. How a pattern is shown on screen
 * (`display`) is left out, since a plane drawn before the drawing kept its patterns doesn't say it.
 */
function familiesLook(families: readonly PatternLineFamily[], size: StyleSize): ItemLook {
  const [x, y] = families[0]?.origin ?? [0, 0];
  return {
    form: `pattern ${size} ${families.map((family) => family.dashes.length).join(' ')}`,
    numbers: families.flatMap(({ angle, origin, offset, dashes }) => [Math.cos(angle), Math.sin(angle), origin[0] - x, origin[1] - y, ...offset, ...dashes]),
  };
}

const looks = new WeakMap<StyleItem, ItemLook>();

/** What a valid item looks like. */
export function lookOfItem(item: StyleItem): ItemLook {
  let look = looks.get(item);
  if (look === undefined) {
    look = item.kind === 'symbol' ? symbolLook(item) : item.kind === 'lineStyle' ? lineStyleLook(item) : familiesLook(patternPlan(item, OWN_UNITS).families, item.size);
    looks.set(item, look);
  }
  return look;
}

// ---- The pictures beside each other (D18) ----

/** One tile of a pattern by its lines: each line's first dash. Without the tile's size a line without dashes is drawn as long as the longest period. */
function familiesPicture(families: readonly PatternLineFamily[], tile: Vec2 | null): StylePicture {
  const longest = Math.max(0, ...families.map(({ offset, dashes }) => Math.max(Math.hypot(...offset), dashes.reduce((sum, dash) => sum + Math.abs(dash), 0))));
  const shapes = families.map(({ angle, origin, dashes }) => {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const across = tile === null ? longest : Math.min(Math.abs(cos) > 1e-9 ? tile[0] / Math.abs(cos) : Infinity, Math.abs(sin) > 1e-9 ? tile[1] / Math.abs(sin) : Infinity);
    const length = dashes[0] ?? across;
    const draft: Draft = { kind: 'line', from: [origin[0], origin[1]], to: [origin[0] + length * cos, origin[1] + length * sin] };
    return { draft, color: null, filled: false };
  });
  return { kind: 'pattern', shapes, points: tile === null ? [] : [[0, 0], tile] };
}

/** The picture of an item as the dialog puts it beside its copy's: both start at the insertion point. */
export function comparedPicture(item: StyleItem): StylePicture {
  if (item.kind !== 'pattern') return atOrigin(pictureOfItem(item));
  const { families, width, height } = patternPlan(item, OWN_UNITS);
  return familiesPicture(families, [width, height]);
}

// ---- The copies in a drawing ----

/** A copy as it is in the drawing: its size, what it looks like and its picture, in its item's own units. */
export interface ShownStyle {
  readonly size: StyleSize;
  readonly look: ItemLook;
  readonly picture: StylePicture;
}

/** A symbol, line style or pattern of a library in a drawing. */
export interface StyleCopy {
  /** Its name in the drawing. */
  readonly name: string;
  readonly kind: StyleItemKind;
  /** The item it was copied from; null for the pattern of planes drawn before the drawing kept its patterns. */
  readonly source: StyleSource | null;
  /** The group and the name of that item; null for a copy made before they were stored, which only has its own name. */
  readonly of: { readonly group: string; readonly item: string } | null;
  /** One, but for such a pattern: its planes don't say whether it is of world or of print size, so there is one for each. */
  readonly shown: readonly ShownStyle[];
}

const textOf = (value: XDataValue | undefined): string | null => (typeof value === 'string' ? value : null);

function sourceIn(values: ReadonlyMap<string, XDataValue>): StyleSource | null {
  const [source, layer, version] = [textOf(values.get('source')), textOf(values.get('layer')), textOf(values.get('version'))];
  return source === null || layer === null || version === null ? null : { source, layer, version };
}

function itemIn(values: ReadonlyMap<string, XDataValue>): StyleCopy['of'] {
  const [group, item] = [textOf(values.get('group')), textOf(values.get('item'))];
  return group === null || item === null ? null : { group, item };
}

const sizeIn = (values: ReadonlyMap<string, XDataValue>): StyleSize => (values.get('size') === 'print' ? 'print' : 'world');

function displayIn(values: ReadonlyMap<string, XDataValue>): StyleDisplay {
  const display = values.get('display');
  return display === 'fixed' || display === 'printedMin' ? display : 'printed';
}

const valuesOf = (object: CadObject): ReadonlyMap<string, XDataValue> => readKeyValues(object, STYLE_APP);

/** The block with what is off a line style's line carries the line style's data: it is no symbol, and no copy of its own (D2). */
const isShapeBlock = (values: ReadonlyMap<string, XDataValue>): boolean => values.get('kind') === 'lineStyle';

const shapesOf = (block: BlockRecord): StyleShapeData[] => block.entities.flatMap((entity) => styleShapeOf(entity) ?? []);

const itemOf = (kind: StyleItemKind, name: string, values: ReadonlyMap<string, XDataValue>, hotspots: readonly Vec2[], shapes: readonly StyleShapeData[]): StyleItem => ({
  key: name,
  group: '',
  name,
  layer: '',
  kind,
  size: sizeIn(values),
  display: displayIn(values),
  rotatable: values.get('rotatable') === true,
  north: values.get('north') === true,
  hotspots,
  snapPoints: shapes.flatMap(({ role, draft }): Vec2[] => (role === 'snap' && draft.kind === 'point' ? [[draft.at[0], draft.at[1]]] : [])),
  shapes: shapes.filter((shape) => shape.role === null),
  invalid: null,
});

const shownAs = (item: StyleItem): ShownStyle => ({ size: item.size, look: lookOfItem(item), picture: comparedPicture(item) });

/** A symbol's block as the item it was made from: the base point is its hotspot. */
function symbolOf(block: BlockRecord, values: ReadonlyMap<string, XDataValue>): StyleItem {
  const { x, y } = block.begin.basePoint;
  return itemOf('symbol', block.name, values, [[x, y]], shapesOf(block));
}

/**
 * A linetype as the item it was made from: one period along +X from the origin, its dashes as lines and its dots as points, and
 * the shapes of its block, all in the item's own units.
 */
function lineStyleOf(lineType: LineType, values: ReadonlyMap<string, XDataValue>, shape: BlockRecord | null): StyleItem {
  const printScale = values.get('printScale');
  const k = styleUnits(sizeIn(values), typeof printScale === 'number' ? printScale : OWN_UNITS);
  const byLayer = { color: true, lineType: true, lineWeight: true };
  const shapes: StyleShapeData[] = [];
  let cursor = 0;
  for (const { length } of lineType.segments) {
    const size = Math.abs(length) / k;
    if (length === 0) shapes.push({ handle: '', layer: '', draft: { kind: 'point', at: [cursor, 0] }, role: null, byLayer });
    if (length > 0) shapes.push({ handle: '', layer: '', draft: { kind: 'line', from: [cursor, 0], to: [cursor + size, 0] }, role: null, byLayer });
    cursor += size;
  }
  for (const off of shape === null ? [] : shapesOf(shape)) shapes.push({ ...off, draft: transformDraft(off.draft, [1 / k, 0, 0, 1 / k, 0, 0]) });
  return itemOf('lineStyle', lineType.name, values, [[0, 0], [cursor, 0]], shapes);
}

function copyOfPattern({ name, source, layer, version, group, item, size, families, width, height }: DrawingPattern): StyleCopy {
  return { name, kind: 'pattern', source: { source, layer, version }, of: { group, item }, shown: [{ size, look: familiesLook(families, size), picture: familiesPicture(families, [width, height]) }] };
}

/** The pattern of a plane drawn before the drawing kept its patterns: known by its name and its lines only (D19). */
export function copyOfPlane(hatch: Hatch): StyleCopy {
  const printScale = valuesOf(hatch).get('printScale');
  const families = familiesOfPlane(hatch);
  const shown = (['world', 'print'] as const).map((size): ShownStyle => {
    const own = scaledFamilies(families, 1 / styleUnits(size, typeof printScale === 'number' ? printScale : OWN_UNITS));
    return { size, look: familiesLook(own, size), picture: familiesPicture(own, null) };
  });
  return { name: hatch.pattern.name, kind: 'pattern', source: null, of: null, shown };
}

/** Everything in the drawing that was copied from a library, by the blocks and the linetypes it has and the patterns it keeps. */
export function styleCopies(document: CadDocument, patterns: readonly DrawingPattern[]): StyleCopy[] {
  const copies: StyleCopy[] = [];
  for (const block of document.blockRecords.entries()) {
    const values = valuesOf(block);
    const source = sourceIn(values);
    if (source !== null && !isShapeBlock(values)) copies.push({ name: block.name, kind: 'symbol', source, of: itemIn(values), shown: [shownAs(symbolOf(block, values))] });
  }
  for (const lineType of document.lineTypes.entries()) {
    const values = valuesOf(lineType);
    const source = sourceIn(values);
    if (source === null) continue;
    const shape = textOf(values.get('shape'));
    copies.push({ name: lineType.name, kind: 'lineStyle', source, of: itemIn(values), shown: [shownAs(lineStyleOf(lineType, values, shape === null ? null : document.blockRecords.get(shape)))] });
  }
  return [...copies, ...patterns.map(copyOfPattern)];
}

/** The names the drawing has for blocks, linetypes and patterns, and the copies among them: what copy on use goes by (`applyItems`). */
export function styleTargets(document: CadDocument, patterns: readonly DrawingPattern[]): TargetDefinition[] {
  const target = (kind: StyleItemKind, object: BlockRecord | LineType): TargetDefinition => {
    const values = valuesOf(object);
    const source = kind === 'symbol' && isShapeBlock(values) ? null : sourceIn(values);
    return { name: object.name, kind: source === null ? null : kind, source };
  };
  return [
    ...document.blockRecords.entries().map((block) => target('symbol', block)),
    ...document.lineTypes.entries().map((lineType) => target('lineStyle', lineType)),
    ...patterns.map(({ name, source, layer, version }): TargetDefinition => ({ name, kind: 'pattern', source: { source, layer, version } })),
  ];
}

// ---- Which item a copy belongs to (D3, D4) ----

/** A style drawing with its usable items. */
export interface LibraryItems {
  readonly data: Pick<StyleDrawingData, 'id' | 'name'>;
  readonly items: readonly StyleItem[];
  /** Mercator's own (styles PRD D46): looked in last. */
  readonly starter: boolean;
}

export interface StyleLibraryItems<D extends LibraryItems> {
  readonly drawings: readonly D[];
  /** Whether these are all there are: with one that couldn't be read, nothing is taken for gone (D4). */
  readonly complete: boolean;
}

export interface LibraryMatch<D extends LibraryItems> {
  readonly drawing: D;
  readonly item: StyleItem;
}

/**
 * Why a copy is listed:
 * - `newer`: its library is there, and the item looks different now;
 * - `found`: its library is gone, and another one has an item of its name;
 * - `none`: no library has it;
 * - `unknown`: its library isn't among those read, and not all could be.
 */
export type StyleUpdateReason = 'newer' | 'found' | 'none' | 'unknown';

/** A copy that looks different from its item, or has none. */
export interface StyleUpdate<D extends LibraryItems = LibraryItems> {
  readonly copy: StyleCopy;
  readonly reason: StyleUpdateReason;
  /** The items it can be updated to: one, or several the user chooses from. */
  readonly matches: readonly LibraryMatch<D>[];
}

const same = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

/** What a copy may be called in a library, the likeliest first: for an older one its own name, then that without its `_2`. */
function namesOf(copy: StyleCopy): { group: string; item: string }[] {
  if (copy.of !== null) return [copy.of];
  const at = copy.name.indexOf('$');
  if (at === -1) return [];
  const [group, item] = [copy.name.slice(0, at), copy.name.slice(at + 1)];
  const bare = item.replace(/_\d+$/, '');
  return bare === item || bare === '' ? [{ group, item }] : [{ group, item }, { group, item: bare }];
}

/** The items of any library a copy of a gone one can stand for (D3): the library of the same name first, then any with the item's name. */
function matchesOf<D extends LibraryItems>(copy: StyleCopy, drawings: readonly D[]): LibraryMatch<D>[] {
  const names = namesOf(copy);
  const tests = [
    ...names.map((name) => (item: StyleItem) => same(item.name, name.item) && (same(item.group, name.group) || same(copyNameOf(item), `${name.group}$${item.name}`))),
    ...names.map((name) => (item: StyleItem) => same(item.name, name.item)),
  ];
  for (const some of [drawings.filter((drawing) => !drawing.starter), drawings.filter((drawing) => drawing.starter)]) {
    for (const test of tests) {
      const found = some.flatMap((drawing) => drawing.items.filter((item) => item.kind === copy.kind && test(item)).map((item) => ({ drawing, item })));
      if (found.length > 0) return found;
    }
  }
  return [];
}

/** The item of the copy's own library it belongs to: by name, and by its layer when it was renamed there. Handles alone can shift (F2). */
function ownItem(copy: StyleCopy, layer: string, items: readonly StyleItem[]): StyleItem | undefined {
  const own = items.filter((item) => item.kind === copy.kind);
  for (const name of namesOf(copy)) {
    const found = own.find((item) => same(item.name, name.item));
    if (found !== undefined) return found;
  }
  return own.find((item) => item.layer === layer);
}

/** The copy's picture and look in an item's size. */
export const shownFor = (copy: StyleCopy, item: StyleItem | null): ShownStyle => copy.shown.find(({ size }) => size === item?.size) ?? copy.shown[0];

const isCurrent = (copy: StyleCopy, item: StyleItem): boolean => copy.shown.some(({ look }) => sameLook(look, lookOfItem(item)));

/**
 * Whether the drawing has this item already, so that a list need not offer it a second time (D10): a copy that looks the same, or
 * an older one of this very item, which "Update from library" renews.
 */
export const hasCopyOf = (copies: readonly StyleCopy[], { data, items }: LibraryItems, item: StyleItem): boolean =>
  copies.some((copy) => copy.kind === item.kind && (isCurrent(copy, item) || (copy.source?.source === data.id && ownItem(copy, copy.source.layer, items) === item)));

/**
 * The copies that look different from the item they belong to, and those that have none. A copy that looks the same is left out,
 * whatever its library's id or version.
 */
export function styleUpdates<D extends LibraryItems>(copies: readonly StyleCopy[], { drawings, complete }: StyleLibraryItems<D>): StyleUpdate<D>[] {
  return copies.flatMap((copy): StyleUpdate<D>[] => {
    const { source } = copy;
    const drawing = source === null ? undefined : drawings.find(({ data }) => data.id === source.source);
    if (source !== null && drawing !== undefined) {
      const item = ownItem(copy, source.layer, drawing.items);
      if (item === undefined) return [{ copy, reason: 'none', matches: [] }];
      return isCurrent(copy, item) ? [] : [{ copy, reason: 'newer', matches: [{ drawing, item }] }];
    }
    const matches = matchesOf(copy, drawings);
    if (matches.some(({ item }) => isCurrent(copy, item))) return [];
    // A plane with a pattern of its own says nothing of a library: it is listed only when one has its name.
    if (source === null) return matches.length === 0 ? [] : [{ copy, reason: 'found', matches }];
    if (!complete) return [{ copy, reason: 'unknown', matches: [] }];
    return [{ copy, reason: matches.length === 0 ? 'none' : 'found', matches }];
  });
}
