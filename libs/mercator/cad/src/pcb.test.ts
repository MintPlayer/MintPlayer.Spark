import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  BlockRecord,
  Circle,
  ExportFormat,
  Hatch,
  HatchBoundaryPath,
  HatchLineEdge,
  Insert,
  Layer,
  Line,
  LwPolyline,
  LwPolylineVertex,
  PartialDocument,
  PcbComponent,
  PcbDesign,
  PcbFootprintChoice,
  PcbGate,
  PcbLayer,
  PcbLayerRole,
  PcbNet,
  PcbNetClass,
  PcbPad,
  PcbPadKind,
  PcbPadLayerShape,
  PcbPadNet,
  PcbPadShape,
  PcbParameter,
  PcbPart,
  PcbPin,
  PcbPinPads,
  PcbPinType,
  PcbShape,
  PcbVia,
  PcbZone,
  XY,
  XYZ,
  applyOperations,
  eraseCommand,
  exportDrawing,
  fromRecords,
  newEntitiesCommand,
  readCadFile,
  readDwg,
  readDxf,
  replaceCommand,
  restorePcb,
  toRecords,
  transformEntity,
  writeDocumentDwg,
  writeDocumentDxf,
  writeDxf,
  TransformRefused,
  addFirstBoard,
  mirrorAcross,
  rotationAbout,
  scalingAbout,
  translation,
  PCB_DESIGN_RECORD,
  PCB_ENTITY_RECORD,
  PCB_RECORD,
  type CadDocument,
  type Entity,
  type RecordObject,
} from './index';
import { splitSource } from './testing/split-source';
import { streamedImport } from './testing/stream-import';

// Spike S1 of docs/mercator_pcb_PRD.md (D3): PCB data in Mercator's own model, through the records, the edit operations and a DXF and a DWG.

const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
const key = (handle: number): string => handle.toString(16).toUpperCase();
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const shape = (net: number): PcbShape => Object.assign(new PcbShape(), { net });

function pad(): PcbPad {
  const made = new PcbPad();
  made.number = '1';
  made.kind = PcbPadKind.ThroughHole;
  made.location = new XYZ(10, 5, 0);
  made.rotation = 0.5;
  made.shape = PcbPadShape.RoundRect;
  made.sizeX = 1.6;
  made.sizeY = 1;
  made.drill = 0.8;
  made.outline = [0, 0, 1, 0, 1, 1];
  made.castellated = true;
  made.layerShapes = [Object.assign(new PcbPadLayerShape(), { copper: 1, sizeX: 1.2, sizeY: 1.2 })];
  made.pcb = shape(1);
  return made;
}

function via(): PcbVia {
  const made = new PcbVia();
  made.location = new XYZ(12, 7, 0);
  made.diameter = 0.8;
  made.drill = 0.4;
  made.pcb = shape(2);
  return made;
}

function pin(): PcbPin {
  const made = new PcbPin();
  made.number = '3';
  made.name = 'VCC';
  made.pinType = PcbPinType.PowerIn;
  made.location = new XYZ(0, 0, 0);
  made.rotation = Math.PI / 2;
  made.length = 5.08;
  return made;
}

function track(): LwPolyline {
  const made = new LwPolyline();
  made.constantWidth = 0.25;
  made.vertices = [new LwPolylineVertex(new XY(0, 0)), new LwPolylineVertex(new XY(10, 0)), new LwPolylineVertex(new XY(10, 8))];
  made.pcb = shape(1);
  return made;
}

function pour(): Hatch {
  const made = new Hatch();
  const path = new HatchBoundaryPath();
  for (const [from, to] of [[[0, 0], [20, 0]], [[20, 0], [20, 20]], [[20, 20], [0, 0]]]) {
    const edge = new HatchLineEdge();
    edge.start = new XY(from[0], from[1]);
    edge.end = new XY(to[0], to[1]);
    path.edges.push(edge);
  }
  made.paths.push(path);
  const zone = new PcbZone();
  zone.priority = 2;
  zone.clearance = 0.3;
  made.pcb = Object.assign(shape(2), { zone });
  return made;
}

