import { northArrow, type AnnotEntity } from '@mintplayer/mercator-annotate';
import { ANNOT_APP, BlockRecord, Insert, NORTH_TABLE, Seqend, TABLE_ID, XYZ, type CadDocument, type Entity, type Layer, type TextStyle } from '@mintplayer/mercator-cad';
import {
  addViewPlan,
  attributeSpec,
  defineAttribute,
  fillNewInsert,
  FIELD_APP,
  isRefusal,
  keyOf,
  newSheetPlan,
  pageSetup,
  paperSpec,
  setKeyValues,
  sheetByName,
  sizingOf,
  tableOptionsToXData,
  TABLE_OPTIONS_KEY,
  viewsOf,
  type FieldKind,
  type PaperSpec,
} from '@mintplayer/mercator-snap';
import { cadEntityOf } from '../../worker/annotations/annotation-entities';

// Mercator's own plain sheet templates (annotation PRD D24: "a few plain ones: A4, A3, A1 and a long one"). Each is a whole sheet written into the
// starter style drawing's document as it is read: the paper in landscape, margins, one view that fills the paper beside a title block, the title
// block as a block with attributes (D11) and a north arrow that follows the view. No logo.
//
// They are built here, in the browser, and not in the starter's DXF on the server, because the code that writes sheets, views, title blocks and a
// north arrow that follows its view is TypeScript (`newSheetPlan`, `addViewPlan`, `defineAttribute`, `northArrow`): a DXF written in C# would
// repeat all of it and could only be read back by it. The starter's bytes stay as they were (its version is the cache key of the browser's copy).

/** What a plain template is made of, in millimetres on the paper as it lies. */
export interface PlainSpec {
  /** The sheet's name in the starter: a constant, which the list shows in the user's language (`key`). */
  readonly name: string;
  /** The translation key of the name shown. */
  readonly key: string;
  readonly paper: PaperSpec;
  readonly margin: number;
  /** The width of the strip the title block fills, at the right of the paper. */
  readonly titleWidth: number;
  readonly rowHeight: number;
  readonly labelHeight: number;
  readonly valueHeight: number;
  readonly arrowMm: number;
}

/** The length of the long template: twice an A1's, which is a drawing's length only where the user has typed it (see `LONG_LENGTH`). */
export const LONG_LENGTH = 2 * 841;

const a1 = { margin: 10, titleWidth: 100, rowHeight: 22, labelHeight: 3, valueHeight: 5.5, arrowMm: 40 } as const;

export const PLAIN_SPECS: readonly PlainSpec[] = [
  { name: 'Plain A4', key: 'app.plainA4', paper: paperSpec({ size: 'A4', length: null, landscape: true }), margin: 10, titleWidth: 70, rowHeight: 14, labelHeight: 2, valueHeight: 3.5, arrowMm: 20 },
  { name: 'Plain A3', key: 'app.plainA3', paper: paperSpec({ size: 'A3', length: null, landscape: true }), margin: 10, titleWidth: 80, rowHeight: 16, labelHeight: 2.2, valueHeight: 4, arrowMm: 25 },
  { name: 'Plain A1', key: 'app.plainA1', paper: paperSpec({ size: 'A1', length: null, landscape: true }), ...a1 },
  { name: 'Plain long', key: 'app.plainLong', paper: paperSpec({ size: 'A1', length: LONG_LENGTH, landscape: true }), ...a1 },
];

/** The scale a plain template's view has: a sheet made from it takes the scale typed instead (`sheetFromTemplatePlan`). */
export const PLAIN_SCALE = 500;

/** The fields of the title block, top to bottom: the tag, the label's translation key, and the field that fills it in (D11). */
export const TITLE_ROWS: readonly { readonly tag: string; readonly key: string; readonly field: FieldKind | null }[] = [
  { tag: 'CLIENT', key: 'app.plainClient', field: null },
  { tag: 'PARCEL', key: 'app.plainParcel', field: null },
  { tag: 'SCALE', key: 'app.plainScale', field: 'scale' },
  { tag: 'DATE', key: 'app.plainDate', field: 'date' },
  { tag: 'COORDINATESYSTEM', key: 'app.plainCoordinateSystem', field: 'coordinateSystem' },
  { tag: 'SHEETNUMBER', key: 'app.plainSheetNumber', field: 'sheetNumber' },
  { tag: 'DRAWNBY', key: 'app.plainDrawnBy', field: null },
];

