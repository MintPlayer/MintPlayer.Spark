import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CadDocument,
  fromRecords,
  Layer,
  Line,
  LwPolyline,
  PcbComponent,
  PcbDesign,
  PcbExclusion,
  PcbJunction,
  PcbLabel,
  PcbLabelKind,
  PcbLayer,
  PcbLayerRole,
  PcbNoConnect,
  PcbPowerStyle,
  PcbShape,
  TextEntity,
  TextHorizontalAlignment,
  XYZ,
  draftEntity,
  labelMark,
  markTextEntity,
  mirrorAcross,
  noConnectMark,
  pinMark,
  junctionMark,
  readCadFile,
  readDxf,
  rotationAbout,
  scalingAbout,
  toRecords,
  transformEntity,
  translation,
  writeDocumentDxf,
  TransformRefused,
  PCB_ENTITY_RECORD,
  type Entity,
  type RecordObject,
} from './index';
import { streamedImport } from './testing/stream-import';

// The schematic's own entities (docs/mercator_pcb_PRD.md §5.5 C1): a junction, a no-connect flag, labels and power ports, and a wire
// (a LINE whose PcbShape says so), through their marks, the transforms and a DXF.

const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
const key = (handle: number): string => handle.toString(16).toUpperCase();
const close = (actual: number, expected: number): void => expect(actual).toBeCloseTo(expected, 9);

const label = (kind: PcbLabelKind, name: string, rotation = 0, style = PcbPowerStyle.Ground): PcbLabel =>
  Object.assign(new PcbLabel(), { kind, name, rotation, style, location: new XYZ(10, 20, 0) });

function sheet(): { document: CadDocument; handles: number[] } {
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
  put(Object.assign(new PcbJunction(), { location: new XYZ(2.54, 5.08, 0), diameter: 1 }));
  put(Object.assign(new PcbNoConnect(), { location: new XYZ(7.62, 0, 0), size: 1.5 }));
  put(label(PcbLabelKind.Local, 'SDA'));
  put(Object.assign(label(PcbLabelKind.Global, 'RESET', Math.PI), { location: new XYZ(-5, 0, 0) }));
  put(Object.assign(label(PcbLabelKind.Power, '+3V3', Math.PI / 2, PcbPowerStyle.Bar), { location: new XYZ(0, 30, 0) }));
  put(Object.assign(label(PcbLabelKind.Power, 'GND', -Math.PI / 2), { location: new XYZ(0, -30, 0) }));
  const wire = Object.assign(new Line(), { startPoint: new XYZ(0, 0, 0), endPoint: new XYZ(2.54, 0, 0) });
  wire.pcb = Object.assign(new PcbShape(), { wire: true });
  put(wire);
  const design = Object.assign(new PcbDesign(), { kind: 'Design' });
  design.exclusions = [Object.assign(new PcbExclusion(), { key: 'singleLabel:1F', reason: 'A test point' })];
  document.header.pcb = design;
  document.header.handleSeed = seed;
  return { document, handles };
}

