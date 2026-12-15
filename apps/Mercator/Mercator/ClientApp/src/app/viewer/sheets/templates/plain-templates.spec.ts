import { fromRecords, Insert, LwPolyline, NORTH_TABLE, readDxf, readKeyValues, TABLE_ID, toRecords, type CadDocument, type Command } from '@mintplayer/mercator-cad';
import { sheetOf } from '@mintplayer/mercator-render';
import {
  attributeDefinitionsOf,
  fieldOf,
  fieldValues,
  isRefusal,
  keyOf,
  pageSetupOf,
  sheetByName,
  sheetFromTemplatePlan,
  sheetScaleOf,
  sheetTemplateOf,
  tableOptionsFromXData,
  TABLE_OPTIONS_KEY,
  viewsOf,
  type SheetTemplate,
} from '@mintplayer/mercator-snap';
import { ANNOT_APP } from '@mintplayer/mercator-annotate';
import { describe, expect, it } from 'vitest';
import { addPlainTemplates, isPlainTemplate, LONG_LENGTH, PLAIN_SPECS, plainTitle, TITLE_ROWS, titleBlockName } from './plain-templates';
import { pastePayloadRecords, templateListings, templatePicture } from './template-graft';
import { newDrawingBytes } from '../../../repo-files-test-kit';

// Mercator's own plain sheet templates (annotation PRD D24, D11): each is listed with the starter, and a sheet made from it at 1:250 has its
// view at 1:250, a title block whose scale field says 1:250, and a north arrow that follows its view.

const fresh = (): CadDocument => readDxf(newDrawingBytes()).document;

/** A plan's result, or the test fails with its refusal: what is left of the result once a refusal is taken out. */
const must = <T>(result: T): Exclude<T, { readonly refused: string }> => {
  if (isRefusal(result)) throw new Error(`refused: ${result.refused}`);
  return result as Exclude<T, { readonly refused: string }>;
};

function stored(before: CadDocument, command: Command): CadDocument {
  const records = toRecords(before);
  for (const op of command.operations) {
    if (op.op === 'put') records.records.set(op.handle, op.record);
    else if (op.op === 'remove') records.records.delete(op.handle);
  }
  return fromRecords(records);
}

/** The starter as the browser reads it: the new-drawing template with the plain templates added; the labels in "brackets", to show they are translated. */
const starter = (): CadDocument => {
  const document = fresh();
  addPlainTemplates(document, (key) => `[${key}]`);
  return document;
};

const listing = (document: CadDocument) => templateListings(document, { key: 'starter', name: 'Starter', starter: true });

/** What `sheetModify`'s 'fromTemplate' does, on records: the sheet with its view, then the payload pasted into its paper. */
function sheetMadeFrom(template: SheetTemplate, name: string, scale: number | null): CadDocument {
  const target = fresh();
  const plan = must(sheetFromTemplatePlan(target, template, name, scale));
  let document = stored(target, plan);
  const paper = sheetByName(document, name)!.associatedBlock!;
  document = stored(document, pastePayloadRecords(document, template.payload!, keyOf(paper), name));
  return document;
}

describe('the plain templates of the starter (D24)', () => {
  it('lists A4, A3, A1 and a long one, with their paper, one view and a title block', () => {
    const listed = listing(starter());
    expect(listed.map((one) => one.name)).toEqual(PLAIN_SPECS.map((spec) => spec.name));
    expect(listed.map((one) => [one.paper, one.size])).toEqual([
      ['A4', [297, 210]],
      ['A3', [420, 297]],
      ['A1', [841, 594]],
      // The long one is A1 high; its paper is a free size by its name, so it has no A size to say.
      ['', [LONG_LENGTH, 594]],
    ]);
    for (const one of listed) {
      expect(one.starter).toBe(true);
      expect(one.views).toHaveLength(1);
      expect(one.titleBlock).not.toBeNull();
      expect(templatePicture(one).rects.map((rect) => rect.kind)).toEqual(['paper', 'view', 'title']);
    }
  });

  it('is made once: reading the starter again adds nothing', () => {
    const document = starter();
    const before = toRecords(document).records.size;
    addPlainTemplates(document, (key) => key);
    expect(toRecords(document).records.size).toBe(before);
  });

  it('survives the records the browser stores and reads, with the empty Layout1 of a new drawing not among the templates', () => {
    const again = fromRecords(toRecords(starter()));
    expect(listing(again).map((one) => one.name)).toEqual(PLAIN_SPECS.map((spec) => spec.name));
  });

  it('names its sheets in the user\'s language for the list, and leaves another sheet\'s name as it is', () => {
    expect(isPlainTemplate('Plain A4')).toBe(true);
    expect(isPlainTemplate('My plan')).toBe(false);
    expect(plainTitle('Plain A4', (key) => `<${key}>`)).toBe('<app.plainA4>');
    expect(plainTitle('My plan', (key) => `<${key}>`)).toBe('My plan');
  });

  it('puts the long one on an A1-high sheet twice A1\'s length, whose paper is named as a user paper', () => {
    const layout = sheetByName(starter(), 'Plain long')!;
    expect(layout.paperSize).toBe(`User_(594.00_x_${LONG_LENGTH.toFixed(2)}_MM)`);
    expect(pageSetupOf(layout).paper.size).toBeNull();
  });
});

