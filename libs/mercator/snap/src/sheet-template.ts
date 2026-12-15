import {
  AttributeDefinition,
  buildClipboardPayload,
  fromRecords,
  Insert,
  MText,
  RasterImage,
  TextEntity,
  toRecords,
  travelsWith,
  type BlockDefinition,
  type CadDocument,
  type ClipboardPayload,
  type ClipboardPicture,
  type ClipboardShape,
  type Command,
  type Entity,
  type Layout,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { FIELD_APP, fieldOf, type FieldKind } from './attribute-fields';
import type { Matrix } from '@mintplayer/mercator-underlay';
import { paperUnitOfDocument } from './drawing-units';
import { fileOf, matrixOfImage, type UploadedFile } from './image-plans';
import { pictureOf } from './picture-clipboard';
import { keyOf, setKeyValues, type PlanRefusal } from './document-edit';
import { mtextPlain } from '@mintplayer/mercator-text';
import { copySheetPlan, pageSetupOf, sheetByName, type PageSetup } from './sheet-plans';
import { fieldKindOf, sheetTexts, tagFromText, titleBlockCandidates } from './title-block';
import { mmPerUnitOf } from './view-geometry';
import { viewsOf } from './view-plans';
import { viewportScaleOf } from './viewport-scale';

// A sheet as a template, and a sheet copied (annotation PRD D9, D11, D24). A template is a whole sheet without the client's data: the
// texts and attribute values that differ per plan are emptied, and the fields that fill themselves in (scale, date, sheet number) always.
//
// A plan needs the document loaded as `TEMPLATE_NEEDS` says: the layout, its paper block with every entity, and the block records the paper's
// inserts use with their entities. Model space is never needed, and no template ever holds anything of it.

export const TEMPLATE_NEEDS = 'head, the layout, the paper block with its entities, and the blocks its inserts use (never model space)';

/** A view of a template: a frame on the paper with its scale and turn, and nothing of the place it looked at (D24). */
export interface TemplateView {
  readonly center: readonly [number, number];
  readonly width: number;
  readonly height: number;
  /** The n of 1:n. */
  readonly scale: number;
  readonly twist: number;
  /** The view's handle key in the drawing the template was read from: the north arrow and scale bar of its payload follow it by this (a sheet made from the template re-points them). */
  readonly handle?: string;
}

/**
 * A sheet kept as a template (D24): its page setup, the frames of its views, and the other things on its paper (title block, legend, north
 * arrow, texts, a logo image) as the clipboard's payload with the blocks they use and the layers and styles they name. No underlay, no
 * source file name (the payload's drawing key is the template's own name).
 */
export interface SheetTemplate {
  readonly name: string;
  readonly setup: PageSetup;
  readonly views: readonly TemplateView[];
  readonly payload: ClipboardPayload | null;
  /**
   * The pictures on the paper (a logo), apart from `payload`, whose paste leaves pictures out: the file each one shows and where it lies.
   * `file.id` is the id of the file in the drawing the template was read from; whoever uses the template copies the file to its own
   * drawing and puts the new id here (D24).
   */
  readonly images?: readonly TemplateImage[];
}

/** A picture of a sheet: the file it shows (the server's id, its name and pixel size) and the matrix of its place on the paper. */
export interface TemplateImage {
  readonly file: UploadedFile;
  readonly matrix: Matrix;
  /** How it looks (brightness, contrast, fade, flags, clip, layer), given back when the template is used. */
  readonly look?: ClipboardPicture['look'];
}

/** The pictures on a sheet's paper that show a file of the drawing; a picture of another program's drawing has none and is left out. */
export function sheetImagesOf(document: CadDocument, name: string): TemplateImage[] {
  const paper = paperOf(sheetByName(document, name) ?? ({ associatedBlock: null } as unknown as Layout));
  const images: TemplateImage[] = [];
  for (const entity of paper?.entities ?? []) {
    if (!(entity instanceof RasterImage) || entity.definition === null) continue;
    const file = fileOf(entity.definition);
    if (file === null) continue;
    const pixels = readPixelSize(entity);
    images.push({ file: { id: file.id, name: file.name, pixelsWide: pixels[0], pixelsHigh: pixels[1] }, matrix: matrixOfImage(entity), look: pictureOf(entity)?.look });
  }
  return images;
}

/** The pixel size of a picture: its own size, which `addImage` writes from the file's. */
const readPixelSize = (image: RasterImage): [number, number] => [image.size.x, image.size.y];

/** One line of the list the user ticks from when a sheet is saved as a template (D11, D24). */
export interface TemplateText {
  /** An entity's handle key; an attribute's is the insert's key, a slash and its tag. */
  readonly handle: string;
  readonly kind: 'text' | 'attribute';
  readonly text: string;
  /** Where it stands on the paper. */
  readonly at: readonly [number, number];
  /** The name Mercator proposes (a field's own name for a scale or a date). */
  readonly proposedName: string;
  /** The field that fills it in, when it is one: it is emptied whatever is ticked. */
  readonly field: FieldKind | null;
}

/** What the user ticked: the line's handle and the name it gets. */
export interface TemplateTick {
  readonly handle: string;
  readonly name: string;
}

/** The pairs a template needs to make the loose text a named field: `name` and the field's kind, in Mercator's own data. */
const fieldMarks = (name: string, field: FieldKind | null): Record<string, string | null> => ({ kind: field, format: null, name });

function paperOf(layout: Layout) {
  return layout.associatedBlock;
}

/** The attribute of an insert has a field when its definition in the insert's block has one. */
function definitionOf(insert: Insert, tag: string): AttributeDefinition | null {
  const found = insert.block?.entities.find((e): e is AttributeDefinition => e instanceof AttributeDefinition && e.tagName.toUpperCase() === tag.toUpperCase());
  return found ?? null;
}

/**
 * The texts and attribute values on a sheet, top to bottom, for the user to tick those that differ per plan (D11, D24): the text, where
 * it stands and the name proposed. A scale, a date, and every attribute that fills itself in are listed with their field.
 */
export function sheetTemplateTexts(document: CadDocument, sheet: string): TemplateText[] | PlanRefusal {
  const layout = sheetByName(document, sheet);
  const paper = layout === null ? null : paperOf(layout);
  if (layout === null || paper === null) return { refused: 'unknown' };
  const loose = titleBlockCandidates(sheetTexts(paper.entities.map((entity) => ({ handle: keyOf(entity), entity }))));
  const list: TemplateText[] = loose.map((c) => ({ handle: c.handle, kind: 'text', text: c.text, at: c.at, proposedName: c.name, field: c.field }));
  for (const entity of paper.entities) {
    if (!(entity instanceof Insert)) continue;
    for (const attribute of entity.attributes) {
      if (attribute.value.trim() === '') continue;
      const field = definitionOf(entity, attribute.tagName);
      list.push({ handle: `${keyOf(entity)}/${attribute.tagName}`, kind: 'attribute', text: attribute.value, at: [attribute.insertPoint.x, attribute.insertPoint.y], proposedName: attribute.tagName, field: field === null ? null : fieldOf(field)?.kind ?? null });
    }
  }
  return list.sort((a, b) => b.at[1] - a.at[1] || a.at[0] - b.at[0]);
}

/** The shapes of the entities a block owns, in their order: the entity's record first, then the records that travel with it. */
function shapesOwnedBy(records: ReadonlyMap<string, RecordObject>, ownerKey: string, keep: (record: RecordObject) => boolean): ClipboardShape[] {
  const entities: [string, RecordObject][] = [];
  for (const [key, record] of records) {
    const owner = record['owner'];
    if (typeof record['$k'] === 'number' && owner !== null && typeof owner === 'object' && !Array.isArray(owner) && owner['$h'] === ownerKey && keep(record)) entities.push([key, record]);
  }
  entities.sort((a, b) => (a[1]['$k'] as number) - (b[1]['$k'] as number));
  return entities.map(([key, record]): ClipboardShape => [[key, record], ...[...records].filter(([k]) => k !== key && travelsWith(records, k) === key)]);
}

/** The clipboard payload of a sheet's paper shapes, with the blocks they use; null when the paper holds only what `keep` leaves out. */
function paperPayload(document: CadDocument, layout: Layout, label: string, crs: string, keep: (record: RecordObject) => boolean): ClipboardPayload | null {
  const paper = paperOf(layout);
  if (paper === null) return null;
  const records = toRecords(document).records;
  const shapes = shapesOwnedBy(records, keyOf(paper), keep);
  if (shapes.length === 0) return null;
  const definitionOf = (blockKey: string): BlockDefinition | undefined => {
    const block = document.blockRecords.entries().find((b) => keyOf(b) === blockKey);
    if (block === undefined) return undefined;
    return { base: [block.blockEntity.basePoint.x, block.blockEntity.basePoint.y], entities: shapesOwnedBy(records, blockKey, () => true) };
  };
  return buildClipboardPayload(`template-${label}`, { drawingKey: label, crs }, null, shapes, records, definitionOf);
}

/** Empties a text's content; true when it was a text. */
function empty(entity: Entity): boolean {
  if (entity instanceof TextEntity || entity instanceof MText) {
    entity.value = '';
    return true;
  }
  return false;
}

/**
 * The template of a sheet, without the client's data (D11, D24). `ticked` are the lines the user chose from `sheetTemplateTexts`: they are emptied
 * and, being loose texts, keep their place with Mercator's own mark of the name (and of the field when there is one), so the new sheet
 * knows what goes there. A scale or a date, and every attribute that fills itself in, are emptied whether ticked or not. The document is not
 * changed: the template is made from a copy of it. The views come as frames with their scale and no place they look at, the layers frozen in
 * them are left out, the payload has no underlay, and its source is named `label`, never a file.
 */
export function sheetTemplateOf(document: CadDocument, name: string, label: string, crs: string, ticked: readonly TemplateTick[] = []): SheetTemplate | PlanRefusal {
  if (sheetByName(document, name) === null) return { refused: 'unknown' };
  const work = fromRecords(toRecords(document));
  const layout = sheetByName(work, name)!;
  const paper = paperOf(layout);
  if (paper === null) return { refused: 'unknown' };
  const setup = pageSetupOf(layout);
  const unit = paperUnitOfDocument(work);
  const views: TemplateView[] = viewsOf(layout).map((v) => ({ center: [v.center.x, v.center.y] as const, width: v.width, height: v.height, scale: viewportScaleOf(v, unit, mmPerUnitOf(layout)) ?? 0, twist: v.twistAngle, handle: keyOf(v) })).filter((v) => v.scale > 0);

  const names = new Map(ticked.map((t) => [t.handle, t.name]));
  const clearedTags = new Set<string>();
  // Loose texts: the ticked ones and the scales and dates.
  for (const entity of paper.entities) {
    if (!(entity instanceof TextEntity || entity instanceof MText)) continue;
    const text = entity instanceof MText ? mtextPlain(entity.value) : entity.value;
    const field = fieldKindOf(text);
    const given = names.get(keyOf(entity));
    if (given === undefined && field === null) continue;
    empty(entity);
    setKeyValues(work, entity, FIELD_APP, fieldMarks(given ?? tagFromText(text), field));
  }
  // Attributes: the ticked ones and those that fill themselves in.
  for (const entity of paper.entities) {
    if (!(entity instanceof Insert)) continue;
    for (const attribute of entity.attributes) {
      const field = definitionOf(entity, attribute.tagName);
      if (names.has(`${keyOf(entity)}/${attribute.tagName}`) || (field !== null && fieldOf(field) !== null)) {
        attribute.value = '';
        clearedTags.add(attribute.tagName.toUpperCase());
      }
    }
    // The block's definitions keep no default of a tag that was emptied.
    for (const definition of entity.block?.entities ?? []) if (definition instanceof AttributeDefinition && clearedTags.has(definition.tagName.toUpperCase())) definition.value = '';
  }
  // The pictures travel apart from the payload (D24): the paste leaves them out, and a picture's file is copied by the page.
  const images = sheetImagesOf(work, name);
  const payload = paperPayload(work, layout, label, crs, (record) => record.$t !== 'Viewport' && record.$t !== 'PdfUnderlay' && record.$t !== 'RasterImage');
  return { name: layout.name, setup, views, payload, images };
}

/** A sheet copied with everything on it: the command makes the layout with its setup and views; the payload is pasted into `paperBlock`. */
export interface SheetCopy {
  readonly command: Command;
  /** The key of the new sheet's paper block record: where the worker pastes `payload`. */
  readonly paperBlock: string;
  /** Every shape of the paper except the views (the command made those); null when there is none. */
  readonly payload: ClipboardPayload | null;
  /** The pictures of the paper, which the paste leaves out: placed again on the new paper, showing the same files. */
  readonly images: readonly TemplateImage[];
}

/**
 * Copies a sheet whole (D9): one call gives the command and what the worker pastes after it. The payload is taken from the document before
 * the command's plan changes it. Nothing is emptied.
 */
export function copySheetWithContents(document: CadDocument, name: string, to: string, label: string, crs: string): SheetCopy | PlanRefusal {
  const layout = sheetByName(document, name);
  if (layout === null) return { refused: 'unknown' };
  const images = sheetImagesOf(document, name);
  const payload = paperPayload(document, layout, label, crs, (record) => record.$t !== 'Viewport' && record.$t !== 'RasterImage');
  const command = copySheetPlan(document, name, to);
  if ('refused' in command) return command;
  const made = sheetByName(document, to)!;
  return { command, paperBlock: keyOf(paperOf(made)!), payload, images };
}
