import {
  BlockRecord, Insert, Line, LwPolyline, LwPolylineVertex, Seqend, TextEntity, XY, XYZ, type CadDocument, type Command, type Entity, type Layout,
} from '@mintplayer/mercator-cad';
import { FIELD_APP, type FieldKind } from './attribute-fields';
import { attributeSpec, defineAttribute, fillNewInsert } from './attributes';
import { editDocument, setKeyValues, type PlanRefusal } from './document-edit';
import { newSheetPlan, pageSetup, pageSetupOf, pageSetupPlan, paperSides, paperSpec, renameSheetPlan, sheetByName, sheetsOf, type PageSetup } from './sheet-plans';

// A PCB design's schematic sheets (docs/mercator_pcb_PRD.md §5.5 C2, S2): each is a paper-space layout in landscape, drawn on at 1:1 in
// mm, with a frame round the printable area and a title block in its lower right corner. The title block is one block with attributes,
// made once per design; the date and the sheet number fill themselves in (annotation PRD D11), the rest the user types (ATTEDIT).

/** The sizes a schematic sheet offers, as `paperSpec` names them. */
export const SCHEMATIC_SIZES: readonly string[] = ['A4', 'A3', 'A2'];

/** A sheet's margin, in mm on the paper. */
export const SCHEMATIC_MARGIN = 10;

/** The page setup of a schematic sheet of `size`: landscape, the margins all round. */
export const schematicSetup = (size = 'A4'): PageSetup =>
  pageSetup({ paper: paperSpec({ size, length: null, landscape: true }), margins: { left: SCHEMATIC_MARGIN, bottom: SCHEMATIC_MARGIN, right: SCHEMATIC_MARGIN, top: SCHEMATIC_MARGIN } });

/** The title block's name in a design. */
export const SCHEMATIC_TITLE_BLOCK = 'PCB title block';

/** The title block's fields, top to bottom: the tag, the label's translation key and the field that fills it in. */
export const SCHEMATIC_TITLE_ROWS: readonly { readonly tag: string; readonly key: string; readonly field: FieldKind | null }[] = [
  { tag: 'TITLE', key: 'app.pcbTitleBlockTitle', field: null },
  { tag: 'COMPANY', key: 'app.pcbTitleBlockCompany', field: null },
  { tag: 'REVISION', key: 'app.pcbTitleBlockRevision', field: null },
  { tag: 'DATE', key: 'app.pcbTitleBlockDate', field: 'date' },
  { tag: 'SHEETNUMBER', key: 'app.pcbTitleBlockSheet', field: 'sheetNumber' },
  { tag: 'DRAWNBY', key: 'app.pcbTitleBlockDrawnBy', field: null },
];

const TITLE_WIDTH = 90;
const ROW_HEIGHT = 7;
const LABEL_HEIGHT = 1.8;
const VALUE_HEIGHT = 3;

/** Whether the document is a PCB design, whose sheets are schematic sheets. */
export const isPcbDesign = (document: CadDocument): boolean => document.header.pcb?.kind === 'Design';

const take = (document: CadDocument): number => {
  const handle = document.header.handleSeed;
  document.header.handleSeed = handle + 1;
  return handle;
};

function put(document: CadDocument, block: BlockRecord, entity: Entity): void {
  entity.handle = take(document);
  entity.owner = block;
  entity.layer = document.layers.get('0');
  const style = document.textStyles.get('Standard');
  const styled = entity as unknown as { style?: unknown };
  if ('style' in entity && styled.style === null && style !== null) styled.style = style;
  block.entities.push(entity);
}

