import { OsnapType, type Association, type DimStyle } from '@mintplayer/mercator-annotate';
import {
  ACadVersion,
  addEntitiesCommand,
  CadDocument,
  Dimension,
  DimensionAligned,
  dimensionAssociationOf,
  eraseCommand,
  fromRecords,
  Line,
  newEntitiesCommand,
  readDwg,
  readDxf,
  referenceKey,
  writeDwg,
  writeDxf,
  XYZ,
  type Command,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import type { DimensionDraft } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { fakeContext, paperStyle } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import { MODEL_SPACE, surveyHost, type SurveyHost } from '../../points/survey-host.testing';
import type { ViewRequest } from '../../view.protocol';
import { contextOf } from './apply-annotate';
import { applyDimension, followedBy, releaseShapes, type DimensionContext } from './apply-dimensions';
import { relinkCopies } from './dimension-links';
import { EDIT_LAYER, FollowIndex, scanDimensions } from './dimension-scan';

// The stored link of a dimension (annotation PRD D6): its DIMASSOC in the dimension's own records, the reactors on its shapes, and what
// happens to them when the dimension is dissociated or erased, a shape is erased, or shapes are copied with their dimensions.
// Invented drawings only.

type Modify = Extract<ViewRequest, { type: 'modify' }>;
const request = (name: string, handles: string[] = []): Modify => ({ type: 'modify', name, owner: MODEL_SPACE, entities: handles.map((handle) => ({ handle, cell: null })), current: [] }) as unknown as Modify;
const hex = (handle: number): string => handle.toString(16).toUpperCase();
const style: DimStyle = paperStyle(500);
const context = (host: SurveyHost, extra: Partial<DimensionContext> = {}): DimensionContext => ({ ...contextOf(host, fakeContext(), null), scale: 500, dimStyle: () => style, ...extra });

const draft = (length: number): DimensionDraft =>
  ({
    kind: 'aligned',
    definitionPoint: [length, 2, 0],
    textMiddlePoint: [length / 2, 2, 0],
    text: '',
    textRotation: 0,
    textUserDefined: false,
    attachment: 5,
    rotation: 0,
    extLineRotation: 0,
    firstPoint: [0, 0, 0],
    secondPoint: [length, 0, 0],
    angleVertex: [0, 0, 0],
    dimensionArc: [0, 0, 0],
    leaderLength: 0,
    featureLocation: [0, 0, 0],
    leaderEndpoint: [0, 0, 0],
    ordinateX: false,
    center: [0, 0, 0],
    flipArrow1: false,
    flipArrow2: false,
    measurement: length,
    normal: [0, 0, 1],
  }) as unknown as DimensionDraft;

async function drawLine(host: SurveyHost, length = 10): Promise<string> {
  const document = host.view.builder.entities([]).document;
  const line = new Line();
  line.endPoint = new XYZ(length, 0, 0);
  const owner = document.blockRecords.entries().find((record) => hex(record.handle) === MODEL_SPACE)!;
  const made = addEntitiesCommand('Line', [line], owner, document.layers.get('0'), host.view.seed);
  host.placeNew(MODEL_SPACE, document, [line], made.operations);
  await host.applyEdit(made.operations, [MODEL_SPACE], 0);
  return hex(line.handle);
}

const ends = (shape: string, length = 10): Association => ({
  transSpace: false,
  refs: [0, 1].map((end) => ({ osnap: OsnapType.Endpoint, shape, subPart: 0, parameter: end, point: [end * length, 0, 0] as [number, number, number], end: end as 0 | 1 })),
});

/** A line with a dimension that follows both its ends. */
async function linked(host: SurveyHost) {
  const line = await drawLine(host);
  await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft(10), style: null, association: ends(line) }] }, context(host));
  const [found] = await scanDimensions(host);
  return { line, found };
}

const reactorsOf = (host: SurveyHost, handle: string): string[] => {
  const list = host.view.builder.record(handle)?.['reactors'];
  return Array.isArray(list) ? list.map((reactor) => referenceKey(reactor) ?? '') : [];
};
const recordsOfDimension = (found: { copy: { records: [string, RecordObject][] } }) => new Map(found.copy.records);

