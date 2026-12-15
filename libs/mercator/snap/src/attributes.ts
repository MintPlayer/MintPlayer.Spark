import {
  AttributeDefinition,
  AttributeEntity,
  AttributeFlags,
  AttributeType,
  MText,
  Seqend,
  TextHorizontalAlignment,
  TextVerticalAlignmentType,
  XYZ,
  type BlockRecord,
  type Insert,
  type TextStyle,
} from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { fieldOf, setField, type AttributeField } from './attribute-fields';

// Attributes (annotation PRD F1, D11): defining one (ATTDEF), changing it, putting a block's definitions through to its inserts
// (ATTSYNC), filling an insert's values in, and reading the values of all the inserts of a block as rows. Every function here
// is pure over the library's own classes: the worker gives it detached copies of the entities and takes the changed ones back.

/** What an attribute definition holds, as plain data (the dialog's form, the command's answers). Angles are radians. */
export interface AttributeSpec {
  /** The name the values are filled in by; no spaces, unique in its block without regard to case. */
  readonly tag: string;
  readonly prompt: string;
  /** The definition's default; an insert's value. */
  readonly value: string;
  /** A text style's name; null for the drawing's current one. */
  readonly style: string | null;
  readonly height: number;
  readonly rotation: number;
  readonly widthFactor: number;
  readonly oblique: number;
  /** Where the text starts (or hangs, for another alignment than left on the baseline), in its block's coordinates. */
  readonly at: Vec2;
  /** The alignment point; used by every alignment but left on the baseline. */
  readonly alignAt: Vec2 | null;
  readonly horizontal: number;
  readonly vertical: number;
  readonly invisible: boolean;
  /** The value is fixed in the block: its inserts have no attribute of it. */
  readonly constant: boolean;
  readonly verify: boolean;
  /** Takes the default without asking, when inserted. */
  readonly preset: boolean;
  /** DXF 280 of R2007: the attribute cannot be moved inside its insert. */
  readonly lockPosition: boolean;
  readonly multiline: boolean;
  /** Fills itself in (D11). */
  readonly field: AttributeField | null;
}

/** An attribute definition with the properties of AutoCAD's own defaults. */
export function attributeSpec(over: Partial<AttributeSpec> = {}): AttributeSpec {
  return {
    tag: '',
    prompt: '',
    value: '',
    style: null,
    height: 1,
    rotation: 0,
    widthFactor: 1,
    oblique: 0,
    at: [0, 0],
    alignAt: null,
    horizontal: TextHorizontalAlignment.Left,
    vertical: TextVerticalAlignmentType.Baseline,
    invisible: false,
    constant: false,
    verify: false,
    preset: false,
    lockPosition: false,
    multiline: false,
    field: null,
    ...over,
  };
}

/** Why a tag is refused: AutoCAD takes no space in it, and no two tags of a block are the same. */
export type TagRefusal = 'empty' | 'space' | 'duplicate';

/** The refusal a tag earns among the tags its block already has (the one being changed is not among them), or null. */
export function attributeTagRefusal(tag: string, existing: Iterable<string>): TagRefusal | null {
  if (tag.length === 0) return 'empty';
  if (/\s/.test(tag)) return 'space';
  const upper = tag.toUpperCase();
  for (const known of existing) if (known.toUpperCase() === upper) return 'duplicate';
  return null;
}

/** Resolves a text style by name; null when the drawing has none of that name. */
export type StyleLookup = (name: string) => TextStyle | null;

type AttributeBase = AttributeDefinition | AttributeEntity;

const isAligned = (horizontal: number, vertical: number): boolean => horizontal !== TextHorizontalAlignment.Left || vertical !== TextVerticalAlignmentType.Baseline;

const flag = (flags: number, bit: number): boolean => (flags & bit) !== 0;

/** The spec of a definition or of an insert's attribute. */
export function attributeSpecOf(attribute: AttributeBase): AttributeSpec {
  const aligned = isAligned(attribute.horizontalAlignment, attribute.verticalAlignment);
  return attributeSpec({
    tag: attribute.tagName,
    prompt: attribute instanceof AttributeDefinition ? attribute.prompt : '',
    value: attribute.value,
    style: attribute.style?.name ?? null,
    height: attribute.height,
    rotation: attribute.rotation,
    widthFactor: attribute.widthFactor,
    oblique: attribute.obliqueAngle,
    at: [attribute.insertPoint.x, attribute.insertPoint.y],
    alignAt: aligned ? [attribute.alignmentPoint.x, attribute.alignmentPoint.y] : null,
    horizontal: attribute.horizontalAlignment,
    vertical: attribute.verticalAlignment,
    invisible: flag(attribute.flags, AttributeFlags.Hidden),
    constant: flag(attribute.flags, AttributeFlags.Constant),
    verify: flag(attribute.flags, AttributeFlags.Verify),
    preset: flag(attribute.flags, AttributeFlags.Preset),
    lockPosition: attribute.isLocked,
    multiline: attribute.attributeType !== AttributeType.SingleLine,
    field: attribute instanceof AttributeDefinition ? fieldOf(attribute) : null,
  });
}

