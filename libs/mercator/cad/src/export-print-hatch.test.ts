import { describe, expect, it } from 'vitest';
import {
  AppId,
  BlockRecord,
  CadDictionary,
  CadDocument,
  Hatch,
  HatchBoundaryPath,
  HatchPattern,
  HatchPatternLine,
  HatchPolylineEdge,
  Layer,
  STYLE_APP,
  XY,
  XYZ,
  blockModelSpaceName,
  exportDrawing,
  readDxf,
  readKeyValues,
  toRecords,
  travelsWith,
  writeKeyValues,
  type ExportSource,
  type RecordObject,
} from './index';

// Print spaces round (2026-12-15): a print-size hatch of a drawing in millimetres, written to a DXF and read back. Its lines are written in
// drawing units at the print scale (units in one metre of paper) and its marks keep that number, so another program sees the same
// spacing and Mercator reads the same millimetres.

function drawing(): CadDocument {
  const document = new CadDocument();
  document.header.handleSeed = 0x1000;
  document.header.insUnits = 4;
  [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports].forEach((table, i) => (table.handle = 0x30 + i));
  // MERCATOR_STYLE is registered, or a file drops what is written under it.
  const style = new AppId(STYLE_APP);
  style.handle = 0x12;
  document.appIds.add(style);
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
  return {
    head: { schema: stored.schema, document: stored.document, records: head },
    blocks,
    layouts: new Map([...cells.keys()].map((owner) => [owner, [`${owner}:0`]])),
    handleSeed: document.header.handleSeed,
    cell: async (name) => cells.get(name.split(':')[0])!,
  };
}

async function viaDxf(document: CadDocument): Promise<CadDocument> {
  const chunks: Uint8Array[] = [];
  await exportDrawing(sourceOf(document), { format: 'dxf', version: null }, { write: (chunk) => void chunks.push(chunk.slice()) });
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return readDxf(all).document;
}

describe('a print-size hatch in a drawing in millimetres, through a DXF', () => {
  // 1:500 in millimetres: the print scale is 500 x 1000, a millimetre of paper is 500 units. A line every 2 mm on the paper, a dash of 3 mm.
  const PRINT_SCALE = 500_000;
  const SPACING_MM = 2;
  const DASH_MM = 3;

  it('keeps its spacing and its dash in millimetres on the paper (within 0.01 mm), and its print scale', async () => {
    const document = drawing();
    const model = document.modelSpace()!;
    const hatch = new Hatch();
    hatch.handle = 0x20;
    hatch.owner = model;
    hatch.layer = document.layer('0')!;
    const path = new HatchBoundaryPath();
    const edge = new HatchPolylineEdge();
    edge.isClosed = true;
    edge.vertices = [new XYZ(0, 0, 0), new XYZ(10_000, 0, 0), new XYZ(10_000, 10_000, 0), new XYZ(0, 10_000, 0)];
    path.edges.push(edge);
    hatch.paths.push(path);
    hatch.isSolid = false;
    hatch.pattern = new HatchPattern('ANSI31');
    hatch.patternScale = 1;
    const line = new HatchPatternLine();
    line.angle = Math.PI / 4;
    line.basePoint = new XY(0, 0);
    line.offset = new XY((-Math.sin(line.angle) * SPACING_MM * PRINT_SCALE) / 1000, (Math.cos(line.angle) * SPACING_MM * PRINT_SCALE) / 1000);
    line.dashLengths = [(DASH_MM * PRINT_SCALE) / 1000, (-DASH_MM * PRINT_SCALE) / 1000];
    hatch.pattern.lines.push(line);
    writeKeyValues(hatch, STYLE_APP, { fill: 'pattern', printScale: PRINT_SCALE, size: 'print', display: 'printed' });
    model.entities.push(hatch);

    const read = await viaDxf(document);
    const back = read.modelSpace()!.entities[0] as Hatch;
    expect(back).toBeInstanceOf(Hatch);
    const [own] = back.pattern.lines;
    const across = Math.abs(-Math.sin(own.angle) * own.offset.x + Math.cos(own.angle) * own.offset.y);
    // Units per millimetre of paper: the print scale over 1000.
    expect(Math.abs(across / (PRINT_SCALE / 1000) - SPACING_MM)).toBeLessThan(0.01);
    expect(Math.abs(Math.abs(own.dashLengths[0]) / (PRINT_SCALE / 1000) - DASH_MM)).toBeLessThan(0.01);
    const marks = readKeyValues(back, STYLE_APP);
    expect(marks.get('printScale')).toBe(PRINT_SCALE);
    expect(marks.get('size')).toBe('print');
  });
});