/** The name of the title block of a plain template, and of its north arrow: a plain name, which a paste into another drawing can create. */
export const titleBlockName = (spec: PlainSpec): string => `Title block ${spec.name.replace('Plain ', '')}`;
export const northBlockName = (spec: PlainSpec): string => `North arrow ${spec.name.replace('Plain ', '')}`;

/** The sheets of the starter that are plain templates, by the name they have in the document. */
export const isPlainTemplate = (name: string): boolean => PLAIN_SPECS.some((spec) => spec.name === name);

/** The name a plain template shows in the list, in the user's language (`text` translates a key). */
export const plainTitle = (name: string, text: (key: string) => string): string => {
  const spec = PLAIN_SPECS.find((own) => own.name === name);
  return spec === undefined ? name : text(spec.key);
};

/** The sides of the paper as it lies, in mm. */
const sidesOf = (spec: PlainSpec): [number, number] => {
  const known = { A4: [297, 210], A3: [420, 297], A1: [841, 594] }[spec.paper.size ?? ''] ?? [0, 0];
  return [spec.paper.length ?? known[0], known[1]];
};

/** Writes the plain templates into the document, once: a sheet that has the name is left as it is. */
export function addPlainTemplates(document: CadDocument, text: (key: string) => string = (key) => key): void {
  const zero = document.layers.get('0');
  if (zero === null) return;
  for (const spec of PLAIN_SPECS) if (sheetByName(document, spec.name) === null) addPlain(document, spec, zero, text);
}

function addPlain(document: CadDocument, spec: PlainSpec, zero: Layer, text: (key: string) => string): void {
  const [width, height] = sidesOf(spec);
  const { margin, titleWidth } = spec;
  const made = newSheetPlan(document, spec.name, pageSetup({ paper: spec.paper, margins: { left: margin, bottom: margin, right: margin, top: margin } }));
  if (isRefusal(made)) throw new Error(`The plain template ${spec.name} was refused: ${made.refused}.`);
  // The frame is the printable area: the paper space's origin is its lower left corner, the margins in from the paper's (`sheetOf`).
  const frame = { left: 0, bottom: 0, right: width - 2 * margin, top: height - 2 * margin };
  const view = addViewPlan(document, spec.name, { kind: 'corners', a: [frame.left, frame.bottom], b: [frame.right - titleWidth, frame.top] }, { kind: 'window', min: [0, 0], max: [1, 1], scale: PLAIN_SCALE });
  if (isRefusal(view)) throw new Error(`The view of ${spec.name} was refused: ${view.refused}.`);
  const layout = sheetByName(document, spec.name)!;
  const paper = layout.associatedBlock!;
  const own = new Maker(document, zero);

  // The sheet's frame, and the strip of the title block with its attributes, as one insert.
  own.put(paper, cadEntityOf({ kind: 'polyline', points: [[frame.left, frame.bottom, 0], [frame.right, frame.bottom, 0], [frame.right, frame.top, 0], [frame.left, frame.top, 0]], closed: true, part: 'sheet-frame' }, document)!);
  const titleBlock = own.titleBlock(spec, text, frame.top - frame.bottom);
  const insert = new Insert();
  insert.block = titleBlock;
  insert.insertPoint = new XYZ(frame.right - titleWidth, frame.bottom, 0);
  own.put(paper, insert);
  own.attributes(insert);

  // The north arrow follows the template's view: its id, and what it keeps, hold the view's handle (`remapTemplateFollowers` re-points them).
  const followed = keyOf(viewsOf(layout)[0]);
  const sizing = sizingOf({ kind: 'sheet', mmPerUnit: 1, viewScale: PLAIN_SCALE });
  const options = { at: [0, 0, 0] as [number, number, number], sizeMm: spec.arrowMm, scale: sizing.scale, unitsPerMetre: sizing.unitsPerMetre, rotation: 0, form: 'arrow' as const, letter: 'N' };
  const arrow = new Insert();
  arrow.block = own.block(northBlockName(spec), northArrow(options));
  arrow.insertPoint = new XYZ(frame.right - titleWidth / 2, frame.bottom + 8, 0);
  own.put(paper, arrow);
  setKeyValues(document, arrow, ANNOT_APP, { [TABLE_ID]: `${NORTH_TABLE}${followed}`, [TABLE_OPTIONS_KEY]: tableOptionsToXData({ kind: 'north', options, followView: followed }) });
}

