import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CadDocument,
  Layer,
  Line,
  LineWeightType,
  LwPolyline,
  LwPolylineVertex,
  PcbBoard,
  PcbBody3D,
  PcbComponent,
  PcbDesign,
  PcbDiffPair,
  PcbFootprintChoice,
  PcbImplementation,
  PcbKeepOut,
  PcbLabel,
  PcbLabelKind,
  PcbLayer,
  PcbLayerRole,
  PcbLengthGroup,
  PcbPanel,
  PcbPanelBoard,
  PcbParameter,
  PcbPart,
  PcbParting,
  PcbPartInfo,
  PcbPinSwap,
  PcbRules,
  PcbShape,
  PcbSheetPort,
  PcbSheetSymbol,
  PcbStackKind,
  PcbStackLayer,
  PcbStackup,
  PcbSwapGroup,
  PcbModelKind,
  PcbModelPin,
  PcbModelText,
  PcbSimulation,
  PcbVariant,
  PcbVariantPart,
  TextEntity,
  TransformRefused,
  XY,
  XYZ,
  addFirstBoard,
  draftEntity,
  labelMark,
  portSide,
  readCadFile,
  readDxf,
  rotationAbout,
  scalingAbout,
  sheetSymbolMark,
  toRecords,
  transformEntity,
  translation,
  writeDocumentDxf,
  type Entity,
  type RecordObject,
} from './index';
import { streamedImport } from './testing/stream-import';

// P6's model (docs/mercator_pcb_PRD.md §5.9 A1, A9): the stack-up, pairs, length groups, keep-outs, teardrops, swaps, variants, and the
// schematic's sheet symbols, hierarchical labels and buses, through their marks, the transforms, the drafts and a DXF.

const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
const key = (handle: number): string => handle.toString(16).toUpperCase();
const close = (actual: number, expected: number): void => expect(actual).toBeCloseTo(expected, 9);

const port = (name: string, x: number, y: number): PcbSheetPort => Object.assign(new PcbSheetPort(), { name, x, y });
const symbol = (): PcbSheetSymbol =>
  Object.assign(new PcbSheetSymbol(), { location: new XYZ(10, 20, 0), width: 20, height: 10, sheet: 'Power', ports: [port('VIN', 0, 5), port('VOUT', 20, 5), port('EN', 10, 10)] });