describe('the stored link, as AutoCAD writes it', () => {
  it('makes the DIMASSOC in the dimension\'s extension dictionary, the reactors on both sides, and the shape\'s reactor', async () => {
    const host = surveyHost();
    const { line, found } = await linked(host);
    const records = recordsOfDimension(found);
    const assoc = [...records].find(([, record]) => record.$t === 'DimAssoc')!;
    const dictionary = [...records].find(([, record]) => record.$t === 'CadDictionary')!;
    expect(assoc[1]['owner']).toEqual({ $h: dictionary[0] });
    expect(dictionary[1]['owner']).toEqual({ $h: found.handle });
    expect(JSON.stringify(dictionary[1]['byName'])).toContain('ACAD_DIMASSOC');
    expect(referenceKey(records.get(found.handle)!['xDictionary'])).toBe(dictionary[0]);
    expect(referenceKey((records.get(found.handle)!['reactors'] as RecordObject[])[0])).toBe(assoc[0]);
    expect(reactorsOf(host, line)).toEqual([assoc[0]]);
    expect(found.association?.refs.filter((ref) => ref !== null)).toHaveLength(2);
  });

  it('one undo takes back the dimension, its link and the shape\'s reactor', async () => {
    const host = surveyHost();
    const { line } = await linked(host);
    host.view.builder.apply(host.applied.at(-1)!.inverses);
    expect(reactorsOf(host, line)).toEqual([]);
    expect(host.view.builder.entities([]).document.blockRecords.get('*D1')).toBeNull();
  });

  it('takes the records and the reactor away when the dimension is dissociated, and one undo brings them back', async () => {
    const host = surveyHost();
    const { line, found } = await linked(host);
    await applyDimension(host, request('Dissociate', [found.handle]), { op: 'dissociate' }, context(host));
    const [after] = await scanDimensions(host);
    expect(after.association).toBeNull();
    expect([...recordsOfDimension(after).values()].some((record) => record.$t === 'DimAssoc')).toBe(false);
    expect(reactorsOf(host, line)).toEqual([]);
    host.view.builder.apply(host.applied.at(-1)!.inverses);
    expect((await scanDimensions(host))[0].association?.refs.filter((ref) => ref !== null)).toHaveLength(2);
    expect(reactorsOf(host, line)).toHaveLength(1);
  });
});

describe('a shape or a dimension is deleted', () => {
  it('keeps the dimension of a deleted shape and lets its link go, with the shape\'s record untouched', async () => {
    const host = surveyHost();
    const { line, found } = await linked(host);
    const { command } = await followedBy(host, request('Erase'), new Set([line]), context(host));
    // The erase itself is the worker's: it takes the line away; the follow's command is joined to it.
    const erase = eraseCommand('Erase', [(await host.readShapes([{ handle: line, cell: null }], true))[0].records]);
    expect(command.operations.some((operation) => operation.handle === line)).toBe(false);
    await host.applyEdit([...erase.operations, ...command.operations], [MODEL_SPACE], 0);
    const [after] = await scanDimensions(host);
    expect(after.handle).toBe(found.handle);
    expect(after.association).toBeNull();
    expect([...recordsOfDimension(after).values()].some((record) => record.$t === 'DimAssoc')).toBe(false);
  });

  it('takes the reactors off the shapes that stay when a dimension is erased', async () => {
    const host = surveyHost();
    const { line, found } = await linked(host);
    const erase = eraseCommand('Erase', [found.copy.records]);
    const freed = await releaseShapes(host, request('Erase'), erase);
    expect(freed.operations).toHaveLength(1);
    await host.applyEdit([...erase.operations, ...freed.operations], [MODEL_SPACE], 0);
    expect(reactorsOf(host, line)).toEqual([]);
    expect(await scanDimensions(host)).toHaveLength(0);
  });
});