/** Writes a spec into a definition or an attribute, in place. The field is a definition's: an attribute takes none. */
export function writeAttribute(target: AttributeBase, spec: AttributeSpec, styles: StyleLookup): void {
  target.tagName = spec.tag;
  if (target instanceof AttributeDefinition) target.prompt = spec.prompt;
  target.value = spec.value;
  target.style = spec.style === null ? target.style : styles(spec.style) ?? target.style;
  target.height = spec.height;
  target.rotation = spec.rotation;
  target.widthFactor = spec.widthFactor;
  target.obliqueAngle = spec.oblique;
  target.insertPoint = new XYZ(spec.at[0], spec.at[1], target.insertPoint.z);
  target.horizontalAlignment = spec.horizontal;
  target.verticalAlignment = spec.vertical;
  target.alignmentPoint = spec.alignAt === null ? new XYZ(0, 0, 0) : new XYZ(spec.alignAt[0], spec.alignAt[1], 0);
  let flags = 0;
  if (spec.invisible) flags |= AttributeFlags.Hidden;
  if (spec.constant) flags |= AttributeFlags.Constant;
  if (spec.verify) flags |= AttributeFlags.Verify;
  if (spec.preset) flags |= AttributeFlags.Preset;
  target.flags = flags;
  target.isLocked = spec.lockPosition;
  if (spec.multiline) {
    target.attributeType = spec.constant ? AttributeType.ConstantMultiLine : AttributeType.MultiLine;
    const text = target.mText ?? new MText();
    text.value = spec.value;
    text.height = spec.height;
    text.insertPoint = new XYZ(spec.at[0], spec.at[1], 0);
    text.style = target.style;
    target.mText = text;
  } else {
    target.attributeType = AttributeType.SingleLine;
    target.mText = null;
  }
  if (target instanceof AttributeDefinition) setField(target, spec.field);
}

/** A new attribute definition (ATTDEF), without handle, owner or layer. */
export function defineAttribute(spec: AttributeSpec, styles: StyleLookup): AttributeDefinition {
  const definition = new AttributeDefinition();
  writeAttribute(definition, spec, styles);
  return definition;
}

/**
 * Changes a definition in place. A new tag the block already has (`taken`, the other definitions' tags) is refused, and so is a
 * tag with a space; every other change is made. Returns the keys it did not apply.
 */
export function changeAttributeDefinition(definition: AttributeDefinition, changes: Partial<AttributeSpec>, styles: StyleLookup, taken: Iterable<string> = []): string[] {
  const refused: string[] = [];
  const now = attributeSpecOf(definition);
  const next: Record<string, unknown> = { ...now };
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    if (key === 'tag') {
      const refusal = attributeTagRefusal(String(value), taken);
      if (refusal !== null) {
        refused.push(key);
        continue;
      }
    }
    if (key === 'height' && !(typeof value === 'number' && value > 0)) {
      refused.push(key);
      continue;
    }
    if (key === 'style' && typeof value === 'string' && styles(value) === null) {
      refused.push(key);
      continue;
    }
    next[key] = value;
  }
  writeAttribute(definition, next as unknown as AttributeSpec, styles);
  return refused;
}

/** The attribute definitions of a block, in the order of its entities. */
export const attributeDefinitionsOf = (block: BlockRecord): AttributeDefinition[] => block.entities.filter((entity): entity is AttributeDefinition => entity instanceof AttributeDefinition);

/** Where an insert puts its block: its point, the block's base point, its turn and its scales. */
export interface Placement {
  readonly at: Vec2;
  readonly base: Vec2;
  readonly rotation: number;
  readonly scale: readonly [number, number];
}

/** The placement of an insert of a block. */
export const placementOf = (insert: Insert): Placement => ({
  at: [insert.insertPoint.x, insert.insertPoint.y],
  base: insert.block === null ? [0, 0] : [insert.block.blockEntity.basePoint.x, insert.block.blockEntity.basePoint.y],
  rotation: insert.rotation,
  scale: [insert.xScale, insert.yScale],
});

