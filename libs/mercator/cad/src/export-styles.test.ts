import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  BlockRecord,
  CadDocument,
  CadDictionary,
  Hatch,
  HatchBoundaryPath,
  HatchPattern,
  HatchPolylineEdge,
  Layer,
  Line,
  LineType,
  LineTypeSegment,
  STYLE_APP,
  Transparency,
  UCS,
  XYZ,
  blockModelSpaceName,
  exportDrawing,
  partHandles,
  readDwg,
  readDxf,
  toRecords,
  travelsWith,
  writeKeyValues,
  type CadRecords,
  type ExportSource,
  type RecordObject,
} from './index';

// styles PRD D24, D34, D36, D37, S2: what the export does with what styles and symbols add: the complex line style's
// geometry as plain entities, a plane with fill none, a shading's transparency, and the active coordinate system.

function drawing(): CadDocument {
  const document = new CadDocument();
  document.header.handleSeed = 0x1000;
  for (const [i, table] of [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports].entries()) table.handle = 1 + i;
  const root = new CadDictionary();
  root.handle = 0x50;
  document.rootDictionary = root;
  const layer = new Layer('0');
  layer.handle = 0x10;
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  model.handle = 0x11;
  document.blockRecords.add(model);
  return document;
}

/** The records as an export reads them: the head, the block cells, and one cell per layout block. */
function sourceOf(document: CadDocument): ExportSource {
  const stored = toRecords(document);
  const layouts = new Set(document.blockRecords.entries().filter((r: BlockRecord) => /^\*(model|paper)_space/i.test(r.name)).map((r: BlockRecord) => r.handle.toString(16).toUpperCase()));
  const head = new Map<string, RecordObject>();
  const blocks: [string, RecordObject][] = [];
  const cells = new Map<string, [string, RecordObject][]>();
  for (const [key, record] of stored.records) {
    const entity = travelsWith(stored.records, key);
    if (entity === null) {
      head.set(key, record);
      continue;
    }
    const owner = (stored.records.get(entity)!['owner'] as { $h: string }).$h;
    if (!layouts.has(owner)) blocks.push([key, record]);
    else {
      if (!cells.has(owner)) cells.set(owner, []);
      cells.get(owner)!.push([key, record]);
    }
  }
  const content: CadRecords = { schema: stored.schema, document: stored.document, records: head };
  return {
    head: content,
    blocks,
    layouts: new Map([...cells.keys()].map((owner) => [owner, [`${owner}:0`]])),
    handleSeed: document.header.handleSeed,
    cell: async (name) => cells.get(name.split(':')[0])!,
  };
}

async function exported(source: ExportSource, format: 'dwg' | 'dxf', options: { explodeLineStyles?: boolean; version?: number | null } = {}): Promise<{ document: CadDocument; notes: string[] }> {
  const chunks: Uint8Array[] = [];
  const result = await exportDrawing(source, { format, version: options.version ?? null, explodeLineStyles: options.explodeLineStyles }, { write: (chunk) => void chunks.push(chunk.slice()) });
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return { document: format === 'dwg' ? readDwg(all).document : readDxf(all).document, notes: result.notifications.map((n) => n.message) };
}

function fenceDrawing(): CadDocument {
  const document = drawing();
  const model = document.modelSpace()!;
  const layer = document.layer('0')!;
  const fence = new LineType('FENCE');
  fence.handle = 0x12;
  for (const length of [10, -10]) {
    const segment = new LineTypeSegment();
    segment.length = length;
    fence.segments.push(segment);
  }
  writeKeyValues(fence, STYLE_APP, { shape: 'G$FENCE$LT' });
  document.lineTypes.add(fence);
  const period = new BlockRecord('G$FENCE$LT');
  period.handle = 0x13;
  document.blockRecords.add(period);
  const bar = new Line();
  bar.handle = 0x14;
  bar.owner = period;
  bar.endPoint = new XYZ(0, 2, 0);
  period.entities.push(bar);
  const path = new Line();
  path.handle = 0x20;
  path.owner = model;
  path.layer = layer;
  path.lineType = fence;
  path.endPoint = new XYZ(100, 0, 0);
  model.entities.push(path);
  return document;
}

describe('exporting a complex line style', () => {
  it.each([
    ['DXF', 'dxf' as const],
    ['DWG', 'dwg' as const],
  ])('writes the period\'s geometry as plain entities beside the dashed path in a %s', async (_, format) => {
    const { document } = await exported(sourceOf(fenceDrawing()), format);
    const model = document.modelSpace()!;
    const lines = model.entities.filter((entity) => entity instanceof Line) as Line[];
    // The path, and five bars of the period at 0, 20, … 80.
    expect(lines).toHaveLength(6);
    expect(lines.filter((line) => line.endPoint.y === 2).map((line) => line.startPoint.x).sort((a, b) => a - b)).toEqual([0, 20, 40, 60, 80]);
    // The path keeps its dashes: the linetype is written with its elements.
    expect(document.lineTypes.get('FENCE')!.segments.map((segment) => segment.length)).toEqual([10, -10]);
    const path = lines.find((line) => line.endPoint.x === 100)!;
    expect(path.lineType?.name).toBe('FENCE');
    // The copies are not dashed again.
    expect(lines.filter((line) => line !== path).every((line) => (line.lineType?.name ?? 'Continuous').toUpperCase() !== 'FENCE')).toBe(true);
  });

  it('writes handles the file\'s own seed has passed, and no handle twice', async () => {
    const { document } = await exported(sourceOf(fenceDrawing()), 'dxf');
    const handles = document.modelSpace()!.entities.map((entity) => entity.handle);
    expect(new Set(handles).size).toBe(handles.length);
    expect(document.header.handleSeed).toBeGreaterThan(Math.max(...handles));
  });

  it('leaves the drawing as it is when asked not to explode', async () => {
    const { document } = await exported(sourceOf(fenceDrawing()), 'dxf', { explodeLineStyles: false });
    expect(document.modelSpace()!.entities).toHaveLength(1);
  });

  it('adds nothing to a drawing without a complex style: its bytes are the writer\'s', async () => {
    const plain = drawing();
    const model = plain.modelSpace()!;
    const line = new Line();
    line.handle = 0x20;
    line.owner = model;
    line.endPoint = new XYZ(5, 5, 0);
    model.entities.push(line);
    const { document } = await exported(sourceOf(plain), 'dxf');
    expect(document.modelSpace()!.entities).toHaveLength(1);
    // Beyond the range a DXF in parts sets aside for what has no handle yet.
    expect(document.header.handleSeed - partHandles).toBeLessThan(0x2000);
  });
});