describe('copies made together', () => {
  /** The copies of these handles as the worker makes them: each entity's records under new handles, then `relinkCopies`, then new records. */
  async function copyOf(host: SurveyHost, handles: string[]): Promise<{ command: Command; news: Map<string, string> }> {
    const news = new Map<string, string>();
    const copies: { old: string; entity: Dimension | Line }[] = [];
    for (const handle of handles) {
      const [read] = await host.readShapes([{ handle, cell: null }], true);
      const map = new Map(read.records.map(([key]) => [key, host.view.seed.take()]));
      const entity = host.view.builder.detached(read.records, map)[0] as Dimension | Line;
      news.set(handle, hex(entity.handle));
      copies.push({ old: handle, entity });
    }
    relinkCopies(copies);
    return { command: newEntitiesCommand('Copy', copies.map((copy) => copy.entity)), news };
  }

  it('link the copy of a dimension to the copy of its line, and the original to its own', async () => {
    const host = surveyHost();
    const { line, found } = await linked(host);
    const originalAssoc = reactorsOf(host, line);
    const { command, news } = await copyOf(host, [line, found.handle]);
    await host.applyEdit(command.operations, [MODEL_SPACE], 0);
    const copy = (await scanDimensions(host)).find(({ handle }) => handle === news.get(found.handle))!;
    expect(copy.association?.refs.filter((ref) => ref !== null).map((ref) => ref!.shape)).toEqual([news.get(line), news.get(line)]);
    expect(reactorsOf(host, news.get(line)!)).toHaveLength(1);
    expect(reactorsOf(host, news.get(line)!)).not.toEqual(originalAssoc);
    expect(reactorsOf(host, line)).toEqual(originalAssoc);
    const original = (await scanDimensions(host)).find(({ handle }) => handle === found.handle)!;
    expect(original.association?.refs[0]?.shape).toBe(line);
  });

  it('leave a copied dimension on its own when its shape was not copied, and a copied shape without the original\'s reactor', async () => {
    const host = surveyHost();
    const { line, found } = await linked(host);
    const alone = await copyOf(host, [found.handle]);
    await host.applyEdit(alone.command.operations, [MODEL_SPACE], 0);
    expect((await scanDimensions(host)).find(({ handle }) => handle === alone.news.get(found.handle))?.association).toBeNull();
    const shape = await copyOf(host, [line]);
    await host.applyEdit(shape.command.operations, [MODEL_SPACE], 0);
    expect(reactorsOf(host, shape.news.get(line)!)).toEqual([]);
  });
});