function design(): PcbDesign {
  const made = new PcbDesign();
  made.kind = 'Design';
  made.nets = [Object.assign(new PcbNet(), { id: 1, name: 'GND' }), Object.assign(new PcbNet(), { id: 2, name: 'VCC', netClass: 1 })];
  made.netClasses = [Object.assign(new PcbNetClass(), { id: 1, name: 'Power', trackWidth: 0.5 })];
  const component = new PcbComponent();
  component.id = 1;
  component.name = 'Resistor';
  component.prefix = 'R';
  component.gates = [Object.assign(new PcbGate(), { name: 'A', symbolBlock: 'SYM_R' })];
  const choice = new PcbFootprintChoice();
  choice.block = 'FP_R0603';
  choice.pinPads = [Object.assign(new PcbPinPads(), { gate: 'A', pin: '1', pads: ['1', '2'] })];
  component.footprints = [choice];
  component.parameters = [Object.assign(new PcbParameter(), { name: 'Value', value: '10k' })];
  component.changedLocally = true;
  made.components = [component];
  made.nextId = 9;
  addFirstBoard(made);
  Object.assign(made.boards[0].rules, { maker: 'pcbmakers/jlcpcb', makerName: 'JLCPCB', platesHoles: true, viaDrills: [0.3, 0.6] });
  return made;
}

/** A PCB drawing: a design, PCB layers, a footprint block with a pad, and on the board every kind of PCB content. */
function board(): { document: CadDocument; handles: number[] } {
  const document = template();
  let seed = document.header.handleSeed;
  const take = (): number => seed++;
  const model = document.modelSpace()!;
  const layers = ['F.Cu', 'B.Cu', 'F.Silk'].map((name, index) => {
    const layer = new Layer(name);
    layer.handle = take();
    layer.pcb = Object.assign(new PcbLayer(), { role: index === 2 ? PcbLayerRole.SilkTop : PcbLayerRole.Copper, copper: index === 2 ? -1 : index });
    document.layers.add(layer);
    return layer;
  });
  const footprint = new BlockRecord('FP_R0603');
  footprint.handle = take();
  document.blockRecords.add(footprint);
  const handles: number[] = [];
  const put = <T extends Entity>(entity: T, block: BlockRecord, layer: Layer): T => {
    entity.handle = take();
    entity.owner = block;
    entity.layer = layer;
    block.entities.push(entity);
    handles.push(entity.handle);
    return entity;
  };
  put(pad(), footprint, layers[0]);
  put(pad(), model, layers[0]);
  put(via(), model, layers[0]);
  put(pin(), model, layers[2]);
  put(track(), model, layers[0]);
  put(pour(), model, layers[1]);
  const part = new Insert();
  part.block = footprint;
  part.insertPoint = new XYZ(30, 30, 0);
  part.rotation = 1;
  const placed = new PcbPart();
  placed.id = 4;
  placed.component = 1;
  placed.designator = 'R1';
  placed.bottom = true;
  placed.parameters = [Object.assign(new PcbParameter(), { name: 'Value', value: '4k7' })];
  placed.padNets = [Object.assign(new PcbPadNet(), { pad: '1', net: 1 }), Object.assign(new PcbPadNet(), { pad: '2', net: 2 })];
  part.pcb = Object.assign(new PcbShape(), { part: placed, locked: true });
  put(part, model, layers[0]);
  put(Object.assign(new Line(), { endPoint: new XYZ(1, 1, 0) }), model, layers[0]);
  document.header.pcb = design();
  document.header.handleSeed = seed;
  return { document, handles };
}

const collect = () => {
  const chunks: Uint8Array[] = [];
  return {
    sink: { write: (chunk: Uint8Array) => void chunks.push(chunk.slice()) },
    bytes: () => {
      const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let at = 0;
      for (const chunk of chunks) {
        all.set(chunk, at);
        at += chunk.length;
      }
      return all;
    },
  };
};

