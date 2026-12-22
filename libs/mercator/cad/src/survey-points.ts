import type { BlockRecord } from './generated/blocks/blockrecord';
import type { CadDocument } from './generated/document';
import type { Entity } from './generated/entities/entity';
import { TextHorizontalAlignment, TextVerticalAlignmentType } from './generated/entities/entityenums';
import { Insert } from './generated/entities/insert';
import { Point } from './generated/entities/line';
import { AttributeDefinition, AttributeEntity, type TextEntity } from './generated/entities/text';
import { XYZ } from './generated/math/points';
import type { Layer } from './generated/tables/layer';
import { changeKeyValues, LAYER_APP, readKeyValues, splitText, SURVEY_APP, writeKeyValues, type XDataValue } from './mercator-xdata';

// A survey point (docs/mercator_surveying_PRD.md D1, D2, D7): an INSERT with the attributes Pythagoras' own DWG export gives
// one, `Pointnumber`, `Comment` (surveyors call it the code) and `Z`. The attributes are also the point's labels in the
// drawing. Pure functions on entities: whoever changes one gives them a copy.
//
// - **The height** is the insertion point's Z, and the `Z` text follows it. A point without a height has no `Z` attribute, so
//   no height is never height 0. A drawing Pythagoras exported "in 2D" has its points at Z 0 and the heights in the texts
//   alone (docs/mercator_pythagoras_PRD.md F5): there the text counts.
// - **A point without a number** keeps the attribute, empty: the attribute is what makes the INSERT a survey point.
// - **The attributes of a point made here have no handle.** They are stored in the INSERT's own record, so a point is one
//   record, not four; an export numbers them.
// - **Each kind of label has a layer of its own,** which switches it on and off for the whole drawing and exports as it looks.
//   MERCATOR_LAYER data on the layer says which kind it holds, so it may be renamed. Labels another program made stand on
//   their point's layer.
// - **How well it was measured** (D30) is extended data on the INSERT: no other program has a place for it, and as an attribute it
//   would be a text in the drawing.

/** What a survey point's label shows. */
export type PointLabel = 'number' | 'height' | 'code';

/** The labels in the order they stand under each other beside a point. */
export const POINT_LABELS: readonly PointLabel[] = ['number', 'height', 'code'];

/** The attribute tags, as Pythagoras writes and reads them (docs/mercator_pythagoras_PRD.md F4). */
export const POINT_TAGS: Readonly<Record<PointLabel, string>> = { number: 'Pointnumber', height: 'Z', code: 'Comment' };

const labelByTag = new Map(POINT_LABELS.map((label) => [POINT_TAGS[label].toUpperCase(), label]));

/** The label an attribute's tag names, whatever its case; null for any other attribute. */
export const pointLabelOf = (tag: string): PointLabel | null => labelByTag.get(tag.toUpperCase()) ?? null;

/** The block of a survey point without a symbol of its own: it holds one POINT, which the drawing's `$PDMODE` draws. */
export const SURVEY_POINT_BLOCK = 'SURVEYPOINT';

/** The height of a label on paper, in millimetres. */
const LABEL_HEIGHT_MM = 2;
/** From one label to the next, in text heights. */
const LINE = 1.4;

/** A label's text height in drawing units, at the drawing's scale 1:`scale`. */
export const pointLabelHeight = (scale: number): number => (LABEL_HEIGHT_MM * scale) / 1000;

/** What a survey point says of itself. */
export interface SurveyPoint {
  /** Empty for a point without a number. */
  readonly number: string;
  readonly code: string;
  /** Null for a point without a height, which is not height 0. */
  readonly height: number | null;
}

/** How well a point was measured (D30), in metres whatever the drawing's unit; null where the survey's file didn't say. */
export interface PointQuality {
  /** Whether the receiver had a fixed solution. */
  readonly fixed: boolean | null;
  /** The precision in plan. */
  readonly horizontal: number | null;
  /** The precision of the height. */
  readonly vertical: number | null;
}

/** A survey point to draw: one whose number is null gets the drawing's next. */
export interface SurveyPointDraft {
  readonly number: string | null;
  readonly code: string;
  readonly height: number | null;
}

/** How a new label looks: its text height in drawing units, and the layer of each kind (the point's own without one). */
export interface PointLabelStyle {
  readonly height: number;
  readonly layers: { readonly [label in PointLabel]?: Layer | null };
}

/** The key of the LAYER_APP group that names the label a layer holds. */
export const POINT_LABEL_KEY = 'pointLabel';

