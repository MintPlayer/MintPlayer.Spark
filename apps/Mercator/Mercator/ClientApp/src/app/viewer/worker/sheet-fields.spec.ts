import { Insert, readDxf, toRecords, travelsWith, type Command, type Operation } from '@mintplayer/mercator-cad';
import { changeViewPlan, keyOf, sheetByName, viewsOf } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { newDrawingBytes } from '../../repo-files-test-kit';
import { surveyHostOver, type SurveyHost } from '../points/survey-host.testing';
import { addPlainTemplates, PLAIN_SCALE, PLAIN_SPECS } from '../sheets/templates/plain-templates';
import { annotationModify } from './annotation-modify';
import { copy, must, sheetRequest } from './annotations/sheet-test-kit';
import { viewFollowersInCommand } from './annotations/worker-glue';
import { sheetFieldsCommand, sheetPlaces } from './sheet-fields';

// The fields of a sheet's title block after the sheet was made (annotation PRD D11, D42, D43): its scale is the sheet's first view's, and its
// date is the day the sheet was made. The sheet is Mercator's own plain A4 template, whose view is at 1:500; nothing here is a real plan.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/**
 * A drawing with the plain templates as its sheets, and the worker's host over it, with the A4 sheet known as a layout. Its title block is in
 * the session's edits, as a sheet just made has it: the worker looks for title blocks in the cells and there.
 */
async function plainSheet(): Promise<{ host: SurveyHost; owner: string; sheet: string; view: string }> {
  const document = readDxf(newDrawingBytes()).document;
  addPlainTemplates(document, (key) => key);
  const layout = sheetByName(document, PLAIN_SPECS[0].name)!;
  const owner = hex(layout.associatedBlock!.handle);
  const { host } = surveyHostOver(document);
  host.view.layoutOwners.push(owner);
  const insert = layout.associatedBlock!.entities.find((entity): entity is Insert => entity instanceof Insert && entity.attributes.length > 0)!;
  const records = toRecords(document).records;
  const operations: Operation[] = [...records]
    .filter(([handle]) => travelsWith(records, handle) === hex(insert.handle))
    .map(([handle, record]) => ({ op: 'put', handle, record }));
  await host.applyEdit(operations, [owner], 0);
  return { host, owner, sheet: layout.name, view: keyOf(viewsOf(layout)[0]) };
}

/** The attributes of the title block on the sheet, by tag, as the drawing holds them now. */
function titleBlock(host: SurveyHost, owner: string): Record<string, string> {
  const paper = host.view.builder.entities([]).document.blockRecords.entries().find((block) => hex(block.handle) === owner)!;
  const insert = paper.entities.find((entity): entity is Insert => entity instanceof Insert && entity.attributes.length > 0)!;
  return Object.fromEntries(insert.attributes.map((attribute) => [attribute.tagName, attribute.value]));
}

/** Applies a command as the worker does: recorded, so it is one undo step. */
async function applied(host: SurveyHost, owner: string, command: Command): Promise<void> {
  await host.applyEdit(host.recorded(command).operations, [owner], 0);
}

describe('the fields of a title block on a sheet', () => {
  it('take the scale of the sheet\'s view when its scale changes, in the same command, which one undo takes back (D42)', async () => {
    const { host, owner, sheet, view } = await plainSheet();
    await applied(host, owner, await sheetFieldsCommand(host, 'New sheet', new Map([[owner, { number: 1, name: sheet, count: 1, scale: PLAIN_SCALE }]])));
    expect(titleBlock(host, owner)['SCALE']).toBe('1:500');

    const change = must(changeViewPlan(copy(host.view.builder.entities([]).document), sheet, view, { kind: 'scale', scale: 250 }));
    const whole = await viewFollowersInCommand(host as never, owner, change);
    await applied(host, owner, whole);
    expect(titleBlock(host, owner)['SCALE']).toBe('1:250');

    host.view.builder.apply(host.applied.at(-1)!.inverses);
    expect(titleBlock(host, owner)['SCALE']).toBe('1:500');
  });

  it('take the scale of the sheet\'s view from UPDATEFIELD, not the drawing\'s, and the other fields from the page (D42)', async () => {
    const { host, owner } = await plainSheet();
    // The page knows the drawing's scale, 1:1000; the sheet's view is at 1:500.
    const context = { scale: 1000, date: new Date(2026, 11, 15), coordinateSystem: 'EPSG:31370', sheetNumber: 2, sheetName: 'Plan', drawingName: null, sheetCount: 3 };
    await annotationModify(host as never, sheetRequest('updatefield', owner), { kind: 'attribute', op: { op: 'updateFields', context } });
    const fields = titleBlock(host, owner);
    expect(fields['SCALE']).toBe('1:500');
    expect(fields['DATE']).toBe('15/12/2026');
    expect(fields['COORDINATESYSTEM']).toBe('Lambert 72 (EPSG:31370)');
    expect(fields['SHEETNUMBER']).toBe('2');
  });

  it('keep the date the sheet was made when the sheets change afterwards, and take their new numbers (D43)', async () => {
    const { host, owner, sheet } = await plainSheet();
    await applied(host, owner, await sheetFieldsCommand(host, 'New sheet', new Map([[owner, { number: 9, name: sheet, count: 9, scale: PLAIN_SCALE, date: new Date(2026, 11, 1) }]])));
    expect(titleBlock(host, owner)['DATE']).toBe('01/12/2026');
    expect(titleBlock(host, owner)['SHEETNUMBER']).toBe('9');

    // Another sheet renamed, moved or deleted: every sheet's number, name and count are written again, from the sheets as they are.
    const places = sheetPlaces(host.view.builder.entities([]).document);
    await applied(host, owner, await sheetFieldsCommand(host, 'Rename sheet', places));
    expect(titleBlock(host, owner)['DATE']).toBe('01/12/2026');
    expect(titleBlock(host, owner)['SHEETNUMBER']).toBe(String(places.get(owner)!.number));
  });
});