/** The PCB side of a document, as the records store it: the head's design, each layer's member and each entity's record. */
function pcbRecords(document: CadDocument, handles: number[]): unknown {
  const stored = toRecords(document);
  const layers = document.layers.entries().filter((layer) => layer.pcb !== null).map((layer) => [layer.name, stored.records.get(key(layer.handle))!['pcb']]);
  const entities = handles.map((handle) => {
    const record = stored.records.get(key(handle));
    if (record === undefined) return null;
    // A reader gives every entity the ByLayer line type of its table: not PCB data, and the same for any entity.
    const { lineType: _lineType, ...rest } = clone(record);
    return rest;
  });
  return { design: (stored.document['header'] as RecordObject)['pcb'], layers, entities };
}

describe('the records', () => {
  it('store the PCB entities, an entity\'s, a layer\'s and the header\'s PCB data, and bring them back', () => {
    const { document, handles } = board();
    const stored = toRecords(document);
    const classes = [...stored.records.values()].map((record) => record.$t);
    expect(classes).toEqual(expect.arrayContaining(['PcbPad', 'PcbVia', 'PcbPin']));
    const json = new Map([...stored.records].map(([k, record]) => [k, clone(record)]));
    const back = fromRecords({ schema: stored.schema, document: clone(stored.document), records: json });
    expect(pcbRecords(back, handles)).toEqual(pcbRecords(document, handles));
    const model = back.modelSpace()!.entities;
    expect(model[0]).toBeInstanceOf(PcbPad);
    expect((model[0] as PcbPad).layerShapes[0]).toBeInstanceOf(PcbPadLayerShape);
    expect(model[3].pcb!.net).toBe(1);
    expect(model[4].pcb!.zone).toBeInstanceOf(PcbZone);
    expect(model[5].pcb!.part!.padNets).toHaveLength(2);
    expect(back.header.pcb!.components[0].footprints[0].pinPads[0].pads).toEqual(['1', '2']);
    expect(back.layer('F.Cu')!.pcb!.copper).toBe(0);
  });

  it('cost a drawing with no PCB data nothing', () => {
    const document = template();
    const text = JSON.stringify(toRecords(document).document);
    expect(text).not.toContain('"pcb"');
  });
});