/** The records of the entities by handle, without the line type a reader gives every entity. */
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
  it('draw a junction as a filled dot and a no-connect flag as a cross of its size', () => {
    expect(junctionMark(Object.assign(new PcbJunction(), { location: new XYZ(1, 2, 0), diameter: 0.8 }))).toEqual({ lines: [], circles: [], dots: [{ x: 1, y: 2, radius: 0.4 }], texts: [] });
    const cross = noConnectMark(Object.assign(new PcbNoConnect(), { location: new XYZ(1, 2, 0), size: 2 }));
    expect(cross.lines).toEqual([[0, 1, 2, 3], [0, 3, 2, 1]]);
  });

  describe('of a pin (#942)', () => {
    const pin = { number: '1', name: '~{RESET}/PB5', location: { x: 10, y: 5 }, rotation: 0, length: 2.54, showName: true, showNumber: true };

    it('is its line, its number beside the line and its name in the body, a barred part with a bar', () => {
      const { lines, texts: [number, name] } = pinMark(pin);
      expect(lines).toEqual([[10, 5, 12.54, 5]]);
      expect(number).toMatchObject({ value: '1', rotation: 0, horizontal: 'center' });
      expect([number!.x, number!.y]).toEqual([11.27, 5.8]);
      expect(name).toMatchObject({ value: '%%oRESET%%o/PB5', y: 5, horizontal: 'right' });
      expect(name!.x).toBeCloseTo(9.5, 9);
      expect(name!.rotation).toBeCloseTo(0, 9);
    });

    it('reads upright at every quarter turn', () => {
      const read = (rotation: number) => pinMark({ ...pin, rotation }).texts.map((text) => [Math.round((text.rotation * 180) / Math.PI) + 0, text.horizontal]);
      expect(read(Math.PI)).toEqual([[0, 'center'], [0, 'left']]);
      expect(read(Math.PI / 2)).toEqual([[90, 'center'], [90, 'right']]);
      expect(read((3 * Math.PI) / 2)).toEqual([[90, 'center'], [90, 'left']]);
    });

    it('shows no text that is off or empty', () => {
      expect(pinMark({ ...pin, showName: false, showNumber: false }).texts).toEqual([]);
      expect(pinMark({ ...pin, name: '~', number: '' }).texts).toEqual([]);
      expect(pinMark({ ...pin, name: '' }).texts.map((text) => text.value)).toEqual(['1']);
    });
  });

  it('set a local label\'s name just above its point, reading along the wire', () => {
    const text = labelMark(label(PcbLabelKind.Local, 'SDA')).texts[0]!;
    expect(text.value).toBe('SDA');
    expect(text.horizontal).toBe('left');
    expect(text.vertical).toBe('bottom');
    expect(text.x).toBeGreaterThan(10);
    expect(text.y).toBeGreaterThan(20);
  });

  it('keep a label that points left upright: turned half round and ending at its point', () => {
    for (const kind of [PcbLabelKind.Local, PcbLabelKind.Global]) {
      const text = labelMark(label(kind, 'RESET', Math.PI)).texts[0]!;
      close(text.rotation, 0);
      expect(text.horizontal).toBe('right');
      expect(text.x).toBeLessThan(10);
    }
    // Pointing down it reads from the right, as vertical text does (ISO 129, KiCad): turned to +π/2, ending at its point.
    const down = labelMark(label(PcbLabelKind.Local, 'A', -Math.PI / 2)).texts[0]!;
    close(down.rotation, Math.PI / 2);
    expect(down.horizontal).toBe('right');
    const up = labelMark(label(PcbLabelKind.Local, 'A', Math.PI / 2)).texts[0]!;
    close(up.rotation, Math.PI / 2);
    expect(up.horizontal).toBe('left');
  });

  it('draw a global label\'s tag, a pentagon pointing at its point', () => {
    const mark = labelMark(label(PcbLabelKind.Global, 'RESET'));
    expect(mark.lines).toHaveLength(5);
    expect(mark.lines[0].slice(0, 2)).toEqual([10, 20]);
    expect(mark.texts[0].x).toBeGreaterThan(Math.max(...mark.lines.flatMap(([x0, , x1]) => [x0, x1])));
  });

  it('draw each power glyph on its stem, with the name upright beyond it', () => {
    const ground = labelMark(label(PcbLabelKind.Power, 'GND', -Math.PI / 2, PcbPowerStyle.Ground));
    // The stem, then three bars getting shorter.
    expect(ground.lines).toHaveLength(4);
    const widths = ground.lines.slice(1).map(([x0, , x1]) => Math.abs(x1 - x0));
    expect(widths[0]).toBeGreaterThan(widths[1]);
    expect(widths[1]).toBeGreaterThan(widths[2]);
    expect(ground.texts[0].rotation).toBe(0);
    expect(ground.texts[0].horizontal).toBe('center');
    expect(ground.texts[0].y).toBeLessThan(20 - 1.27);
    expect(labelMark(label(PcbLabelKind.Power, 'VCC', Math.PI / 2, PcbPowerStyle.Bar)).lines).toHaveLength(2);
    expect(labelMark(label(PcbLabelKind.Power, 'VCC', Math.PI / 2, PcbPowerStyle.Arrow)).lines).toHaveLength(4);
    const circle = labelMark(label(PcbLabelKind.Power, 'VCC', Math.PI / 2, PcbPowerStyle.Circle));
    expect(circle.lines).toHaveLength(1);
    expect(circle.circles).toHaveLength(1);
  });

  it('give a mark\'s text as a TEXT aligned on its point', () => {
    const text = markTextEntity(labelMark(label(PcbLabelKind.Global, 'RESET', Math.PI)).texts[0]!);
    expect(text).toBeInstanceOf(TextEntity);
    expect(text.horizontalAlignment).toBe(TextHorizontalAlignment.Right);
    expect(text.alignmentPoint).toEqual(text.insertPoint);
  });
});

