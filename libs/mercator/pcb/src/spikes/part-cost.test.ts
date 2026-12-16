import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  Layer,
  Line,
  LwPolyline,
  LwPolylineVertex,
  PcbLayer,
  PcbLayerRole,
  PcbPad,
  PcbPadKind,
  PcbPadShape,
  PcbPin,
  PcbPinType,
  PcbShape,
  TextEntity,
  XY,
  XYZ,
  readDxf,
  toRecords,
  type CadDocument,
  type Entity,
} from '@mintplayer/mercator-cad';

// Spike S12 of docs/mercator_pcb_PRD.md (D6): the bytes of one part as a Mercator drawing, measured as records.

const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', '..', 'cad', 'templates', 'new-drawing.dxf')))).document;

interface Bytes {
  head: number;
  records: number;
  recordCount: number;
  total: number;
  gzipTotal: number;
}

function measure(document: CadDocument): Bytes {
  const stored = toRecords(document);
  const head = JSON.stringify(stored.document).length;
  const all = JSON.stringify(Object.fromEntries(stored.records));
  const total = head + all.length;
  return { head, records: all.length, recordCount: stored.records.size, total, gzipTotal: gzipSync(Buffer.from(JSON.stringify([stored.document, all]))).length };
}

function setup(): { document: CadDocument; add: <T extends Entity>(entity: T, layer: number) => T; layers: Layer[] } {
  const document = template();
  let seed = document.header.handleSeed;
  const model = document.modelSpace()!;
  const layers = ['F.Cu', 'F.Silk', 'F.Courtyard', 'F.Fab'].map((name, index) => {
    const layer = new Layer(name);
    layer.handle = seed++;
    layer.pcb = Object.assign(new PcbLayer(), { role: index === 0 ? PcbLayerRole.Copper : PcbLayerRole.SilkTop, copper: index === 0 ? 0 : -1 });
    document.layers.add(layer);
    return layer;
  });
  const add = <T extends Entity>(entity: T, layer: number): T => {
    entity.handle = seed++;
    entity.owner = model;
    entity.layer = layers[layer];
    model.entities.push(entity);
    return entity;
  };
  document.header.handleSeed = seed;
  const bump = (): void => {
    document.header.handleSeed = seed;
  };
  const wrapped = <T extends Entity>(entity: T, layer: number): T => {
    const made = add(entity, layer);
    bump();
    return made;
  };
  return { document, add: wrapped, layers };
}

const line = (x1: number, y1: number, x2: number, y2: number): Line => Object.assign(new Line(), { startPoint: new XYZ(x1, y1, 0), endPoint: new XYZ(x2, y2, 0) });
const rect = (x1: number, y1: number, x2: number, y2: number): LwPolyline => {
  const made = new LwPolyline();
  made.vertices = [new XY(x1, y1), new XY(x2, y1), new XY(x2, y2), new XY(x1, y2), new XY(x1, y1)].map((p) => new LwPolylineVertex(p));
  return made;
};
const text = (value: string, x: number, y: number): TextEntity => Object.assign(new TextEntity(), { value, height: 1, insertPoint: new XYZ(x, y, 0) });

function footprint(): CadDocument {
  const { document, add } = setup();
  // SOIC-8: 4 pads a side at 1.27 mm pitch, 5.4 mm between the rows.
  for (let i = 0; i < 8; i++) {
    const left = i < 4;
    const pad = new PcbPad();
    pad.number = String(i + 1);
    pad.kind = PcbPadKind.Smd;
    pad.shape = PcbPadShape.RoundRect;
    pad.sizeX = 1.55;
    pad.sizeY = 0.6;
    pad.location = new XYZ(left ? -2.7 : 2.7, (left ? 1 : -1) * (1.905 - (i % 4) * 1.27), 0);
    pad.pcb = Object.assign(new PcbShape(), { net: 0 });
    add(pad, 0);
  }
  // Silk outline of 6 lines, a courtyard rectangle, a fab outline and 2 texts.
  [line(-1.95, 2.6, 1.95, 2.6), line(-1.95, -2.6, 1.95, -2.6), line(-1.95, 2.6, -1.95, 2.0), line(1.95, 2.6, 1.95, 2.0), line(-1.95, -2.6, -1.95, -2.0), line(1.95, -2.6, 1.95, -2.0)].forEach((l) => add(l, 1));
  add(rect(-3.7, -2.9, 3.7, 2.9), 2);
  add(rect(-1.95, -2.45, 1.95, 2.45), 3);
  add(text('REF**', 0, 3.6), 1);
  add(text('SOIC-8_3.9x4.9mm_P1.27mm', 0, -3.6), 3);
  return document;
}

function symbol(): CadDocument {
  const { document, add } = setup();
  for (let i = 0; i < 8; i++) {
    const left = i < 4;
    const pin = new PcbPin();
    pin.number = String(i + 1);
    pin.name = ['IN', 'OUT', 'GND', 'VCC', 'A', 'B', 'C', 'D'][i];
    pin.pinType = PcbPinType.Passive;
    pin.length = 2.54;
    pin.rotation = left ? 0 : Math.PI;
    pin.location = new XYZ(left ? -10.16 : 10.16, 3.81 - (i % 4) * 2.54, 0);
    add(pin, 0);
  }
  add(rect(-7.62, -6.35, 7.62, 6.35), 1);
  add(text('U', 0, 7.6), 1);
  add(text('Value', 0, -7.6), 1);
  return document;
}

describe('S12: the cost of a part as a drawing', () => {
  it('builds a footprint and a symbol that the records hold', () => {
    expect(measure(footprint()).recordCount).toBeGreaterThan(measure(template()).recordCount);
    expect(measure(symbol()).recordCount).toBeGreaterThan(measure(template()).recordCount);
  });

  it.runIf(process.env['MERCATOR_BENCH'] === '1')('measures S12: bytes of an empty drawing, a SOIC-8 footprint and a 8-pin symbol', () => {
    const empty = measure(template());
    const fp = measure(footprint());
    const sym = measure(symbol());
    const out = process.env['MERCATOR_BENCH_OUT'];
    const result = {
      emptyTemplate: empty,
      footprintSoic8: { ...fp, ownBytes: fp.total - empty.total, perEntityBytes: Math.round((fp.records - empty.records) / 18) },
      symbol8Pin: { ...sym, ownBytes: sym.total - empty.total },
    };
    if (out) writeFileSync(out, JSON.stringify(result, null, 2));
  }, 120_000);
});
