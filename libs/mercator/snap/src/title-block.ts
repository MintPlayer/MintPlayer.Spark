import { AttributeDefinition, MText, TextEntity, Viewport, XYZ, type Entity } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { attributeSpec, defineAttribute, type StyleLookup } from './attributes';
import { setField, type AttributeField, type FieldKind } from './attribute-fields';
import { mtextPlain } from '@mintplayer/mercator-text';

// From a loose-text title block to a block with attributes (annotation PRD D11, D24). The office's title block is texts, never
// attributes (F2). When a sheet is saved as a template, Mercator lists the texts on the paper; the user ticks those that differ
// per plan and gives each a name; the ticked ones become attribute definitions with their content emptied, and the rest of the
// sheet's drawing becomes the block around them. No client's data comes along: the unticked texts stay, as the template's own.

/** A text of the sheet: what the list shows. */
export interface SheetText {
  readonly handle: string;
  readonly text: string;
  readonly at: Vec2;
  readonly height: number;
}

/** A line of the user's list: the text, its place, and the name and field Mercator proposes. */
export interface TitleBlockCandidate extends SheetText {
  /** The proposed tag: upper case, no spaces, unique in the list. */
  readonly name: string;
  /** A field when the text is a scale or a date. */
  readonly field: FieldKind | null;
}

/** The texts (TEXT and MTEXT, not attribute definitions) among the sheet's entities, with their handles; an empty text is left out. */
export function sheetTexts(entities: readonly { readonly handle: string; readonly entity: Entity }[]): SheetText[] {
  const texts: SheetText[] = [];
  for (const { handle, entity } of entities) {
    if (entity instanceof AttributeDefinition) continue;
    if (entity instanceof TextEntity && entity.objectName() === 'TEXT' && entity.value.trim() !== '') {
      texts.push({ handle, text: entity.value, at: [entity.insertPoint.x, entity.insertPoint.y], height: entity.height });
    } else if (entity instanceof MText) {
      const text = mtextPlain(entity.value);
      if (text.trim() !== '') texts.push({ handle, text, at: [entity.insertPoint.x, entity.insertPoint.y], height: entity.height });
    }
  }
  return texts;
}

const SCALE = /^\s*(?:(?:schaal|scale|echelle|échelle)\s*[:=]?\s*)?1\s*[:/]\s*\d+\s*$/i;
const DATE = /^\s*\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\s*$|^\s*\d{4}-\d{2}-\d{2}\s*$/;

/** The field a text looks like, or null: a scale such as `1:500`, a date such as `14/12/2026`. */
export function fieldKindOf(text: string): FieldKind | null {
  if (SCALE.test(text)) return 'scale';
  if (DATE.test(text)) return 'date';
  return null;
}

const NAMES: Partial<Record<FieldKind, string>> = { scale: 'SCALE', date: 'DATE' };

/** A tag made of a text: upper case, accents dropped, anything else an underscore, at most 20 characters. */
export function tagFromText(text: string): string {
  const plain = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20)
    .replace(/_+$/, '');
  return plain === '' ? 'TEXT' : plain;
}

/**
 * The list for the user (D11): each text with a proposed name and, for a scale or a date, the field that fills it in. Names are
 * unique (`NAME`, `NAME_2`, ...); the order is the paper's, top to bottom and left to right.
 */
export function titleBlockCandidates(texts: readonly SheetText[]): TitleBlockCandidate[] {
  const ordered = [...texts].sort((a, b) => b.at[1] - a.at[1] || a.at[0] - b.at[0]);
  const taken = new Set<string>();
  const unique = (wanted: string): string => {
    let name = wanted;
    for (let n = 2; taken.has(name); n++) name = `${wanted}_${n}`;
    taken.add(name);
    return name;
  };
  return ordered.map((text) => {
    const field = fieldKindOf(text.text);
    return { ...text, field, name: unique(field === null ? tagFromText(text.text) : NAMES[field] ?? tagFromText(text.text)) };
  });
}

/** What the user ticked: a text, the name it gets, and the field if it fills itself in. */
export interface TitleBlockField {
  readonly handle: string;
  readonly name: string;
  readonly field: AttributeField | null;
}

/** The ATTDEF that replaces a text: its place, size, turn and style kept, its content emptied, the text's old content as nothing. */
export function attributeFromText(entity: TextEntity | MText, name: string, field: AttributeField | null, styles: StyleLookup): AttributeDefinition {
  const text = entity instanceof MText;
  const spec = attributeSpec({
    tag: name,
    prompt: name,
    value: '',
    style: entity.style?.name ?? null,
    height: entity.height,
    at: [entity.insertPoint.x, entity.insertPoint.y],
    multiline: text,
    field: null,
  });
  if (entity instanceof TextEntity) {
    const aligned = attributeSpec({
      ...spec,
      rotation: entity.rotation,
      widthFactor: entity.widthFactor,
      oblique: entity.obliqueAngle,
      horizontal: entity.horizontalAlignment,
      vertical: entity.verticalAlignment,
      alignAt: entity.horizontalAlignment === 0 && entity.verticalAlignment === 0 ? null : [entity.alignmentPoint.x, entity.alignmentPoint.y],
    });
    const definition = defineAttribute(aligned, styles);
    copyLook(definition, entity);
    setField(definition, field);
    return definition;
  }
  const definition = defineAttribute({ ...spec, rotation: Math.atan2(entity.alignmentPoint.y, entity.alignmentPoint.x) }, styles);
  copyLook(definition, entity);
  if (definition.mText !== null) definition.mText.rectangleWidth = entity.rectangleWidth;
  setField(definition, field);
  return definition;
}

function copyLook(target: AttributeDefinition, source: Entity): void {
  target.layer = source.layer;
  target.color = source.color;
  target.lineType = source.lineType;
  target.lineWeight = source.lineWeight;
  target.normal = (source as unknown as { normal?: XYZ }).normal ?? target.normal;
}

/**
 * The shapes of the title block's definition (D11, D24): the sheet's entities in their order, the ticked texts as attribute
 * definitions with their content emptied, the unticked ones and every other shape as they are, and the sheet's viewports left out,
 * which belong to the plan and not to the block. `entities` are detached copies; the ones that stay are returned as they are.
 */
export function titleBlockShapes(entities: readonly { readonly handle: string; readonly entity: Entity }[], fields: readonly TitleBlockField[], styles: StyleLookup): Entity[] {
  const ticked = new Map(fields.map((field) => [field.handle, field]));
  const shapes: Entity[] = [];
  for (const { handle, entity } of entities) {
    if (entity instanceof Viewport) continue;
    const field = ticked.get(handle);
    if (field !== undefined && (entity instanceof MText || (entity instanceof TextEntity && entity.objectName() === 'TEXT'))) shapes.push(attributeFromText(entity, field.name, field.field, styles));
    else shapes.push(entity);
  }
  return shapes;
}