/** Writes objects into the document with handles from its seed. */
class Maker {
  constructor(
    private readonly document: CadDocument,
    private readonly zero: Layer,
  ) {}

  private take(): number {
    const handle = this.document.header.handleSeed;
    this.document.header.handleSeed = handle + 1;
    return handle;
  }

  /** A new block of these shapes, which a paper's inserts show. */
  block(name: string, specs: readonly AnnotEntity[]): BlockRecord {
    return this.blockOf(name, specs.map((spec) => cadEntityOf(spec, this.document)).filter((entity): entity is Entity => entity !== null));
  }

  private blockOf(name: string, entities: readonly Entity[]): BlockRecord {
    const known = this.document.blockRecords.get(name);
    if (known !== null) return known;
    const block = new BlockRecord(name);
    block.handle = this.take();
    block.blockEntity.handle = this.take();
    block.blockEnd.handle = this.take();
    this.document.blockRecords.add(block);
    for (const entity of entities) this.put(block, entity);
    return block;
  }

  /** The entity in its block, numbered, on layer 0 and in the Standard text style when it has none. */
  put(block: BlockRecord, entity: Entity): void {
    entity.handle = this.take();
    entity.owner = block;
    entity.layer = this.zero;
    const style = this.style();
    const styled = entity as unknown as { style?: TextStyle | null };
    if ('style' in entity && styled.style === null && style !== null) styled.style = style;
    block.entities.push(entity);
  }

  private style(): TextStyle | null {
    return this.document.textStyles.get('Standard');
  }

  /**
   * The title block: the strip's frame, a label and an attribute per row. The attributes that Mercator knows (scale, date, coordinate
   * system, sheet number) carry their field (D11), so they fill themselves in when a sheet is made.
   */
  titleBlock(spec: PlainSpec, text: (key: string) => string, stripHeight: number): BlockRecord {
    const known = this.document.blockRecords.get(titleBlockName(spec));
    if (known !== null) return known;
    const { titleWidth, rowHeight, labelHeight, valueHeight } = spec;
    const shapes: AnnotEntity[] = [{ kind: 'polyline', points: [[0, 0, 0], [titleWidth, 0, 0], [titleWidth, stripHeight, 0], [0, stripHeight, 0]], closed: true, part: 'title-frame' }];
    TITLE_ROWS.forEach((row, i) => {
      const top = stripHeight - i * rowHeight;
      if (i > 0) shapes.push({ kind: 'line', a: [0, top, 0], b: [titleWidth, top, 0], part: 'title-row' });
      shapes.push({ kind: 'text', value: text(row.key), at: [2, top - 1 - labelHeight, 0], height: labelHeight, rotation: 0, horizontal: 'left', vertical: 'baseline', part: 'title-label' });
    });
    shapes.push({ kind: 'line', a: [0, stripHeight - TITLE_ROWS.length * rowHeight, 0], b: [titleWidth, stripHeight - TITLE_ROWS.length * rowHeight, 0], part: 'title-row' });
    const block = this.block(titleBlockName(spec), shapes);
    TITLE_ROWS.forEach((row, i) => {
      const definition = defineAttribute(
        attributeSpec({ tag: row.tag, prompt: text(row.key), value: '', height: valueHeight, at: [2, stripHeight - (i + 1) * rowHeight + 2], style: this.style()?.name ?? null }),
        (name) => this.document.textStyles.get(name),
      );
      // The field is written with the application id registered in the document, so that it is stored.
      if (row.field !== null) setKeyValues(this.document, definition, FIELD_APP, { kind: row.field, format: null });
      this.put(block, definition);
    });
    return block;
  }

  /** The attributes an insert of the title block has, empty, numbered, and closed by their SEQEND. */
  attributes(insert: Insert): void {
    fillNewInsert(insert, (name) => this.document.textStyles.get(name));
    for (const attribute of insert.attributes) {
      attribute.handle = this.take();
      attribute.owner = insert;
      attribute.layer = this.zero;
    }
    if (insert.seqend === null) insert.seqend = new Seqend();
    insert.seqend.handle = this.take();
    insert.seqend.layer = this.zero;
    insert.seqend.owner = insert;
  }
}