/** A point of the block's own coordinates, where the insert puts it in the drawing. */
export function toWorld(p: Vec2, placement: Placement): Vec2 {
  const dx = (p[0] - placement.base[0]) * placement.scale[0];
  const dy = (p[1] - placement.base[1]) * placement.scale[1];
  const c = Math.cos(placement.rotation);
  const s = Math.sin(placement.rotation);
  return [placement.at[0] + dx * c - dy * s, placement.at[1] + dx * s + dy * c];
}

/** A point of the drawing, as the block's own coordinates for an insert at this placement. */
export function toBlock(p: Vec2, placement: Placement): Vec2 {
  const c = Math.cos(placement.rotation);
  const s = Math.sin(placement.rotation);
  const dx = p[0] - placement.at[0];
  const dy = p[1] - placement.at[1];
  return [placement.base[0] + (dx * c + dy * s) / placement.scale[0], placement.base[1] + (-dx * s + dy * c) / placement.scale[1]];
}

/** A definition's spec as the insert at this placement shows it: its place, turn and size in the drawing. */
export function specAt(spec: AttributeSpec, placement: Placement): AttributeSpec {
  const [sx, sy] = placement.scale;
  return {
    ...spec,
    at: toWorld(spec.at, placement),
    alignAt: spec.alignAt === null ? null : toWorld(spec.alignAt, placement),
    rotation: spec.rotation + placement.rotation,
    height: spec.height * Math.abs(sy),
    widthFactor: spec.widthFactor * Math.abs(sx / sy),
  };
}

/** What an attribute copies from its definition besides the spec: the layer and the look. */
function looksLike(attribute: AttributeEntity, definition: AttributeDefinition): void {
  attribute.layer = definition.layer;
  attribute.color = definition.color;
  attribute.lineType = definition.lineType;
  attribute.lineWeight = definition.lineWeight;
  attribute.isInvisible = definition.isInvisible;
  attribute.normal = definition.normal;
}

/** The attribute an insert holds for a definition, with `value` (the definition's default when none is given). */
export function attributeFor(definition: AttributeDefinition, placement: Placement, styles: StyleLookup, value?: string): AttributeEntity {
  const attribute = new AttributeEntity();
  const spec = specAt(attributeSpecOf(definition), placement);
  writeAttribute(attribute, { ...spec, value: value ?? spec.value, field: null }, styles);
  attribute.style = definition.style;
  looksLike(attribute, definition);
  return attribute;
}

const sameTag = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

/** The definitions an insert has an attribute for: the block's, but the constant ones (their value is in the block). */
export const variableDefinitions = (block: BlockRecord): AttributeDefinition[] => attributeDefinitionsOf(block).filter((definition) => !flag(definition.flags, AttributeFlags.Constant));

/** A SEQEND closes an insert's attributes (D9 of the main PRD); one that has attributes and no SEQEND gets it. */
function closed(insert: Insert): void {
  if (insert.attributes.length > 0 && insert.seqend === null) insert.seqend = new Seqend();
  if (insert.attributes.length === 0) insert.seqend = null;
}

/**
 * Gives an insert the attributes of its block, in the order of the block's definitions, each with its value from `values` (by tag,
 * without regard to case) or else the definition's default. Replaces the attributes it had.
 */
export function fillNewInsert(insert: Insert, styles: StyleLookup, values: ReadonlyMap<string, string> = new Map()): void {
  if (insert.block === null) return;
  const placement = placementOf(insert);
  const byTag = new Map([...values].map(([tag, value]) => [tag.toUpperCase(), value]));
  insert.attributes = variableDefinitions(insert.block).map((definition) => attributeFor(definition, placement, styles, byTag.get(definition.tagName.toUpperCase())));
  closed(insert);
}

/** What ATTSYNC did to one insert. */
export interface SyncReport {
  readonly added: string[];
  readonly removed: string[];
  /** Attributes that stay: their look and place follow the definition again; their values are kept. */
  readonly kept: string[];
}

/**
 * ATTSYNC (D17) for one insert: attributes the block now defines are added, with the definition's default; attributes the block
 * no longer defines are removed; the others take the definition's place, size, style and flags again and keep their values. The
 * order is the definitions'. An attribute of a definition that is `lockPosition` keeps its place (AutoCAD's rule).
 */