const rectangle = (left: number, bottom: number, right: number, top: number): LwPolyline => {
  const frame = new LwPolyline();
  frame.vertices = [[left, bottom], [right, bottom], [right, top], [left, top]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
  frame.isClosed = true;
  return frame;
};

/** The design's title block, made the first time with the labels `text` gives (the user's language when the design was made). */
function titleBlock(document: CadDocument, text: (key: string) => string): BlockRecord {
  const known = document.blockRecords.get(SCHEMATIC_TITLE_BLOCK);
  if (known !== null) return known;
  const block = new BlockRecord(SCHEMATIC_TITLE_BLOCK);
  block.handle = take(document);
  block.blockEntity.handle = take(document);
  block.blockEnd.handle = take(document);
  document.blockRecords.add(block);
  const height = SCHEMATIC_TITLE_ROWS.length * ROW_HEIGHT;
  put(document, block, rectangle(0, 0, TITLE_WIDTH, height));
  SCHEMATIC_TITLE_ROWS.forEach((row, i) => {
    const top = height - i * ROW_HEIGHT;
    if (i > 0) put(document, block, Object.assign(new Line(), { startPoint: new XYZ(0, top, 0), endPoint: new XYZ(TITLE_WIDTH, top, 0) }));
    const label = new TextEntity();
    label.value = text(row.key);
    label.height = LABEL_HEIGHT;
    label.insertPoint = new XYZ(1.5, top - 0.8 - LABEL_HEIGHT, 0);
    put(document, block, label);
    const style = document.textStyles.get('Standard');
    const definition = defineAttribute(
      attributeSpec({ tag: row.tag, prompt: text(row.key), value: '', height: VALUE_HEIGHT, at: [TITLE_WIDTH / 3, top - ROW_HEIGHT + 1.5], style: style?.name ?? null }),
      (name) => document.textStyles.get(name),
    );
    if (row.field !== null) setKeyValues(document, definition, FIELD_APP, { kind: row.field, format: null });
    put(document, block, definition);
  });
  return block;
}

/**
 * Puts a schematic sheet's frame and title block on `layout`'s paper: the frame round the printable area (the paper space's origin is
 * its lower left corner), the title block in its lower right corner with its attributes, empty for the fields to fill in.
 */
export function addSchematicFrame(document: CadDocument, layout: Layout, text: (key: string) => string = (key) => key): void {
  const paper = layout.associatedBlock;
  if (paper === null) return;
  const setup = pageSetupOf(layout);
  const sides = paperSides(setup.paper);
  if (sides === null) return;
  const { left, bottom, right, top } = setup.margins;
  const [seenWidth, seenHeight] = setup.paper.landscape ? [Math.max(...sides), Math.min(...sides)] : [Math.min(...sides), Math.max(...sides)];
  const width = seenWidth - left - right;
  const height = seenHeight - bottom - top;
  put(document, paper, rectangle(0, 0, width, height));
  const insert = new Insert();
  insert.block = titleBlock(document, text);
  insert.insertPoint = new XYZ(width - TITLE_WIDTH, 0, 0);
  put(document, paper, insert);
  fillNewInsert(insert, (name) => document.textStyles.get(name));
  for (const attribute of insert.attributes) {
    attribute.handle = take(document);
    attribute.owner = insert;
    attribute.layer = insert.layer;
  }
  if (insert.seqend === null) insert.seqend = new Seqend();
  insert.seqend.handle = take(document);
  insert.seqend.layer = insert.layer;
  insert.seqend.owner = insert;
}

/**
 * A new design's first sheet (§5.5 C2): the template's paper layout is renamed `name` and becomes a schematic sheet of `setup`, with its
 * frame and title block; a template without one gets a new one. On a template in memory, before it is stored: the plans' commands are
 * not kept.
 */
export function firstSchematicSheet(document: CadDocument, name: string, setup = schematicSetup(), text: (key: string) => string = (key) => key): Layout | null {
  const [first] = sheetsOf(document);
  if (first === undefined) newSheetPlan(document, name, setup);
  else {
    if (first.name !== name) renameSheetPlan(document, first.name, name);
    pageSetupPlan(document, name, setup);
  }
  const layout = sheetByName(document, name);
  if (layout !== null) addSchematicFrame(document, layout, text);
  return layout;
}

/** NEWSHEET in a PCB design: a schematic sheet of the page setup asked, with its frame and title block, as one command. */
export function newSchematicSheetPlan(document: CadDocument, name: string, setup: PageSetup, text: (key: string) => string = (key) => key): Command | PlanRefusal {
  return editDocument('NewSheet', document, () => {
    const made = newSheetPlan(document, name, setup);
    if ('refused' in made) return made;
    const layout = sheetByName(document, name);
    if (layout === null) return { refused: 'unknown' };
    addSchematicFrame(document, layout, text);
    return null;
  });
}