/** Marks a layer as the one of a label. */
export function markLabelLayer(layer: Layer, label: PointLabel): void {
  writeKeyValues(layer, LAYER_APP, new Map([...readKeyValues(layer, LAYER_APP), [POINT_LABEL_KEY, label]]));
}

/** The drawing's layers of the labels, as far as it has them. */
export function labelLayersOf(document: CadDocument): { [label in PointLabel]?: Layer } {
  const layers: { [label in PointLabel]?: Layer } = {};
  for (const layer of document.layers.entries()) {
    const held = readKeyValues(layer, LAYER_APP).get(POINT_LABEL_KEY);
    const label = POINT_LABELS.find((l) => l === held);
    if (label !== undefined) layers[label] ??= layer;
  }
  return layers;
}

/** The attribute of a label, or undefined when the INSERT has none. */
export const pointAttribute = (insert: Insert, label: PointLabel): AttributeEntity | undefined => insert.attributes.find((attribute) => pointLabelOf(attribute.tagName) === label);

declare const marked: unique symbol;
/** An INSERT that is a survey point. The mark is the compiler's alone: without it, an INSERT that is none would be no INSERT. */
export type SurveyPointInsert = Insert & { readonly [marked]: true };

/** Whether the entity is a survey point: an INSERT with a `Pointnumber`, empty or not. */
export const isSurveyPoint = (entity: Entity): entity is SurveyPointInsert => entity instanceof Insert && pointAttribute(entity, 'number') !== undefined;

/** A point's height from its `Z` text (undefined without one) and its insertion point's Z. */
export function pointHeight(text: string | undefined, z: number): number | null {
  if (text === undefined) return null;
  if (z !== 0) return z;
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed.replace(',', '.'));
  return Number.isFinite(value) ? value : 0;
}

/** What a survey point says; also of an INSERT without labels, which has no number, code or height. */
export function surveyPointOf(insert: Insert): SurveyPoint {
  return {
    number: pointAttribute(insert, 'number')?.value ?? '',
    code: pointAttribute(insert, 'code')?.value ?? '',
    height: pointHeight(pointAttribute(insert, 'height')?.value, insert.insertPoint.z),
  };
}

/** A height as its label shows it: three decimals, as Pythagoras writes it. */
export const heightText = (height: number): string => height.toFixed(3);

/**
 * Sets a point's number, code or height, in place: what `change` leaves out stays. An empty code and a height of null take
 * their label away. A label the point lacks is made under the ones it has, looking like them; with none, as `style` says.
 * Any INSERT becomes a survey point by it, also one whose number stays empty.
 */
export function setSurveyPoint(insert: Insert, change: Partial<SurveyPoint>, style?: PointLabelStyle): void {
  setLabel(insert, 'number', change.number ?? surveyPointOf(insert).number, style);
  if (change.height !== undefined) {
    insert.insertPoint = new XYZ(insert.insertPoint.x, insert.insertPoint.y, change.height ?? 0);
    setLabel(insert, 'height', change.height === null ? null : heightText(change.height), style);
  }
  if (change.code !== undefined) setLabel(insert, 'code', change.code === '' ? null : change.code, style);
}

function setLabel(insert: Insert, label: PointLabel, value: string | null, style: PointLabelStyle | undefined): void {
  const existing = pointAttribute(insert, label);
  if (value === null) {
    if (existing !== undefined) insert.attributes = insert.attributes.filter((attribute) => attribute !== existing);
    return;
  }
  if (existing !== undefined) {
    existing.value = value;
    return;
  }
  insert.attributes = [...insert.attributes, newLabel(insert, label, value, style)];
}