describe('the edit operations', () => {
  const model = (document: CadDocument) => document.modelSpace()!;
  const opened = () => {
    const { document, handles } = board();
    return { records: toRecords(document), handles, document };
  };

  it('add a pad and a track, change them and delete them, and every inverse restores the records', () => {
    const { records } = opened();
    const partial = PartialDocument.open(records);
    const space = model(partial.document);
    const before = space.entities.length;
    const snapshot = () => clone([...toRecords(partial.document).records].filter(([, record]) => record.$t !== 'Layer'));

    const added = [pad(), track()];
    added.forEach((entity, i) => {
      entity.handle = 0x900 + i;
      entity.owner = space;
      entity.layer = space.entities[0].layer;
      entity.pcb = shape(7);
    });
    const command = newEntitiesCommand('add', added);
    const start = snapshot();
    applyOperations(partial, command.operations);
    expect(space.entities).toHaveLength(before + 2);
    const placedPad = partial.object('900') as PcbPad;
    expect(placedPad).toBeInstanceOf(PcbPad);
    expect(placedPad.pcb!.net).toBe(7);
    expect(placedPad.layerShapes[0].sizeX).toBe(1.2);
    const placedTrack = partial.object('901') as LwPolyline;
    expect(placedTrack.constantWidth).toBe(0.25);
    expect(placedTrack.pcb!.net).toBe(7);
    applyOperations(partial, command.inverses);
    expect(space.entities).toHaveLength(before);
    expect(snapshot()).toEqual(start);
  });

  it('change a pad and a track in place (replace), and undo restores them', () => {
    const { records, document } = opened();
    const partial = PartialDocument.open(records);
    const targets = [model(document).entities[0], model(document).entities[3]];
    const pairs = targets.map((entity) => {
      const group = [...toRecords(document).records].filter(([k]) => k === key(entity.handle));
      const changed = partial.detached(group.map(([k, record]) => [k, clone(record)] as const))[0] as Entity;
      return { records: group, entity: changed };
    });
    (pairs[0].entity as PcbPad).sizeX = 3;
    (pairs[0].entity as PcbPad).pcb!.net = 5;
    (pairs[1].entity as LwPolyline).constantWidth = 0.4;
    (pairs[1].entity as LwPolyline).pcb!.net = 5;
    const command = replaceCommand('edit', pairs);
    const before = clone(toRecords(partial.document).records.get(key(targets[0].handle)));
    applyOperations(partial, command.operations);
    const changedPad = partial.object(key(targets[0].handle)) as PcbPad;
    expect([changedPad.sizeX, changedPad.pcb!.net]).toEqual([3, 5]);
    const changedTrack = partial.object(key(targets[1].handle)) as LwPolyline;
    expect([changedTrack.constantWidth, changedTrack.pcb!.net]).toEqual([0.4, 5]);
    applyOperations(partial, command.inverses);
    expect(clone(toRecords(partial.document).records.get(key(targets[0].handle)))).toEqual(before);
    expect((partial.object(key(targets[1].handle)) as LwPolyline).constantWidth).toBe(0.25);
    expect((partial.object(key(targets[1].handle)) as LwPolyline).pcb!.net).toBe(1);
  });

  it('delete a pad and a track, and the inverse puts them back where they were', () => {
    const { records, document } = opened();
    const partial = PartialDocument.open(records);
    const space = model(partial.document);
    const order = space.entities.map((entity) => entity.handle);
    const group = (entity: Entity) => [...records.records].filter(([k]) => k === key(entity.handle));
    const command = eraseCommand('erase', [group(model(document).entities[0]), group(model(document).entities[3])]);
    applyOperations(partial, command.operations);
    expect(space.entities.map((entity) => entity.handle)).toEqual(order.filter((handle) => handle !== order[0] && handle !== order[3]));
    applyOperations(partial, command.inverses);
    expect(space.entities.map((entity) => entity.handle)).toEqual(order);
    expect(space.entities[0]).toBeInstanceOf(PcbPad);
    expect((space.entities[3] as LwPolyline).pcb!.net).toBe(1);
  });
});