describe('what the follow index costs', () => {
  const CELLS = 2000;
  const LINES = 500;
  const WITH_DIMENSIONS = 10;

  /** An invented drawing: CELLS cells of LINES records, of which WITH_DIMENSIONS hold a dimension that follows shape `S<cell>`. */
  function cellText(cell: number): string {
    const lines: string[] = [];
    for (let i = 0; i < LINES - 2; i++) lines.push(JSON.stringify([`${(cell * 1000 + i).toString(16)}`, { $t: 'Line', $k: i }]));
    if (cell % (CELLS / WITH_DIMENSIONS) === 0) {
      const dimension = (cell * 1000 + 900).toString(16);
      lines.push(JSON.stringify([dimension, { $t: 'DimensionAligned', $k: 900 }]));
      lines.push(JSON.stringify([`A${cell.toString(16)}`, { $t: 'DimAssoc', dimension: { $h: dimension }, firstPointRef: { $t: 'OsnapPointRef', osnapType: 1, main: { geometry: { $h: (cell * 1000 + 1).toString(16), $t: 'Line' }, gsMarker: 1 } } }]));
    }
    return lines.join('\n');
  }

  it('reads the lines of a few cells, not of every one, when 1,000 shapes move in a drawing of many cells', async () => {
    const index = new FollowIndex();
    let parsed = 0;
    for (let cell = 0; cell < CELLS; cell++) parsed += index.noteCellText(cell, cellText(cell));
    // Loading the cells parsed one line each of the cells that have a dimension, and no other.
    expect(parsed).toBe(WITH_DIMENSIONS);

    // 1,000 moved shapes, of which 10 are followed (one in each cell with a dimension).
    const moved = new Set<string>();
    for (let i = 0; i < 1000; i++) moved.add((((i * 2) % CELLS) * 1000 + 1).toString(16));
    const cells = index.cellsToScan(moved, CELLS);
    expect(cells.size).toBe(WITH_DIMENSIONS);

    let read = 0;
    let linesRead = 0;
    const host = {
      view: { cells: Array.from({ length: CELLS }, (_, i) => ({ name: `c${i}` })), layoutOwners: [] as string[], builder: { document: null } },
      cellText: async (name: string) => {
        read++;
        const text = cellText(Number(name.slice(1)));
        linesRead += text.split('\n').length;
        return text;
      },
      readShapes: async () => [],
    } as unknown as SurveyHost;
    await scanDimensions(host, cells).catch(() => undefined);
    const everything = CELLS * LINES;
    // The numbers the PRD reports: cells and lines read with the index, against every one without.
    console.log(`follow index: ${read} of ${CELLS} cells read, ${linesRead} of ${everything} lines (${((100 * linesRead) / everything).toFixed(2)} %)`);
    expect(read).toBe(WITH_DIMENSIONS);
    expect(linesRead).toBe(WITH_DIMENSIONS * LINES);
  });

  it('reads a cell it has never seen, since nothing is known of it, and keeps up with commands and undo', () => {
    const index = new FollowIndex();
    index.noteCellText(0, cellText(0));
    expect(index.cellsToScan(['1'], 3)).toEqual(new Set([0, 1, 2]));
    const dimension = (0 * 1000 + 900).toString(16);
    const assoc = 'A0';
    // The command that dissociates it removes the record; its undo puts it back.
    index.noteOperations([{ op: 'remove', handle: assoc }], () => 0);
    expect(index.dependentsOf([(1).toString(16)])).toEqual([]);
    const record: RecordObject = { $t: 'DimAssoc', dimension: { $h: dimension }, firstPointRef: { main: { geometry: { $h: '1' } }, osnapType: 1 } };
    index.noteOperations([{ op: 'put', handle: assoc, record }], () => 0);
    expect(index.dependentsOf(['1'])).toEqual([dimension]);
    // A dimension of the edit layer is in no cell.
    index.noteOperations([{ op: 'put', handle: 'B', record: { ...record, dimension: { $h: 'ED' } } }], () => null);
    expect(index.cellsFor(['1'])).toContain(EDIT_LAYER);
  });
});

describe('through DXF and DWG', () => {
  /** The drawing as the worker holds it, as a document of the CAD library. */
  function exported(host: SurveyHost): CadDocument {
    const { head, blocks } = host.view.builder.currentRecords();
    return fromRecords({ ...head, records: new Map([...head.records, ...blocks]) });
  }

  const follows = (document: CadDocument) => {
    const model = document.modelSpace()!;
    const dimension = model.entities.find((entity) => entity instanceof DimensionAligned) as DimensionAligned;
    const line = model.entities.find((entity) => entity instanceof Line) as Line;
    const assoc = dimensionAssociationOf(dimension);
    return { dimension, line, assoc };
  };

  it('keeps the links of new dimensions: same slots, same shape, the shape\'s reactor', async () => {
    const host = surveyHost();
    await linked(host);
    const document = exported(host);
    const before = follows(document);
    expect(before.assoc?.associativityFlags()).toBe(3);
    for (const version of [ACadVersion.AC1018, ACadVersion.AC1032]) {
      const copy = exported(host);
      copy.header.version = version;
      const back = follows(readDwg(writeDwg(copy).data).document);
      expect(back.assoc?.associativityFlags()).toBe(3);
      expect(back.assoc?.firstPointRef?.main.geometry).toBe(back.line);
      expect(back.assoc?.secondPointRef?.osnapType).toBe(OsnapType.Endpoint);
      expect(back.line.reactors?.includes(back.assoc!)).toBe(true);
      expect(back.dimension.block?.entities.length).toBeGreaterThan(2);
    }
    const dxf = exported(host);
    dxf.header.version = ACadVersion.AC1032;
    const back = follows(readDxf(writeDxf(dxf).data).document);
    expect(back.assoc?.associativityFlags()).toBe(3);
    expect(back.assoc?.firstPointRef?.main.geometry).toBe(back.line);
    expect(back.line.reactors?.includes(back.assoc!)).toBe(true);
  });
});