// Below the lowest label the point has, in that one's size, direction and alignment; the first one to the right of the point.
function newLabel(insert: Insert, label: PointLabel, value: string, style: PointLabelStyle | undefined): AttributeEntity {
  const labels = insert.attributes.filter((attribute) => pointLabelOf(attribute.tagName) !== null);
  const down = (attribute: AttributeEntity): number => {
    const at = labelAnchor(attribute);
    return Math.sin(attribute.rotation) * at[0] - Math.cos(attribute.rotation) * at[1];
  };
  const lowest = labels.length === 0 ? undefined : labels.reduce((a, b) => (down(b) > down(a) ? b : a));
  const attribute = new AttributeEntity();
  attribute.tagName = POINT_TAGS[label];
  attribute.value = value;
  attribute.height = lowest?.height ?? style?.height ?? 1;
  attribute.layer = style?.layers[label] ?? lowest?.layer ?? insert.layer;
  attribute.owner = insert.owner;
  if (lowest === undefined) {
    placeLabel(attribute, [insert.insertPoint.x + 0.6 * attribute.height, insert.insertPoint.y + 0.25 * attribute.height], 'left');
    return attribute;
  }
  attribute.style = lowest.style;
  attribute.rotation = lowest.rotation;
  attribute.widthFactor = lowest.widthFactor;
  attribute.normal = lowest.normal;
  const [x, y] = labelAnchor(lowest);
  const step = LINE * lowest.height;
  placeLabel(attribute, [x + Math.sin(lowest.rotation) * step, y - Math.cos(lowest.rotation) * step], lowest.horizontalAlignment === TextHorizontalAlignment.Right ? 'right' : 'left');
  return attribute;
}

// A text that is not left on its baseline hangs on its alignment point.
const aligned = (text: TextEntity): boolean => text.horizontalAlignment !== TextHorizontalAlignment.Left || text.verticalAlignment !== TextVerticalAlignmentType.Baseline;

/** The point a label hangs on: where it was placed, whichever way it runs from there. */
export function labelAnchor(label: AttributeEntity): readonly [number, number] {
  const at = aligned(label) ? label.alignmentPoint : label.insertPoint;
  return [at.x, at.y];
}

/** The width a label is taken to have, in drawing units: digits are 0.6–0.7 of a text's height wide. */
export const labelWidth = (label: Pick<TextEntity, 'value' | 'height' | 'widthFactor'>): number => label.value.length * 0.7 * label.height * label.widthFactor;

/** Puts a label's baseline at a point: it starts there (`left`) or ends there (`right`). */
export function placeLabel(label: AttributeEntity, at: readonly [number, number], align: 'left' | 'right'): void {
  label.verticalAlignment = TextVerticalAlignmentType.Baseline;
  if (align === 'left') {
    label.horizontalAlignment = TextHorizontalAlignment.Left;
    label.insertPoint = new XYZ(at[0], at[1], 0);
    label.alignmentPoint = new XYZ(0, 0, 0);
    return;
  }
  // Where an aligned text starts is worked out by whoever draws it; a program that doesn't reads the start itself.
  const width = labelWidth(label);
  label.horizontalAlignment = TextHorizontalAlignment.Right;
  label.alignmentPoint = new XYZ(at[0], at[1], 0);
  label.insertPoint = new XYZ(at[0] - Math.cos(label.rotation) * width, at[1] - Math.sin(label.rotation) * width, 0);
}

/** Moves one label, and nothing else of its point. */
export function moveLabel(label: AttributeEntity, dx: number, dy: number): void {
  const { insertPoint: start, alignmentPoint: end } = label;
  label.insertPoint = new XYZ(start.x + dx, start.y + dy, start.z);
  if (aligned(label)) label.alignmentPoint = new XYZ(end.x + dx, end.y + dy, end.z);
}

/** The quality a point's SURVEY_APP pairs hold; null without any. */
export function pointQualityOf(values: ReadonlyMap<string, XDataValue>): PointQuality | null {
  const [fixed, horizontal, vertical] = [values.get('fixed'), values.get('horizontal'), values.get('vertical')];
  if (fixed === undefined && horizontal === undefined && vertical === undefined) return null;
  return { fixed: typeof fixed === 'boolean' ? fixed : null, horizontal: typeof horizontal === 'number' ? horizontal : null, vertical: typeof vertical === 'number' ? vertical : null };
}

/** Writes how well a point was measured, in place; null takes it away. The drawing has to register SURVEY_APP. */
export function setPointQuality(insert: Insert, quality: PointQuality | null): void {
  changeKeyValues(insert, SURVEY_APP, { fixed: quality?.fixed ?? null, horizontal: quality?.horizontal ?? null, vertical: quality?.vertical ?? null });
}

/**
 * Where a point was read from (docs/mercator_field_notes_PRD.md D42): the source, a kept job's id that every version of the job shares, and
 * the point's record in it. The job switch finds the point by it, and the field data is read by it; a number or a place is never used.
 */
export interface PointSource {
  readonly source: string;
  readonly record: number;
}

/** The source a point's SURVEY_APP pairs name; null without one. */
export function pointSourceOf(values: ReadonlyMap<string, XDataValue>): PointSource | null {
  const [source, record] = [values.get('source'), values.get('record')];
  return typeof source === 'string' && source !== '' && typeof record === 'number' && Number.isSafeInteger(record) ? { source, record } : null;
}