describe('a DXF and a DWG', () => {
  const formats: [ExportFormat, number][] = [['dxf', ACadVersion.AC1032], ['dxf', ACadVersion.AC1015], ['dxf-binary', ACadVersion.AC1032], ['dwg', ACadVersion.AC1032], ['dwg', ACadVersion.AC1015]];
  const written = async (document: CadDocument, format: ExportFormat, version: number, perCell: number): Promise<Uint8Array> => {
    const out = collect();
    await exportDrawing(splitSource(document, perCell), { format, version }, out.sink);
    return out.bytes();
  };
  const readAs = (bytes: Uint8Array, format: ExportFormat): CadDocument => (format === 'dwg' ? readDwg(bytes).document : readDxf(bytes).document);

  for (const [format, version] of formats) {
    for (const perCell of [1, 100]) {
      it(`keep the PCB data through an export as ${format} ${version}, in cells of ${perCell}`, async () => {
        const { document, handles } = board();
        const read = readAs(await written(document, format, version, perCell), format);
        // In the file: plain geometry for each PCB entity, with its XRecord, and the design in the root dictionary.
        const model = read.modelSpace()!.entities;
        expect(model.some((entity) => entity.xDictionary?.get(PCB_ENTITY_RECORD) instanceof Object && entity instanceof LwPolyline)).toBe(true);
        expect(model.some((entity) => entity instanceof Circle)).toBe(true);
        expect(model.some((entity) => entity instanceof PcbPad)).toBe(false);
        expect(read.rootDictionary!.get(PCB_DESIGN_RECORD)).not.toBeNull();
        restorePcb(read);

        expect(pcbRecords(read, handles)).toEqual(pcbRecords(document, handles));
        // The model holds the data once: no PCB record is left, and the placeholders are gone.
        expect(read.rootDictionary!.get(PCB_DESIGN_RECORD)).toBeNull();
        const left = (owner: Entity | Layer) => owner.xDictionary?.get(PCB_RECORD) ?? owner.xDictionary?.get(PCB_ENTITY_RECORD) ?? null;
        expect(read.modelSpace()!.entities.every((entity) => left(entity) === null)).toBe(true);
        expect(read.layers.entries().every((layer) => left(layer) === null)).toBe(true);
        expect(read.modelSpace()!.entities.map((entity) => entity.handle)).toEqual(document.modelSpace()!.entities.map((entity) => entity.handle));
        expect(read.blockRecords.get('FP_R0603')!.entities.map((entity) => entity.constructor.name)).toEqual(['PcbPad']);
      });
    }
  }

  for (const format of ['dxf', 'dwg'] as const) {
    it(`come back into the model through the import's reader (${format})`, async () => {
      const { document, handles } = board();
      const read = readCadFile(await written(document, format, ACadVersion.AC1032, 10)).document;
      expect(pcbRecords(read, handles)).toEqual(pcbRecords(document, handles));
    });

    // The app's import streams the file (D33) and restored nothing: the pads came back as plain geometry with inert XRecords, and the
    // layers without their roles (found by hand in "New component", PCB PRD §5.4 L7, 2026-12-17).
    it(`come back into the model through the app's streamed import (${format})`, async () => {
      const { document, handles } = board();
      const read = streamedImport(await written(document, format, ACadVersion.AC1032, 10), format);
      expect(pcbRecords(read, handles)).toEqual(pcbRecords(document, handles));
      expect(read.header.pcb).not.toBeNull();
      expect(read.blockRecords.get('FP_R0603')!.entities.map((entity) => entity.constructor.name)).toEqual(['PcbPad']);
      expect(read.modelSpace()!.entities.some((entity) => entity.xDictionary?.get(PCB_ENTITY_RECORD) instanceof Object)).toBe(false);
    });
  }

  // A new part's drawing (a template, a part from a pack) is written in memory and imported as a DXF (PCB PRD §5.4 L6, L7). The bare
  // writer lost every pin, pad and layer role on the way in, found by hand in "New component" (2026-12-17).
  for (const reader of ['whole', 'streamed'] as const) {
    it(`come back into the model when a whole document is written in memory (writeDocumentDxf), read ${reader}`, () => {
      const { document, handles } = board();
      const bytes = writeDocumentDxf(document).data;
      const read = reader === 'whole' ? readCadFile(bytes).document : streamedImport(bytes, 'dxf');
      expect(pcbRecords(read, handles)).toEqual(pcbRecords(board().document, handles));
      expect(read.header.pcb).not.toBeNull();
      expect(read.blockRecords.get('FP_R0603')!.entities.map((entity) => entity.constructor.name)).toEqual(['PcbPad']);
    });
  }

  // §5.7 F6: a board written as a drawing goes out as a DWG too, its PCB data with it.
  it('come back into the model when a whole document is written in memory as a DWG (writeDocumentDwg)', () => {
    const { document, handles } = board();
    const read = readCadFile(writeDocumentDwg(document).data).document;
    expect(pcbRecords(read, handles)).toEqual(pcbRecords(board().document, handles));
    expect(read.header.pcb).not.toBeNull();
  });

  it('write a document with no PCB data or animation in memory as the bare writer does, byte for byte', () => {
    expect(writeDocumentDxf(template()).data).toEqual(writeDxf(template()).data);
  });

  it('show a pad, a via and a pin as geometry a viewer draws', async () => {
    const { document } = board();
    const read = readDxf(await written(document, 'dxf', ACadVersion.AC1032, 10)).document;
    const model = read.modelSpace()!.entities;
    expect(model.filter((entity) => entity instanceof Circle)).toHaveLength(3);
    expect(model.filter((entity) => entity instanceof Line)).toHaveLength(2);
    const outline = model[0] as LwPolyline;
    expect(outline.isClosed).toBe(true);
    expect(outline.vertices).toHaveLength(8);
  });

  it('write nothing for a drawing with no PCB design, so a survey drawing\'s file is as before', async () => {
    const survey = template();
    const model = survey.modelSpace()!;
    const line = Object.assign(new Line(), { endPoint: new XYZ(3, 4, 0) });
    line.handle = survey.header.handleSeed++;
    line.owner = model;
    line.layer = survey.layer('0');
    model.entities.push(line);
    for (const [format, version] of [['dxf', ACadVersion.AC1032], ['dwg', ACadVersion.AC1032]] as [ExportFormat, number][]) {
      const bytes = await written(survey, format, version, 10);
      if (format === 'dxf') expect(new TextDecoder().decode(bytes)).not.toContain('MERCATOR_PCB');
      // The same drawing exported again, with the PCB code in place and a design that is null, is byte for byte the same file, and the
      // header's seed (which a PCB range would move) is the drawing's own.
      expect(await written(survey, format, version, 3)).toEqual(bytes);
      const read = readAs(bytes, format);
      expect(read.header.handleSeed).toBe(readAs(await written(survey, format, version, 1), format).header.handleSeed);
      expect(read.header.pcb).toBeNull();
    }
  });

  it('leave a record that is not Mercator\'s where it is', async () => {
    const { document } = board();
    const text = new TextDecoder().decode(await written(document, 'dxf', ACadVersion.AC1032, 10)).replace('{"v":1,"s":{"kind"', '{"v":9,"s":{"kind"');
    const read = readDxf(new TextEncoder().encode(text)).document;
    restorePcb(read);
    expect(read.header.pcb).toBeNull();
    expect(read.rootDictionary!.get(PCB_DESIGN_RECORD)).not.toBeNull();
  });
});