describe('exporting planes', () => {
  function planeDrawing(build: (hatch: Hatch) => void): CadDocument {
    const document = drawing();
    const model = document.modelSpace()!;
    const hatch = new Hatch();
    hatch.handle = 0x20;
    hatch.owner = model;
    hatch.layer = document.layer('0')!;
    const path = new HatchBoundaryPath();
    const edge = new HatchPolylineEdge();
    edge.isClosed = true;
    edge.vertices = [new XYZ(0, 0, 0), new XYZ(10, 0, 0), new XYZ(10, 10, 0), new XYZ(0, 10, 0)];
    path.edges.push(edge);
    hatch.paths.push(path);
    build(hatch);
    model.entities.push(hatch);
    return document;
  }

  it.each([
    ['DXF', 'dxf' as const],
    ['DWG', 'dwg' as const],
  ])('keeps a plane with fill none (a pattern with no line families) in a %s, with its boundary', async (_, format) => {
    const source = sourceOf(
      planeDrawing((hatch) => {
        hatch.isSolid = false;
        hatch.pattern = new HatchPattern('NONE');
        hatch.patternScale = 1;
        writeKeyValues(hatch, STYLE_APP, { fill: 'none' });
      }),
    );
    const { document } = await exported(source, format);
    const hatch = document.modelSpace()!.entities[0] as Hatch;
    expect(hatch).toBeInstanceOf(Hatch);
    expect(hatch.isSolid).toBe(false);
    expect(hatch.pattern.lines).toHaveLength(0);
    expect(hatch.paths).toHaveLength(1);
  });

  it.each([
    ['DXF', 'dxf' as const],
    ['DWG', 'dwg' as const],
  ])('keeps a shading\'s transparency in a %s: a solid hatch at 100 minus the percentage', async (_, format) => {
    const source = sourceOf(
      planeDrawing((hatch) => {
        hatch.isSolid = true;
        hatch.pattern = new HatchPattern('SOLID');
        hatch.transparency = Transparency.of(75);
      }),
    );
    const { document } = await exported(source, format);
    const hatch = document.modelSpace()!.entities[0] as Hatch;
    expect(hatch.isSolid).toBe(true);
    expect(hatch.transparency.equals(Transparency.of(75))).toBe(true);
  });
});

describe('exporting the active coordinate system', () => {
  it.each([
    ['DXF', 'dxf' as const],
    ['DWG', 'dwg' as const],
  ])('writes $UCSNAME, $UCSORG, $UCSXDIR and $UCSYDIR into a %s', async (_, format) => {
    const document = drawing();
    const ucs = new UCS('EAST');
    ucs.handle = 0x30;
    ucs.origin = new XYZ(5, 6, 0);
    ucs.xAxis = new XYZ(0, 1, 0);
    ucs.yAxis = new XYZ(-1, 0, 0);
    document.ucss.add(ucs);
    document.header.ucsName = 'EAST';
    document.header.modelSpaceOrigin = new XYZ(5, 6, 0);
    document.header.modelSpaceXAxis = new XYZ(0, 1, 0);
    document.header.modelSpaceYAxis = new XYZ(-1, 0, 0);
    const { document: back } = await exported(sourceOf(document), format, { version: ACadVersion.AC1032 });
    expect(back.ucss.entries().map((u) => [u.name, u.origin, u.xAxis])).toEqual([['EAST', new XYZ(5, 6, 0), new XYZ(0, 1, 0)]]);
    expect(back.header.ucsName).toBe('EAST');
    expect(back.header.modelSpaceOrigin).toEqual(new XYZ(5, 6, 0));
    expect(back.header.modelSpaceXAxis).toEqual(new XYZ(0, 1, 0));
    expect(back.header.modelSpaceYAxis).toEqual(new XYZ(-1, 0, 0));
  });

  it('writes a UCS without group 71, which a DXF has only before an orthographic view\'s origin (#802, F3)', async () => {
    const document = drawing();
    const ucs = new UCS('EAST');
    ucs.handle = 0x30;
    document.ucss.add(ucs);
    const chunks: Uint8Array[] = [];
    await exportDrawing(sourceOf(document), { format: 'dxf', version: ACadVersion.AC1032 }, { write: (chunk) => void chunks.push(chunk.slice()) });
    const lines = chunks.map((chunk) => new TextDecoder().decode(chunk)).join('').split(/\r?\n/).map((l) => l.trim());
    const at = lines.indexOf('AcDbUCSTableRecord');
    const codes: number[] = [];
    for (let i = at + 1; lines[i] !== '0'; i += 2) codes.push(Number(lines[i]));
    expect(codes).toEqual([2, 70, 10, 20, 30, 11, 21, 31, 12, 22, 32, 79, 146]);
  });
});