function design(): { document: CadDocument; handles: number[] } {
  const document = template();
  let seed = document.header.handleSeed;
  const take = (): number => seed++;
  const model = document.modelSpace()!;
  const layer = new Layer('Schematic');
  layer.handle = take();
  layer.pcb = Object.assign(new PcbLayer(), { role: PcbLayerRole.Schematic });
  document.layers.add(layer);
  const handles: number[] = [];
  const put = (entity: Entity): void => {
    entity.handle = take();
    entity.owner = model;
    entity.layer = layer;
    model.entities.push(entity);
    handles.push(entity.handle);
  };
  put(symbol());
  put(Object.assign(new PcbLabel(), { kind: PcbLabelKind.Hierarchical, name: 'VIN', location: new XYZ(0, 0, 0) }));
  const bus = Object.assign(new Line(), { startPoint: new XYZ(0, 40, 0), endPoint: new XYZ(30, 40, 0) });
  bus.pcb = Object.assign(new PcbShape(), { bus: true });
  put(bus);
  const keepOut = new LwPolyline();
  keepOut.isClosed = true;
  keepOut.vertices = [[0, 0], [5, 0], [5, 5], [0, 5]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
  keepOut.pcb = Object.assign(new PcbShape(), { keepOut: Object.assign(new PcbKeepOut(), { noPours: false, copper: 0b01 }) });
  put(keepOut);
  const swapped = Object.assign(new Line(), { startPoint: new XYZ(0, 50, 0), endPoint: new XYZ(1, 50, 0) });
  swapped.pcb = Object.assign(new PcbShape(), { teardrop: true, part: Object.assign(new PcbPart(), { id: 3, gate: 'A', pinSwaps: [Object.assign(new PcbPinSwap(), { a: '1', b: '2' })] }) });
  put(swapped);
  const pcb = Object.assign(new PcbDesign(), { kind: 'Design', activeVariant: 'Lite' });
  addFirstBoard(pcb);
  const [board] = pcb.boards;
  board.count = 4;
  pcb.implementations[0].panel = Object.assign(new PcbPanel(), {
    width: 160,
    height: 100,
    parting: PcbParting.Tabs,
    rail: 5,
    boards: [Object.assign(new PcbPanelBoard(), { board: board.id, x: 7, y: 8.5, turns: 1 })],
  });
  board.stackup = Object.assign(new PcbStackup(), {
    layers: [
      Object.assign(new PcbStackLayer(), { kind: PcbStackKind.Copper, name: 'F.Cu', thickness: 0.035, copper: 0 }),
      Object.assign(new PcbStackLayer(), { kind: PcbStackKind.Core, name: 'Core', material: 'FR-4', thickness: 1.5, permittivity: 4.5, lossTangent: 0.02 }),
      Object.assign(new PcbStackLayer(), { kind: PcbStackKind.Copper, name: 'B.Cu', thickness: 0.035, copper: 1 }),
    ],
  });
  pcb.diffPairs = [Object.assign(new PcbDiffPair(), { id: 7, name: 'USB_D', positive: 1, negative: 2, gap: 0.15, maxSkew: 0.05 })];
  pcb.lengthGroups = [Object.assign(new PcbLengthGroup(), { id: 8, name: 'DDR', nets: [3, 4, 5], target: 30, tolerance: 0.2 })];
  pcb.variants = [
    Object.assign(new PcbVariant(), {
      name: 'Lite',
      parts: [Object.assign(new PcbVariantPart(), { part: 3, fitted: false, parameters: [Object.assign(new PcbParameter(), { name: 'Value', value: '10k' })] })],
    }),
  ];
  // §5.10 T4: a footprint's 3D body, the design's copy of it, and the board's colours.
  const body = (): PcbBody3D => Object.assign(new PcbBody3D(), { drawing: 'drawings/so8', file: 'f1', format: 'step', offsetZ: 0.1, rotateZ: 90, scale: 1 });
  pcb.components = [
    Object.assign(new PcbComponent(), {
      id: 9,
      name: 'Quad NAND',
      swapGroups: [Object.assign(new PcbSwapGroup(), { gate: 'A', pins: ['1', '2'] })],
      footprints: [Object.assign(new PcbFootprintChoice(), { block: 'SO8', body: body() })],
      simulation: Object.assign(new PcbSimulation(), {
        kind: PcbModelKind.Text,
        model: 10,
        settings: [Object.assign(new PcbParameter(), { name: 'volt', value: '5V1' })],
        pins: [Object.assign(new PcbModelPin(), { unit: 1, node: 'out', gate: 'A', pin: '3' })],
        chosen: true,
      }),
    }),
  ];
  // Longer than one line of a DXF file, with the signs a SPICE text has.
  pcb.models = [Object.assign(new PcbModelText(), { id: 10, name: 'My NAND', entry: 'NAND', text: `* "a" {b} \\\n.subckt NAND a b out\n${'r1 a b 1k ; µ\r\n+ tc=1\n'.repeat(60)}.ends\n` })];
  pcb.part = Object.assign(new PcbPartInfo(), { body: Object.assign(body(), { height: 1.75 }) });
  board.rules = Object.assign(new PcbRules(), { maskColor: 'matteBlack', silkColor: 'white' });
  document.header.pcb = pcb;
  document.header.handleSeed = seed;
  return { document, handles };
}

/** The records of the entities by handle and the design, without the line type a reader gives every entity. */
function records(document: CadDocument, handles: number[]): unknown {
  const stored = toRecords(document);
  return {
    design: (stored.document['header'] as RecordObject)['pcb'],
    entities: handles.map((handle) => {
      const record = stored.records.get(key(handle));
      if (record === undefined) return null;
      const { lineType: _lineType, ...rest } = JSON.parse(JSON.stringify(record)) as RecordObject;
      return rest;
    }),
  };
}

describe('the marks', () => {
  it('draw a sheet symbol as its box, its sheet name and a flag with a name per port', () => {
    const mark = sheetSymbolMark(symbol());
    expect(mark.lines).toHaveLength(4 + 2 * 3);
    expect(mark.texts.map((text) => text.value)).toEqual(['Power', 'VIN', 'VOUT', 'EN']);
    // The sheet's name stands above the top-left corner.
    expect(mark.texts[0].x).toBe(10);
    expect(mark.texts[0].y).toBeGreaterThan(30);
    // A port's name is inside the box, read upright from its edge.
    const vout = mark.texts[2];
    expect(vout.x).toBeLessThan(30);
    expect(vout.horizontal).toBe('right');
  });

  it('put each port on its nearest edge', () => {
    const s = symbol();
    expect(s.ports.map((p) => portSide(s, p))).toEqual(['left', 'right', 'top']);
  });

  it('draw a hierarchical label as a triangle flag with its name beyond', () => {
    const mark = labelMark(Object.assign(new PcbLabel(), { kind: PcbLabelKind.Hierarchical, name: 'VIN', location: new XYZ(1, 2, 0) }));
    expect(mark.lines).toHaveLength(3);
    expect(mark.texts[0].value).toBe('VIN');
    expect(mark.texts[0].x).toBeGreaterThan(1);
  });
});

describe('the drafts', () => {
  it('make a bus, heavier than a wire, and a sheet symbol at its corner', () => {
    const bus = draftEntity({ kind: 'point', at: [1, 2], pcb: { kind: 'bus', to: [11, 2] } }) as Line;
    expect(bus.pcb?.bus).toBe(true);
    expect(bus.pcb?.wire).toBe(false);
    expect(bus.lineWeight).toBe(LineWeightType.W70);
    expect(bus.endPoint).toEqual(new XYZ(11, 2, 0));
    const made = draftEntity({ kind: 'point', at: [3, 4], pcb: { kind: 'sheetSymbol', members: { sheet: 'Power', width: 30 } } }) as PcbSheetSymbol;
    expect(made).toBeInstanceOf(PcbSheetSymbol);
    expect(made.sheet).toBe('Power');
    expect(made.location).toEqual(new XYZ(3, 4, 0));
  });
});

describe('the transforms', () => {
  it('move a sheet symbol, and turn it about its centre staying upright', () => {
    const moved = symbol();
    transformEntity(moved, translation(5, -5));
    expect(moved.location).toEqual(new XYZ(15, 15, 0));
    const turned = symbol();
    transformEntity(turned, rotationAbout([0, 0], Math.PI / 2));
    // The centre (20, 25) goes to (-25, 20); the box keeps its size and its ports.
    close(turned.location.x + turned.width / 2, -25);
    close(turned.location.y + turned.height / 2, 20);
    expect(turned.width).toBe(20);
    expect(turned.ports.map((p) => p.name)).toEqual(['VIN', 'VOUT', 'EN']);
  });

  it('refuse to scale one', () => {
    expect(() => transformEntity(symbol(), scalingAbout([0, 0], 2))).toThrow(TransformRefused);
  });
});

describe('a DXF', () => {
  for (const reader of ['whole', 'streamed'] as const) {
    it(`keeps P6's members and classes, read ${reader}`, () => {
      const { document, handles } = design();
      const bytes = writeDocumentDxf(document).data;
      const read = reader === 'whole' ? readCadFile(bytes).document : streamedImport(bytes, 'dxf');
      expect(records(read, handles)).toEqual(records(design().document, handles));
      // Each nested member comes back as its class, not as a plain object.
      const pcb = read.header.pcb!;
      const [board] = pcb.boards;
      expect(board).toBeInstanceOf(PcbBoard);
      expect(pcb.implementations[0]).toBeInstanceOf(PcbImplementation);
      expect(pcb.implementations[0].panel).toBeInstanceOf(PcbPanel);
      expect(pcb.implementations[0].panel!.boards[0]).toBeInstanceOf(PcbPanelBoard);
      expect([board.count, pcb.implementations[0].panel]).toEqual([4, document.header.pcb!.implementations[0].panel]);
      expect(board.stackup).toBeInstanceOf(PcbStackup);
      expect(board.stackup!.layers[1]).toBeInstanceOf(PcbStackLayer);
      expect(pcb.diffPairs[0]).toBeInstanceOf(PcbDiffPair);
      expect(pcb.lengthGroups[0]).toBeInstanceOf(PcbLengthGroup);
      expect(pcb.variants[0].parts[0].parameters[0]).toBeInstanceOf(PcbParameter);
      expect(pcb.components[0].swapGroups[0]).toBeInstanceOf(PcbSwapGroup);
      expect(pcb.components[0].simulation!.pins[0]).toBeInstanceOf(PcbModelPin);
      expect(pcb.models[0]).toBeInstanceOf(PcbModelText);
      expect(pcb.models[0].text).toBe(document.header.pcb!.models[0].text);
      expect(pcb.components[0].footprints[0].body).toBeInstanceOf(PcbBody3D);
      expect(pcb.components[0].footprints[0].body!.rotateZ).toBe(90);
      expect(pcb.part!.body).toBeInstanceOf(PcbBody3D);
      expect(pcb.part!.body!.height).toBe(1.75);
      expect(board.rules.maskColor).toBe('matteBlack');
      const entities = read.modelSpace()!.entities;
      const sheetSymbol = entities.find((entity): entity is PcbSheetSymbol => entity instanceof PcbSheetSymbol)!;
      expect(sheetSymbol.ports[2]).toBeInstanceOf(PcbSheetPort);
      const keepOut = entities.find((entity) => entity.pcb?.keepOut !== null && entity.pcb?.keepOut !== undefined)!;
      expect(keepOut.pcb!.keepOut).toBeInstanceOf(PcbKeepOut);
      const swapped = entities.find((entity) => entity.pcb?.teardrop === true)!;
      expect(swapped.pcb!.part!.pinSwaps[0]).toBeInstanceOf(PcbPinSwap);
    });
  }

  it('shows a sheet symbol as geometry a viewer draws: its box, flags and names', () => {
    const read = readDxf(writeDocumentDxf(design().document).data).document;
    const texts = read.modelSpace()!.entities.filter((entity): entity is TextEntity => entity instanceof TextEntity).map((text) => text.value);
    expect(texts).toEqual(expect.arrayContaining(['Power', 'VIN', 'VOUT', 'EN']));
  });
});