describe('the transforms (S1d)', () => {
  it('moves and turns a pad, a via and a pin, and keeps their sizes', () => {
    const p = pad();
    transformEntity(p, rotationAbout([0, 0], Math.PI / 2));
    expect(p.location.x).toBeCloseTo(-5, 9);
    expect(p.location.y).toBeCloseTo(10, 9);
    expect(p.rotation).toBeCloseTo(0.5 + Math.PI / 2, 9);
    expect([p.sizeX, p.sizeY, p.drill]).toEqual([1.6, 1, 0.8]);
    const v = via();
    transformEntity(v, translation(3, -2));
    expect([v.location.x, v.location.y, v.diameter]).toEqual([15, 5, 0.8]);
    const n = pin();
    transformEntity(n, translation(2.54, 0));
    expect([n.location.x, n.rotation, n.length]).toEqual([2.54, Math.PI / 2, 5.08]);
  });

  it('a mirror reflects a pad: its place and turn, and its own outline across its x axis', () => {
    const p = pad();
    transformEntity(p, mirrorAcross([0, 0], [0, 1]));
    expect(p.location.x).toBeCloseTo(-10, 9);
    expect(p.location.y).toBeCloseTo(5, 9);
    expect(p.rotation).toBeCloseTo(Math.PI - 0.5, 9);
    expect(p.outline).toEqual([0, -0, 1, -0, 1, -1]);
  });

  it('refuses to scale a PCB entity, or any shape with a PCB side; a plain shape still scales', () => {
    expect(() => transformEntity(pad(), scalingAbout([0, 0], 2))).toThrow(TransformRefused);
    expect(() => transformEntity(via(), scalingAbout([0, 0], 2))).toThrow(TransformRefused);
    expect(() => transformEntity(track(), scalingAbout([0, 0], 2))).toThrow(TransformRefused);
    const plain = new Line();
    plain.endPoint = new XYZ(1, 0, 0);
    transformEntity(plain, scalingAbout([0, 0], 2));
    expect(plain.endPoint.x).toBe(2);
  });
});