/** Writes where a point was read from, in place; null takes it away. The drawing has to register SURVEY_APP. */
export function setPointSource(insert: Insert, source: PointSource | null): void {
  changeKeyValues(insert, SURVEY_APP, { source: source?.source ?? null, record: source?.record ?? null });
}

/**
 * Why the surveyor has to look at a point (docs/mercator_survey_upload_PRD.md D10, D11). The same three words as the survey
 * files' reader has: the two libraries don't depend on each other.
 * - `station`: its station stood on a name that two nails have, or it was measured from such a station;
 * - `code`: its code was changed in the field, and the file has only the first one;
 * - `kind`: it was measured in a way no other real file has.
 */
export type PointDoubt = 'station' | 'code' | 'kind';

/** Every doubt, in the order they are written and shown. */
export const POINT_DOUBTS: readonly PointDoubt[] = ['station', 'code', 'kind'];

/** The doubts a point's text of words holds: unknown words are ignored (a newer version may have more), and each is kept once. */
export const doubtsOf = (text: string): readonly PointDoubt[] => POINT_DOUBTS.filter((doubt) => text.split(' ').includes(doubt));

/** What Mercator remembers of a point for the lines its code asks for (D17, D18), and what it is in doubt of (D11). */
export interface PointMarks {
  /** The survey it belongs to, a number of the drawing's: a line never goes from one into another. */
  readonly run?: number;
  /** The code its lines and its symbol were drawn with: `codeMark` of it. */
  readonly drawn?: string;
  /** The code whose problem the surveyor said is none. */
  readonly checked?: string;
  /** Why the surveyor has to look at the point; absent when there is no reason. "Checked" takes it away. */
  readonly doubts?: readonly PointDoubt[];
}

/** A code as a mark holds it: as much of it as one string of extended data takes. */
export const codeMark = (code: string): string => splitText(code)[0] ?? '';

export function pointMarksOf(values: ReadonlyMap<string, XDataValue>): PointMarks {
  const [run, drawn, checked, doubt] = [values.get('run'), values.get('drawn'), values.get('checked'), values.get('doubts')];
  const doubts = typeof doubt === 'string' ? doubtsOf(doubt) : [];
  return {
    ...(typeof run === 'number' ? { run } : {}),
    ...(typeof drawn === 'string' ? { drawn } : {}),
    ...(typeof checked === 'string' ? { checked } : {}),
    ...(doubts.length === 0 ? {} : { doubts }),
  };
}

/**
 * Sets these marks of a point, in place, or takes one away with null, and leaves its others. The drawing has to register SURVEY_APP.
 * The doubts are one string of words; none (an empty list too) takes them away.
 */
export const setPointMarks = (insert: Insert, marks: { readonly [mark in keyof PointMarks]: PointMarks[mark] | null }): void => {
  const { doubts, ...others } = marks;
  const change: Record<string, XDataValue | null> = Object.fromEntries(Object.entries(others).filter(([, value]) => value !== undefined)) as Record<string, XDataValue | null>;
  if (doubts !== undefined) change['doubts'] = doubts === null || doubts.length === 0 ? null : POINT_DOUBTS.filter((doubt) => doubts.includes(doubt)).join(' ');
  changeKeyValues(insert, SURVEY_APP, change);
};

/** A new survey point of a block, without handle, owner or layer (`addEntitiesCommand` gives those). */
export function surveyPointInsert(data: SurveyPoint, at: readonly [number, number], block: BlockRecord, style: PointLabelStyle): Insert {
  const insert = new Insert();
  insert.block = block;
  insert.insertPoint = new XYZ(at[0], at[1], 0);
  setSurveyPoint(insert, data, style);
  return insert;
}

/**
 * What the block of a survey point holds: the POINT the drawing's `$PDMODE` draws, and a definition of each attribute, so that
 * another program can edit and synchronise them.
 */
export function surveyPointShapes(style: PointLabelStyle): Entity[] {
  return [
    new Point(),
    ...POINT_LABELS.map((label, i) => {
      const definition = new AttributeDefinition();
      definition.tagName = POINT_TAGS[label];
      definition.prompt = POINT_TAGS[label];
      definition.height = style.height;
      definition.insertPoint = new XYZ(0.6 * style.height, (0.25 - i * LINE) * style.height, 0);
      return definition;
    }),
  ];
}