describe('the drafts', () => {
  it('make a junction, a no-connect flag and a label at their point', () => {
    expect(draftEntity({ kind: 'point', at: [1, 2], pcb: { kind: 'junction' } })).toBeInstanceOf(PcbJunction);
    expect(draftEntity({ kind: 'point', at: [1, 2], pcb: { kind: 'noConnect' } })).toBeInstanceOf(PcbNoConnect);
    const made = draftEntity({ kind: 'point', at: [1, 2], pcb: { kind: 'label', members: { name: 'GND', kind: PcbLabelKind.Power } } }) as PcbLabel;
    expect(made.name).toBe('GND');
    expect(made.kind).toBe(PcbLabelKind.Power);
    expect(made.location).toEqual(new XYZ(1, 2, 0));
  });
});

describe('the transforms', () => {
  it('move and turn the schematic entities, and turn a label\'s direction with it', () => {
    const turned = label(PcbLabelKind.Local, 'A');
    transformEntity(turned, rotationAbout([0, 0], Math.PI / 2));
    close(turned.location.x, -20);
    close(turned.location.y, 10);
    close(turned.rotation, Math.PI / 2);
    const junction = Object.assign(new PcbJunction(), { location: new XYZ(1, 1, 0) });
    transformEntity(junction, translation(2, 3));
    expect(junction.location).toEqual(new XYZ(3, 4, 0));
    const flag = Object.assign(new PcbNoConnect(), { location: new XYZ(1, 0, 0) });
    transformEntity(flag, mirrorAcross([0, 0], [0, 1]));
    close(flag.location.x, -1);
  });

  it('refuse to scale them', () => {
    for (const entity of [new PcbJunction(), new PcbNoConnect(), new PcbLabel()]) expect(() => transformEntity(entity, scalingAbout([0, 0], 2))).toThrow(TransformRefused);
  });
});

describe('a DXF', () => {
  for (const reader of ['whole', 'streamed'] as const) {
    it(`keeps them, a wire and the design's exclusions, read ${reader}`, () => {
      const { document, handles } = sheet();
      const bytes = writeDocumentDxf(document).data;
      const read = reader === 'whole' ? readCadFile(bytes).document : streamedImport(bytes, 'dxf');
      expect(records(read, handles)).toEqual(records(sheet().document, handles));
      expect(read.modelSpace()!.entities.some((entity) => entity.xDictionary?.get(PCB_ENTITY_RECORD) instanceof Object)).toBe(false);
    });
  }

  it('shows them as geometry a viewer draws: a filled ring, a cross, texts, the tag and the glyphs', () => {
    const read = readDxf(writeDocumentDxf(sheet().document).data).document;
    const model = read.modelSpace()!.entities;
    const polylines = model.filter((entity): entity is LwPolyline => entity instanceof LwPolyline);
    // The junction's dot: a closed ring as wide as its radius.
    expect(polylines.some((p) => p.isClosed && p.constantWidth === 0.5)).toBe(true);
    // The no-connect's cross: one open polyline of five points.
    expect(polylines.some((p) => !p.isClosed && p.vertices.length === 5)).toBe(true);
    expect(model.filter((entity) => entity instanceof TextEntity).map((text) => (text as TextEntity).value).sort()).toEqual(['+3V3', 'GND', 'RESET', 'SDA']);
    // The wire and the tag's, the stems' and the glyphs' strokes.
    expect(model.filter((entity) => entity instanceof Line).length).toBe(1 + 5 + 2 + 4);
  });
});

describe('records of schema 3 (§5.5 C9)', () => {
  it('lose a component copy\'s revision number, which libraryModified replaces', () => {
    const document = new CadDocument();
    const design = new PcbDesign();
    design.components.push(Object.assign(new PcbComponent(), { id: 1, name: 'R', libraryId: 'pcbcomponents/1' }));
    document.header.pcb = design;
    const stored = toRecords(document);
    // As P1 stored it: the old member, and the schema it had.
    const copies: Record<string, unknown>[] = [];
    const find = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(find);
      else if (value !== null && typeof value === 'object') {
        const members = value as Record<string, unknown>;
        if (members['$t'] === 'PcbComponent') copies.push(members);
        Object.values(members).forEach(find);
      }
    };
    find(stored.document);
    expect(copies).toHaveLength(1);
    delete copies[0]['libraryModified'];
    copies[0]['libraryRevision'] = 7;
    stored.schema = 3;

    const loaded = fromRecords(stored);
    expect(copies[0]).not.toHaveProperty('libraryRevision');
    const copy = loaded.header.pcb!.components[0];
    expect([copy.libraryId, copy.libraryModified]).toEqual(['pcbcomponents/1', '']);
    expect(copy).not.toHaveProperty('libraryRevision');
  });
});