export function syncInsert(insert: Insert, styles: StyleLookup): SyncReport {
  const report: SyncReport = { added: [], removed: [], kept: [] };
  if (insert.block === null) return report;
  const placement = placementOf(insert);
  const definitions = variableDefinitions(insert.block);
  const old = insert.attributes;
  const next: AttributeEntity[] = [];
  for (const definition of definitions) {
    const existing = old.find((attribute) => sameTag(attribute.tagName, definition.tagName));
    if (existing === undefined) {
      next.push(attributeFor(definition, placement, styles));
      report.added.push(definition.tagName);
      continue;
    }
    const fresh = attributeFor(definition, placement, styles, existing.value);
    if (definition.isLocked) {
      fresh.insertPoint = existing.insertPoint;
      fresh.alignmentPoint = existing.alignmentPoint;
    }
    if (existing.layer !== null && definition.layer === null) fresh.layer = existing.layer;
    next.push(fresh);
    report.kept.push(definition.tagName);
  }
  for (const attribute of old) if (!definitions.some((definition) => sameTag(definition.tagName, attribute.tagName))) report.removed.push(attribute.tagName);
  insert.attributes = next;
  closed(insert);
  return report;
}

/** What filling an insert's values did. */
export interface FillReport {
  readonly changed: string[];
  /** Tags the insert has no attribute for. */
  readonly unknown: string[];
}

/** Sets the values of an insert's attributes by tag, all at once (a title block's form); other attributes keep theirs. */
export function fillValues(insert: Insert, values: Readonly<Record<string, string>> | ReadonlyMap<string, string>): FillReport {
  const pairs = values instanceof Map ? [...values] : Object.entries(values);
  const report: { changed: string[]; unknown: string[] } = { changed: [], unknown: [] };
  for (const [tag, value] of pairs) {
    const attribute = insert.attributes.find((a) => sameTag(a.tagName, tag));
    if (attribute === undefined) {
      report.unknown.push(tag);
      continue;
    }
    if (attribute.value !== value) {
      attribute.value = value;
      if (attribute.mText !== null) attribute.mText.value = value;
      report.changed.push(attribute.tagName);
    }
  }
  return report;
}

/** An insert's values by tag, in the order of its attributes. */
export const insertValues = (insert: Insert): Map<string, string> => new Map(insert.attributes.map((attribute) => [attribute.tagName, attribute.value]));

/** One row of the overview of a block's attributes: an insert and its values, in the order of the columns. */
export interface AttributeRow {
  /** The insert's handle, hex; '' when it has none yet. */
  readonly handle: string;
  readonly values: readonly string[];
}

/** The overview of a block's inserts: the tags as columns, then a row for each insert (a value the insert lacks is empty). */
export interface AttributeTable {
  readonly block: string;
  readonly columns: readonly string[];
  readonly rows: readonly AttributeRow[];
}

/**
 * All values of the inserts of one block as rows (D17). The columns are the block's definitions' tags, then the tags that only
 * an insert has, in the order they come. Inserts of other blocks are left out.
 */
export function attributeTable(block: BlockRecord, inserts: readonly Insert[]): AttributeTable {
  const columns = attributeDefinitionsOf(block).map((definition) => definition.tagName);
  const own = inserts.filter((insert) => insert.block !== null && sameTag(insert.block.name, block.name));
  for (const insert of own) for (const attribute of insert.attributes) if (!columns.some((column) => sameTag(column, attribute.tagName))) columns.push(attribute.tagName);
  const constants = new Map(attributeDefinitionsOf(block).filter((definition) => flag(definition.flags, AttributeFlags.Constant)).map((definition) => [definition.tagName.toUpperCase(), definition.value]));
  const rows = own.map((insert): AttributeRow => {
    const values = columns.map((column) => insert.attributes.find((attribute) => sameTag(attribute.tagName, column))?.value ?? constants.get(column.toUpperCase()) ?? '');
    return { handle: insert.handle === 0 ? '' : insert.handle.toString(16).toUpperCase(), values };
  });
  return { block: block.name, columns, rows };
}

const csvCell = (text: string, delimiter: string): string => (text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/** The overview as CSV (RFC 4180: quotes where a value has the delimiter, a quote or a line break), the handle first. */
export function attributesCsv(table: AttributeTable, delimiter = ';'): string {
  const lines = [['Handle', ...table.columns], ...table.rows.map((row) => [row.handle, ...row.values])];
  return lines.map((line) => line.map((cell) => csvCell(cell, delimiter)).join(delimiter)).join('\r\n');
}
