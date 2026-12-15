import { BlockRecord, CadDictionary, Color, SortEntitiesTable, Viewport, type Entity, type RecordObject } from '@mintplayer/mercator-cad';
import { documentSource } from '@mintplayer/mercator-plot';
import { describe, expect, it } from 'vitest';
import { invented, line, paperLayout, polyline, viewport, type Invented } from '../../../../../../../../../libs/mercator/plot/src/testing/invented';
import { addDrawOrder } from '../../../../../../../../../libs/mercator/cad/src/testing/draworder';
import { giveHandles, hostOf } from './plot-test-kit';
import { openForPlot, type PlotHost } from './plot-source';

// The plot draws in the drawing's order across cells (annotation PRD D13): what comes out of the cells is what documentSource gives from
// memory. The invented drawings have coloured lines and closed shapes (the stand-ins of fills) in many cells.

function drawing(count: number): Invented {
  const d = invented();
  for (let i = 0; i < count; i++) {
    const shape = i % 3 === 0 ? polyline([[i, 0], [i + 5, 0], [i + 5, 5], [i, 5]], true) : line(i, 0, i, 40);
    shape.color = Color.fromIndex(1 + (i % 6));
    d.add(shape);
  }
  return d;
}

const handlesOf = (entities: readonly Entity[]): number[] => entities.map((entity) => entity.handle);

async function fromMemory(d: Invented): Promise<number[]> {
  const found: Entity[] = [];
  for await (const entity of documentSource(d.document).entities(d.model)) found.push(entity);
  return handlesOf(found);
}

async function fromCells(host: PlotHost, bucket?: number, window?: readonly [number, number, number, number]): Promise<number[]> {
  const opened = openForPlot(host, bucket);
  const model = opened.document.blockRecords.entries().find((r) => /^\*model_space$/i.test(r.name))!;
  const found: Entity[] = [];
  for await (const entity of opened.source().entities(model, undefined, window)) found.push(entity);
  return handlesOf(found);
}

