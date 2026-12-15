import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BlockRecord,
  PaperMargin,
  PartialDocument,
  PlotRotation,
  SheetViewports,
  Viewport,
  XY,
  addPaperLayout,
  addViewport,
  numberedObject,
  readDxf,
  toRecords,
  travelsWith,
  withSheetViewports,
  type CadObject,
  type RecordObject,
} from './index';

// A sheet's viewports read apart from their sheet (a cell at a time, a bucket at a time, or detached to be measured) have id 0, so the
// paper's own counted as a view: the export (annotation PRD D40), the plot (D44) and a save's measure (D45). `SheetViewports` puts them
// in their sheet's list, in their places, while they are used.

const isLayout = (name: string) => /^\*(model|paper)_space/i.test(name);

/** A landscape A3 sheet as Mercator writes one (the paper upright and a quarter turn), with two views, split as the server holds it. */
function sheetApart() {
  const document = readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
  const layout = addPaperLayout(document, 'Invented Sheet', 'ISO_A3_(297.00_x_420.00_MM)', 297, 420, PlotRotation.Degrees90, new PaperMargin(), 1, 1, '')!;
  addViewport(document, layout, new XY(100, 100), 80, 60, new XY(0, 0), 50);
  addViewport(document, layout, new XY(300, 100), 80, 60, new XY(500, 0), 50);
  for (const entity of layout.associatedBlock!.entities) if (entity.handle === 0) numberedObject(document, entity);
  const handles = layout.associatedBlock!.entities.filter((entity) => entity instanceof Viewport).map((entity) => entity.handle);
  const stored = toRecords(document);
  const records = new Map([...stored.records].map(([key, record]) => [key, JSON.parse(JSON.stringify(record)) as RecordObject]));
  const layouts = new Set(document.blockRecords.entries().filter((r: BlockRecord) => isLayout(r.name)).map((r: BlockRecord) => r.handle.toString(16).toUpperCase()));
  const head = new Map<string, RecordObject>();
  const blocks: [string, RecordObject][] = [];
  const sheet: [string, RecordObject][] = [];
  const sheetKey = layout.associatedBlock!.handle.toString(16).toUpperCase();
  for (const [key, record] of records) {
    const entity = travelsWith(records, key);
    if (entity === null) {
      head.set(key, record);
      continue;
    }
    const owner = (records.get(entity)!['owner'] as { $h: string }).$h;
    if (owner === sheetKey) sheet.push([key, record]);
    else if (!layouts.has(owner)) blocks.push([key, record]);
  }
  const partial = PartialDocument.open({ schema: stored.schema, document: stored.document, records: head });
  partial.load(blocks);
  return { partial, sheet, handles, records };
}

const viewportsAmong = (objects: readonly CadObject[]): Viewport[] => objects.filter((object): object is Viewport => object instanceof Viewport).sort((a, b) => a.handle - b.handle);

describe("a sheet's viewports read apart from their sheet", () => {
  it('have their ids, and the paper is its own, while they are in their places; the list is put back after', () => {
    const { partial, sheet, handles } = sheetApart();
    expect(handles).toHaveLength(3);
    const objects = partial.detached(sheet);
    const viewports = viewportsAmong(objects);
    // Detached, outside the list: what the plot, the measure and the export saw.
    expect(viewports.map((viewport) => [viewport.id(), viewport.representsPaper()])).toEqual([[0, false], [0, false], [0, false]]);

    const found = new SheetViewports();
    found.noteAll(sheet);
    expect(found.size).toBe(3);
    const owner = viewports[0].owner as BlockRecord;
    const before = owner.entities;
    const seen = withSheetViewports(objects, found, () => viewports.map((viewport) => [viewport.id(), viewport.representsPaper()]));
    expect(seen).toEqual([[1, true], [2, false], [3, false]]);
    expect(owner.entities).toBe(before);
  });

  it('count the others as stand-ins: a view alone is not taken for the paper', () => {
    const { partial, sheet, handles, records } = sheetApart();
    const second = handles[2].toString(16).toUpperCase();
    const own = sheet.filter(([key]) => travelsWith(records, key) === second);
    const [view] = viewportsAmong(partial.detached(own));
    const found = new SheetViewports();
    found.noteAll(sheet);
    expect(withSheetViewports([view], found, () => [view.id(), view.representsPaper()])).toEqual([3, false]);
    // Without the sheet's other viewports, the view alone is the first: the mistake the stand-ins prevent.
    const alone = new SheetViewports();
    alone.noteAll(own);
    expect(withSheetViewports([view], alone, () => view.representsPaper())).toBe(true);
  });

  it('change nothing where there is no viewport, or nothing noted', () => {
    const { partial, sheet } = sheetApart();
    const objects = partial.detached(sheet);
    expect(withSheetViewports(objects, null, () => viewportsAmong(objects).map((viewport) => viewport.id()))).toEqual([0, 0, 0]);
    expect(withSheetViewports(objects, new SheetViewports(), () => viewportsAmong(objects).map((viewport) => viewport.id()))).toEqual([0, 0, 0]);
    expect(withSheetViewports([], null, () => 'ran')).toBe('ran');
  });
});