describe.each(PLAIN_SPECS.map((spec) => [spec.name] as const))('a sheet made from the plain template %s at 1:250', (name) => {
  const document = starter();
  const read = must(sheetTemplateOf(document, name, 'Starter', ''));
  const made = sheetMadeFrom(read, 'Plan 250', 250);
  const layout = sheetByName(made, 'Plan 250')!;
  const paper = layout.associatedBlock!;

  it('has the template\'s paper and margins, and one view at 1:250', () => {
    expect(pageSetupOf(layout).paper).toMatchObject({ landscape: true });
    expect(layout.paperSize).toBe(sheetByName(document, name)!.paperSize);
    expect(pageSetupOf(layout).margins).toEqual({ left: 10, bottom: 10, right: 10, top: 10 });
    expect(viewsOf(layout)).toHaveLength(1);
    expect(read.views[0].scale).toBeCloseTo(500, 6);
    expect(sheetScaleOf(made, layout)).toBe(250);
  });

  it('has its frame on the edge of the printable area, and the title block inside it at the right', () => {
    const spec = PLAIN_SPECS.find((own) => own.name === name)!;
    const [x0, y0, x1, y1] = sheetOf(layout)!.printable;
    const frame = paper.entities.find((entity): entity is LwPolyline => entity instanceof LwPolyline)!;
    const xs = frame.vertices.map((vertex) => vertex.location.x);
    const ys = frame.vertices.map((vertex) => vertex.location.y);
    expect([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]).toEqual([x0, y0, x1, y1]);
    const block = paper.entities.find((entity): entity is Insert => entity instanceof Insert && entity.attributes.length > 0)!;
    expect([block.insertPoint.x, block.insertPoint.y]).toEqual([x1 - spec.titleWidth, y0]);
  });

  it('has a title block with the attributes of D11, empty, and the fields Mercator knows', () => {
    const inserts = paper.entities.filter((entity): entity is Insert => entity instanceof Insert && entity.attributes.length > 0);
    expect(inserts).toHaveLength(1);
    const [insert] = inserts;
    expect(insert.block!.name).toBe(titleBlockName(PLAIN_SPECS.find((spec) => spec.name === name)!));
    expect(insert.attributes.map((attribute) => attribute.tagName)).toEqual(TITLE_ROWS.map((row) => row.tag));
    expect(insert.attributes.every((attribute) => attribute.value === '')).toBe(true);
    const definitions = attributeDefinitionsOf(insert.block!);
    expect(definitions.map((definition) => fieldOf(definition)?.kind ?? null)).toEqual(TITLE_ROWS.map((row) => row.field));
    // What the worker writes after the paste: the scale of the sheet's view, the date, the coordinate system and the sheet's number.
    const values = fieldValues(
      definitions.map((definition) => ({ tag: definition.tagName, field: fieldOf(definition) })),
      { scale: sheetScaleOf(made, layout), date: new Date(2026, 11, 15), coordinateSystem: 'EPSG:31370', sheetNumber: 1, sheetName: 'Plan 250', drawingName: null, sheetCount: 1 },
    );
    expect(values.get('SCALE')).toBe('1:250');
    expect(values.get('DATE')).toBe('15/12/2026');
    // The field names the system as a surveyor reads it, with its code (annotation PRD D10).
    expect(values.get('COORDINATESYSTEM')).toBe('Lambert 72 (EPSG:31370)');
    expect(values.get('SHEETNUMBER')).toBe('1');
    // The label texts are in the block, in the language asked for (here the keys in brackets).
    expect(insert.block!.entities.some((entity) => 'value' in entity && (entity as { value: string }).value === `[${TITLE_ROWS[0].key}]`)).toBe(true);
  });

  it('has a north arrow that follows the view: the template\'s view, which a sheet made from it re-points', () => {
    const arrows = paper.entities.filter((entity): entity is Insert => entity instanceof Insert && String(readKeyValues(entity, ANNOT_APP).get(TABLE_ID) ?? '').startsWith(NORTH_TABLE));
    expect(arrows).toHaveLength(1);
    const kept = tableOptionsFromXData(String(readKeyValues(arrows[0], ANNOT_APP).get(TABLE_OPTIONS_KEY)));
    expect(kept).toMatchObject({ kind: 'north', options: { rotation: 0, form: 'arrow' } });
    // Pasted as it is, it names the template's view; `remapTemplateFollowers` gives it the new sheet's (template-follow.spec.ts).
    const followed = kept !== null && kept.kind === 'north' ? kept.followView : null;
    expect(followed).toBe(read.views[0].handle);
    expect(read.views[0].handle).toBe(keyOf(viewsOf(sheetByName(document, name)!)[0]));
    expect(String(readKeyValues(arrows[0], ANNOT_APP).get(TABLE_ID))).toBe(`${NORTH_TABLE}${followed}`);
  });

  it('has no logo and no picture', () => {
    expect(read.images ?? []).toEqual([]);
  });
});