describe('the draw order across cells', () => {
  it('keeps the list order when the drawing has no draw order table, in one bucket and in many', async () => {
    const d = drawing(40);
    const host = hostOf(d, 6);
    const expected = await fromMemory(d);
    expect(await fromCells(host)).toEqual(expected);
    expect(await fromCells(hostOf(d, 6), 7)).toEqual(expected);
  });

  it('follows a saved draw order that puts later cells behind earlier ones', async () => {
    const d = drawing(40);
    const other = new BlockRecord('Other');
    d.document.blockRecords.add(other);
    d.add(line(0, 0, 1, 1), other);
    giveHandles(d.document);
    expect(addDrawOrder(d.document, true)).not.toBeNull();
    const expected = await fromMemory(d);
    // The whole drawing reversed: the last cell is drawn first. A plot cell by cell would give the list order.
    expect(expected[0]).toBe(d.model.entities[d.model.entities.length - 1].handle);
    expect(await fromCells(hostOf(d, 6))).toEqual(expected);
    expect(await fromCells(hostOf(d, 6), 5)).toEqual(expected);
  });

  it('counts a draw order that is not saved yet, and an entity the session changed', async () => {
    const d = drawing(30);
    const host = hostOf(d, 6);
    const expected = await fromMemory(d);
    // DRAWORDER to the back of the last entity: its record is in the edit layer with a place before every other.
    const last = expected[expected.length - 1].toString(16).toUpperCase();
    let record: RecordObject | undefined;
    const edited: PlotHost = {
      ...host,
      cell: async (name) => {
        const records = await host.cell(name);
        for (const [handle, found] of records) if (handle === last) record = found;
        return records.filter(([handle]) => handle !== last);
      },
      unsaved: () => [[last, { ...record!, $k: -5 }]],
    };
    for (const name of [...host.layouts().values()].flat()) await host.cell(name);
    const moved = [expected[expected.length - 1], ...expected.slice(0, -1)];
    expect(await fromCells(edited)).toEqual(moved);
    expect(await fromCells(edited, 4)).toEqual(moved);
  });

  it('puts an entity the session made after every other', async () => {
    const d = drawing(12);
    const host = hostOf(d, 5, true);
    expect(await fromCells(host)).toEqual(await fromMemory(d));
    expect(await fromCells(host, 3)).toEqual(await fromMemory(d));
  });

  it('reads each cell once more than before in one bucket, and only the cells of a bucket after that', async () => {
    const d = drawing(60);
    const host = hostOf(d, 6);
    await fromCells(host);
    // The light pass and the one bucket.
    expect(host.opened).toHaveLength(20);
    const small = hostOf(d, 6);
    await fromCells(small, 12);
    // The light pass (10 cells) and, per bucket of 12 entities in cell order, two cells.
    expect(small.opened).toHaveLength(10 + 5 * 2);
  });

  it('counts DRAWORDER in a block with a draw order table: the moved entity takes a new sorter', async () => {
    const d = drawing(30);
    const other = new BlockRecord('Other');
    d.document.blockRecords.add(other);
    d.add(line(0, 0, 1, 1), other);
    giveHandles(d.document);
    d.document.header.handleSeed = 1000;
    addDrawOrder(d.document, false);
    const host = hostOf(d, 6);
    const expected = await fromMemory(d);
    // The first drawn entity is brought to the front: the fresh key 5000000 stands above every sort handle, and it takes the last place.
    const first = expected[0].toString(16).toUpperCase();
    let record: RecordObject | undefined;
    const edited: PlotHost = {
      ...host,
      cell: async (name) => {
        const records = await host.cell(name);
        for (const [handle, found] of records) if (handle === first) record = found;
        return records.filter(([handle]) => handle !== first);
      },
      unsaved: () => [[first, { ...record!, $k: 99, $d: [1e9, 5000000] }]],
    };
    for (const name of [...host.layouts().values()].flat()) await host.cell(name);
    expect(await fromCells(edited)).toEqual([...expected.slice(1), expected[0]]);
    expect(await fromCells(edited, 4)).toEqual([...expected.slice(1), expected[0]]);
  });

  it('reads only the cells that meet a window, in the same relative order, and makes the light pass once', async () => {
    const d = drawing(60);
    const host = hostOf(d, 6);
    const boxes: PlotHost = {
      ...host,
      cellBox: (name) => {
        const place = Number(name.split(':')[2]);
        return [place * 6, 0, place * 6 + 5 + 5, 40];
      },
    };
    const expected = await fromMemory(d);
    // x from 12 to 20 meets the boxes of the cells 1 to 3 (x 6 to 28), not the cell 0 (up to x = 10).
    const wanted = new Set(expected.filter((_, i) => Math.floor(i / 6) >= 1 && Math.floor(i / 6) <= 3));
    const opened = openForPlot(boxes);
    const model = opened.document.blockRecords.entries().find((r) => /^\*model_space$/i.test(r.name))!;
    const source = opened.source();
    const seen: number[] = [];
    for await (const entity of source.entities(model, undefined, [12, -1, 20, 50])) seen.push(entity.handle);
    expect(seen).toEqual(expected.filter((h) => wanted.has(h)));
    // 10 cells for the light pass, 3 for the window.
    expect(host.opened).toHaveLength(13);
    for await (const _ of source.entities(model, undefined, [12, -1, 20, 50])) void _;
    expect(host.opened).toHaveLength(16);
  });

  it("gives a sheet's viewports their ids, so the paper's own is known, in buckets of one and after the stream (annotation PRD D44)", async () => {
    const d = drawing(2);
    const { layout, block } = paperLayout(d, 'Sheet 1', 297, 420);
    const layouts = new CadDictionary();
    layouts.add('Sheet 1', layout);
    const root = new CadDictionary();
    root.add('ACAD_LAYOUT', layouts);
    d.document.rootDictionary = root;
    // As Mercator writes a sheet: the paper's own viewport first, as high as the paper stood upright, then two views.
    viewport(d, block, [0, 0, 297, 420], [148.5, 210], 1);
    d.add(line(0, 0, 10, 0), block);
    viewport(d, block, [20, 20, 120, 90], [30, 25], 1);
    viewport(d, block, [150, 20, 250, 90], [30, 25], 2);
    const opened = openForPlot(hostOf(d, 1), 1);
    const sheet = opened.document.blockRecords.entries().find((r) => r.name === block.name)!;
    const before = sheet.entities;
    const seen: [number, boolean][] = [];
    for await (const entity of opened.source().entities(sheet)) if (entity instanceof Viewport) seen.push([entity.id(), entity.representsPaper()]);
    expect(seen).toEqual([[1, true], [2, false], [3, false]]);
    expect(sheet.entities).toBe(before);
  });

  it('keeps a block definition in its own sorter order', async () => {
    const d = drawing(3);
    const block = new BlockRecord('Marker');
    d.document.blockRecords.add(block);
    const first = d.add(line(0, 0, 1, 0), block);
    const second = d.add(line(0, 1, 1, 1), block);
    giveHandles(d.document);
    const dictionary = new CadDictionary();
    dictionary.handle = 900;
    dictionary.owner = block;
    block.xDictionary = dictionary;
    const table = new SortEntitiesTable();
    table.handle = 901;
    table.blockOwner = block;
    dictionary.add('ACAD_SORTENTS', table);
    table.add(first, 2000);
    table.add(second, 1000);
    const found: Entity[] = [];
    for await (const entity of documentSource(d.document).entities(block)) found.push(entity);
    expect(handlesOf(found)).toEqual([second.handle, first.handle]);
  });
});
