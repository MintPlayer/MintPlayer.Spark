import { describe, expect, it } from 'vitest';
import {
  ANNOT_APP,
  TABLE_ID,
  AppId,
  Arc,
  AttributeEntity,
  BlockRecord,
  blockModelSpaceName,
  blockPaperSpaceName,
  CadDictionary,
  CadDocument,
  CadHeader,
  fromRecords,
  Group as CadGroup,
  writeDxf,
  writeKeyValues,
  Circle,
  convertEntity,
  DimensionLinear,
  DrawingConversion,
  ExtendedData,
  Insert,
  Layer,
  Leader,
  Line,
  lineForm,
  lineMarkOf,
  LwPolyline,
  LwPolylineVertex,
  MText,
  NORTH_TABLE,
  PartialDocument,
  readKeyValues,
  rotationAbout,
  scalingAbout,
  composeSimilarity,
  setLineMark,
  setPointQuality,
  Shape,
  Solid3D,
  SortEntitiesTable,
  SURVEY_APP,
  surveyPointInsert,
  TextEntity,
  toRecords,
  transformEntity,
  translation,
  travelsWith,
  UCS,
  Viewport,
  VPort,
  XY,
  XYZ,
  type CadRecords,
  type Entity,
  type PointFunction,
  type PointLabelStyle,
  type RecordObject,
} from './index';

// Converting a whole drawing's records (surveying PRD D26, M9): the entity groups as a cell holds them, and the head. The map
// stands for the grid: it moves everything 500 km east and 600 km north, and bends by 10 µm per m² around the survey's
// centre, so that no shape is left a similarity. It throws outside the area, which proves what stays is never asked about.

const [X0, Y0] = [150_000, 170_000];
const K = 1e-5;
const inArea = (p: readonly [number, number]): boolean => p[0] > 100_000 && p[0] < 300_000 && p[1] > 100_000 && p[1] < 300_000;
const shifted: PointFunction = (p) => {
  if (!inArea(p)) throw new Error(`The map was asked for ${p[0]}, ${p[1]}, which is outside its area.`);
  const [dx, dy] = [p[0] - X0, p[1] - Y0];
  return [p[0] + 500_000 + K * (dx * dx - dy * dy), p[1] + 600_000 + K * 2 * dx * dy];
};

type Group = [string, RecordObject][];

const keyOf = (handle: number): string => handle.toString(16).toUpperCase();

class Drawing {
  readonly document = new CadDocument();
  readonly layer = new Layer('0');
  readonly model = new BlockRecord(blockModelSpaceName);
  private next = 0x1000;

  constructor() {
    const tables = [this.document.appIds, this.document.blockRecords, this.document.layers, this.document.lineTypes, this.document.textStyles, this.document.dimensionStyles, this.document.ucss, this.document.views, this.document.vports];
    tables.forEach((table, i) => (table.handle = 1 + i));
    this.layer.handle = 0x10;
    this.document.layers.add(this.layer);
    this.model.handle = 0x11;
    this.document.blockRecords.add(this.model);
  }

  take = (): number => this.next++;

  block(name: string): BlockRecord {
    const block = new BlockRecord(name);
    block.handle = this.take();
    this.document.blockRecords.add(block);
    return block;
  }

  put<T extends Entity>(entity: T, block: BlockRecord = this.model): T {
    entity.handle = this.take();
    entity.owner = block;
    entity.layer = this.layer;
    for (const attribute of (entity as unknown as { attributes?: AttributeEntity[] }).attributes ?? []) {
      attribute.handle = this.take();
      attribute.owner = entity;
      attribute.layer = this.layer;
    }
    block.entities.push(entity);
    return entity;
  }
}

interface Run {
  readonly conversion: DrawingConversion;
  readonly partial: PartialDocument;
  readonly records: CadRecords;
  readonly head: CadRecords;
  readonly groups: ReadonlyMap<string, Group>;
  /** An entity's group by its handle. */
  group(entity: Entity): Group;
  /** The entity a converted group holds, decoded again. */
  decoded<T extends Entity>(group: Group): T;
}

function run(drawing: Drawing, boxes: ReadonlyMap<string, readonly [number, number, number, number]> = new Map(), map: PointFunction = shifted): Run {
  const records = toRecords(drawing.document);
  const partial = PartialDocument.open(records);
  const groups = new Map<string, Group>();
  const headRecords = new Map<string, RecordObject>();
  for (const [handle, record] of records.records) if (typeof record['$k'] === 'number') groups.set(handle, [[handle, record]]);
  for (const [handle, record] of records.records) {
    if (typeof record['$k'] === 'number') continue;
    const owner = travelsWith(records.records, handle);
    if (owner === null) headRecords.set(handle, record);
    else groups.get(owner)!.push([handle, record]);
  }
  const conversion = new DrawingConversion(partial, { point: map, inArea }, (key) => boxes.get(key) ?? null);
  return {
    conversion,
    partial,
    records,
    head: { schema: records.schema, document: records.document, records: headRecords },
    groups,
    group: (entity) => groups.get(keyOf(entity.handle))!,
    decoded: <T extends Entity>(group: Group) => partial.detached(group)[0] as T,
  };
}

const close = (actual: number, expected: number, digits = 6) => expect(actual).toBeCloseTo(expected, digits);

// The members to compare when two entities are alike: a reference to an owner, a layer or a block is no shape.
const SKIP = new Set(['owner', 'layer', 'block', 'style', 'xDictionary', 'extendedData', 'reactors', 'document', 'handle']);

/** Two values alike: numbers to a micrometre, arrays and objects member by member of the expected. */
function alike(actual: unknown, expected: unknown, path: string, depth = 0): void {
  if (typeof actual === 'number' && typeof expected === 'number') {
    expect(Math.abs(actual - expected) < 1e-6, `${path}: ${actual} against ${expected}`).toBe(true);
    return;
  }
  if (actual !== null && expected !== null && typeof actual === 'object' && typeof expected === 'object' && depth < 5) {
    for (const key of Object.keys(expected as object)) {
      if (!SKIP.has(key)) alike((actual as Record<string, unknown>)[key], (expected as Record<string, unknown>)[key], `${path}.${key}`, depth + 1);
    }
    return;
  }
  expect(actual, path).toEqual(expected);
}

const style: PointLabelStyle = { height: 0.5, layers: {} };

describe('DrawingConversion: an entity group', () => {
  // Where the map is a similarity, the group converts as `transformEntity` converts the entity it holds.
  const similar: PointFunction = (p) => {
    const m = composeSimilarity(translation(500_000, 600_000), rotationAbout([X0, Y0], 0.3));
    return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
  };
  const matrix = composeSimilarity(translation(500_000, 600_000), rotationAbout([X0, Y0], 0.3));

  const kinds: Record<string, (d: Drawing) => Entity> = {
    line: (d) => {
      const e = new Line();
      e.startPoint = new XYZ(X0 + 1, Y0 + 2, 7);
      e.endPoint = new XYZ(X0 + 30, Y0 + 25, 7);
      return d.put(e);
    },
    arc: (d) => {
      const e = new Arc();
      e.center = new XYZ(X0 + 12, Y0 + 7, 0);
      e.radius = 4;
      e.startAngle = 0.2;
      e.endAngle = 1;
      return d.put(e);
    },
    circle: (d) => {
      const e = new Circle();
      e.center = new XYZ(X0 + 12, Y0 + 7, 0);
      e.radius = 4;
      return d.put(e);
    },
    polyline: (d) => {
      const e = new LwPolyline();
      e.vertices = [new LwPolylineVertex(new XY(X0, Y0)), new LwPolylineVertex(new XY(X0 + 40, Y0)), new LwPolylineVertex(new XY(X0 + 40, Y0 + 30))];
      e.vertices[0].bulge = 0.5;
      return d.put(e);
    },
    text: (d) => {
      const e = new TextEntity();
      e.value = 'ABC';
      e.insertPoint = new XYZ(X0 + 3, Y0 + 4, 0);
      e.alignmentPoint = new XYZ(X0 + 3, Y0 + 4, 0);
      e.height = 1.5;
      e.rotation = 0.1;
      return d.put(e);
    },
    mtext: (d) => {
      const e = new MText();
      e.insertPoint = new XYZ(X0 + 3, Y0 + 4, 0);
      e.alignmentPoint = new XYZ(1, 0, 0);
      e.height = 2;
      e.rectangleWidth = 6;
      return d.put(e);
    },
    insert: (d) => {
      const block = d.block('SYMBOL');
      const e = new Insert();
      e.block = block;
      e.insertPoint = new XYZ(X0 + 2, Y0 + 3, 0);
      e.rotation = 0.3;
      e.yScale = 1.5;
      const attribute = new AttributeEntity();
      attribute.value = 'P1';
      attribute.insertPoint = new XYZ(X0 + 3, Y0 + 4, 0);
      attribute.alignmentPoint = new XYZ(X0 + 3, Y0 + 4, 0);
      attribute.height = 0.5;
      e.attributes = [attribute];
      return d.put(e);
    },
  };

  for (const [name, make] of Object.entries(kinds)) {
    it(`converts a ${name} as transformEntity does under a similarity`, () => {
      const drawing = new Drawing();
      const entity = make(drawing);
      const run1 = run(drawing, new Map(), similar);
      const group = run1.group(entity);
      const expected = run1.decoded<Entity>(group);
      transformEntity(expected, matrix);
      const { records, entity: converted } = run1.conversion.entity(group);
      expect(converted).not.toBeNull();
      expect(records.length).toBe(group.length);
      alike(run1.decoded(records), expected, name);
      expect(run1.conversion.report.largest?.deviation ?? 0).toBeLessThan(1e-6);
    });
  }

  it('keeps the place and the draw order of every record exactly', () => {
    const drawing = new Drawing();
    const first = kinds['line'](drawing);
    const second = kinds['circle'](drawing);
    const dictionary = new CadDictionary();
    dictionary.handle = 0x30;
    dictionary.owner = drawing.model;
    drawing.model.xDictionary = dictionary;
    const table = new SortEntitiesTable();
    table.handle = 0x31;
    table.blockOwner = drawing.model;
    dictionary.add('ACAD_SORTENTS', table);
    [second, first].forEach((entity, i) => table.add(entity, 0x40 + i));
    const r = run(drawing);
    for (const entity of [first, second]) {
      const group = r.group(entity);
      const out = r.conversion.entity(group).records;
      expect(out[0][1]['$k']).toBe(group[0][1]['$k']);
      expect(out[0][1]['$d']).toEqual(group[0][1]['$d']);
      expect(group[0][1]['$d']).toBeDefined();
      expect(out[0][1]['center'] ?? out[0][1]['startPoint']).not.toEqual(group[0][1]['center'] ?? group[0][1]['startPoint']);
    }
  });

  it('leaves out what cannot be converted, and counts it by type', () => {
    const drawing = new Drawing();
    const body = drawing.put(new Solid3D());
    const r = run(drawing);
    expect(r.conversion.entity(r.group(body)).records).toEqual([]);
    expect(r.conversion.report.refused).toEqual([{ typeName: body.objectName(), reason: expect.any(String), count: 1 }]);
    expect(DrawingConversion.unconvertible('Solid3D')).toBe(true);
    expect(r.conversion.report.converted).toBe(0);
  });

  it('reports the largest deviation, with the entity it was', () => {
    const drawing = new Drawing();
    const small = new Circle();
    small.center = new XYZ(X0, Y0, 0);
    small.radius = 1;
    const large = new Circle();
    large.center = new XYZ(X0, Y0, 0);
    large.radius = 50;
    drawing.put(small);
    drawing.put(large);
    const r = run(drawing);
    for (const entity of [small, large]) r.conversion.entity(r.group(entity));
    expect(r.conversion.report.converted).toBe(2);
    expect(r.conversion.report.largest?.handle).toBe(keyOf(large.handle));
    // Its radius is r, its image r ± k·r²: 2.5 cm for 50 m.
    close(r.conversion.report.largest!.deviation, K * 50 * 50, 3);
  });
});

describe('DrawingConversion: what refers to places', () => {
  it('moves a node link\'s place with its vertex, exactly', () => {
    const drawing = new Drawing();
    const line = new LwPolyline();
    line.vertices = [0, 1, 2].map((i) => new LwPolylineVertex(new XY(X0 + i * 100, Y0 + (i % 2) * 70)));
    line.extendedData = [
      new ExtendedData(new AppId('MERCATOR'), [
        { tag: 'ExtendedDataInteger16', value: 0 },
        { tag: 'ExtendedDataString', value: 'J1' },
        { tag: 'ExtendedDataCoordinate', value: new XYZ(X0, Y0, 0) },
        { tag: 'ExtendedDataInteger16', value: 2 },
        { tag: 'ExtendedDataString', value: 'J2' },
        { tag: 'ExtendedDataCoordinate', value: new XYZ(X0 + 200, Y0, 0) },
      ]),
    ];
    drawing.put(line);
    const r = run(drawing);
    const moved = r.decoded<LwPolyline>(r.conversion.entity(r.group(line)).records);
    const places = moved.extendedData![0].records.filter((record) => record.tag === 'ExtendedDataCoordinate').map((record) => (record as { value: XYZ }).value);
    expect([places[0].x, places[0].y]).toEqual([moved.vertices[0].location.x, moved.vertices[0].location.y]);
    expect([places[1].x, places[1].y]).toEqual([moved.vertices[2].location.x, moved.vertices[2].location.y]);
    expect(places[0].x).toBeGreaterThan(600_000);
  });

  it('writes a coded line\'s form again only when it matched its shape before', () => {
    const drawing = new Drawing();
    const make = (form: (vertices: LwPolylineVertex[]) => string): LwPolyline => {
      const line = new LwPolyline();
      line.vertices = [0, 1, 2].map((i) => new LwPolylineVertex(new XY(X0 + i * 100, Y0 + (i % 2) * 70)));
      line.vertices[0].bulge = 0.4;
      setLineMark(line, { code: 'GEB', form: form(line.vertices), beside: null });
      return drawing.put(line);
    };
    const shapeOf = (line: LwPolyline) => line.vertices.map((v): [number, number, number] => [v.location.x, v.location.y, v.bulge]);
    const kept = make((v) => lineForm(v.map((x): [number, number, number] => [x.location.x, x.location.y, x.bulge]), false, false));
    const byHand = make(() => '3:changed-by-hand');
    const r = run(drawing);
    const was = lineMarkOf(r.decoded<LwPolyline>(r.group(kept)))!.form;
    const now = r.decoded<LwPolyline>(r.conversion.entity(r.group(kept)).records);
    expect(lineMarkOf(now)!.form).toBe(lineForm(shapeOf(now), false, false));
    expect(lineMarkOf(now)!.form).not.toBe(was);
    expect(lineMarkOf(r.decoded<LwPolyline>(r.conversion.entity(r.group(byHand)).records))!.form).toBe('3:changed-by-hand');
  });

  it('converts another application\'s places (1011), turns its directions (1013), and leaves 1010 as it is', () => {
    const drawing = new Drawing();
    const line = new Line();
    line.startPoint = new XYZ(X0 + 50, Y0 + 50, 0);
    line.endPoint = new XYZ(X0 + 60, Y0 + 50, 0);
    line.extendedData = [
      new ExtendedData(new AppId('OTHER'), [
        { tag: 'ExtendedDataWorldCoordinate', value: new XYZ(X0 + 5, Y0 + 5, 3) },
        { tag: 'ExtendedDataWorldCoordinate', value: new XYZ(5, 5, 3) },
        { tag: 'ExtendedDataCoordinate', value: new XYZ(X0 + 5, Y0 + 5, 3) },
        { tag: 'ExtendedDataDirection', value: new XYZ(1, 0, 0) },
      ]),
    ];
    drawing.put(line);
    const r = run(drawing);
    const out = r.decoded<Line>(r.conversion.entity(r.group(line)).records).extendedData![0].records as { tag: string; value: XYZ }[];
    close(out[0].value.x, shifted([X0 + 5, Y0 + 5])[0], 9);
    expect(out[0].value.z).toBe(3);
    expect([out[1].value.x, out[1].value.y]).toEqual([5, 5]);
    expect([out[2].value.x, out[2].value.y]).toEqual([X0 + 5, Y0 + 5]);
    expect(Math.hypot(out[3].value.x, out[3].value.y)).toBeCloseTo(1, 9);
    expect(out[3].value.y).toBeGreaterThan(0);
  });

  it('keeps a survey point\'s number, code, height, marks and the place of its labels beside it', () => {
    const drawing = new Drawing();
    const block = drawing.block('SURVEYPOINT');
    const point = surveyPointInsert({ number: '12', code: 'GB', height: 8.123 }, [X0 + 40, Y0 + 20], block, style);
    setPointQuality(point, { fixed: true, horizontal: 0.012, vertical: 0.02 });
    drawing.put(point);
    const r = run(drawing);
    const before = r.decoded<Insert>(r.group(point));
    const after = r.decoded<Insert>(r.conversion.entity(r.group(point)).records);
    expect(after.attributes.map((a) => a.value)).toEqual(before.attributes.map((a) => a.value));
    expect(readKeyValues(after, SURVEY_APP)).toEqual(readKeyValues(before, SURVEY_APP));
    expect(after.xScale).toBe(before.xScale);
    for (let i = 0; i < before.attributes.length; i++) {
      const [a, b] = [before.attributes[i].insertPoint, after.attributes[i].insertPoint];
      const [dx, dy] = [a.x - before.insertPoint.x, a.y - before.insertPoint.y];
      const [ex, ey] = [b.x - after.insertPoint.x, b.y - after.insertPoint.y];
      // The offset is only turned, so a label keeps its distance and its form's meaning, whatever the map does there.
      close(Math.hypot(ex, ey), Math.hypot(dx, dy), 9);
      expect(after.attributes[i].height).toBe(before.attributes[i].height);
    }
  });
});

describe('DrawingConversion: blocks', () => {
  const setup = () => {
    const drawing = new Drawing();
    const map = drawing.block('MAP');
    const content = new Line();
    content.startPoint = new XYZ(X0, Y0, 0);
    content.endPoint = new XYZ(X0 + 100, Y0 + 50, 0);
    drawing.put(content, map);
    const symbol = drawing.block('SYMBOL');
    const stroke = new Line();
    stroke.startPoint = new XYZ(0, 0, 0);
    stroke.endPoint = new XYZ(1, 0, 0);
    drawing.put(stroke, symbol);
    const boxes = new Map([
      [keyOf(map.handle), [X0, Y0, X0 + 100, Y0 + 50] as const],
      [keyOf(symbol.handle), [0, 0, 1, 0] as const],
    ]);
    return { drawing, map, symbol, content, stroke, boxes };
  };

  it('converts the content of a block that holds a map, and leaves a symbol\'s alone', () => {
    const { drawing, content, stroke, boxes } = setup();
    const r = run(drawing, boxes);
    const converted = r.decoded<Line>(r.conversion.entity(r.group(content)).records);
    close(converted.startPoint.x, shifted([X0, Y0])[0], 9);
    const group = r.group(stroke);
    expect(r.conversion.entity(group).records).toBe(group);
  });

  it('leaves an insert of a converted block at the origin exactly the identity', () => {
    const { drawing, map, boxes } = setup();
    const insert = new Insert();
    insert.block = map;
    insert.insertPoint = new XYZ(0, 0, 0);
    drawing.put(insert);
    const r = run(drawing, boxes);
    const out = r.decoded<Insert>(r.conversion.entity(r.group(insert)).records);
    expect([out.insertPoint.x, out.insertPoint.y, out.rotation, out.xScale, out.yScale]).toEqual([0, 0, 0, 1, 1]);
  });

  it('places a moved and turned insert of a converted block so that its centre lands on the image of the old one', () => {
    const { drawing, map, boxes } = setup();
    const insert = new Insert();
    insert.block = map;
    insert.insertPoint = new XYZ(10, 20, 0);
    insert.rotation = 0.2;
    drawing.put(insert);
    const r = run(drawing, boxes);
    const out = r.decoded<Insert>(r.conversion.entity(r.group(insert)).records);
    const c: [number, number] = [X0 + 50, Y0 + 25];
    const placed = (ins: Insert, p: readonly [number, number]): [number, number] => {
      const [cos, sin] = [Math.cos(ins.rotation), Math.sin(ins.rotation)];
      const [x, y] = [ins.xScale * p[0], ins.yScale * p[1]];
      return [ins.insertPoint.x + cos * x - sin * y, ins.insertPoint.y + sin * x + cos * y];
    };
    const old = placed(insert, c);
    const expected = shifted(old);
    const actual = placed(out, shifted(c));
    close(actual[0], expected[0], 9);
    close(actual[1], expected[1], 9);
  });

  it('converts an insert of a symbol at its insertion point, by the map\'s rotation and scale there', () => {
    const { drawing, symbol, boxes } = setup();
    const insert = new Insert();
    insert.block = symbol;
    insert.insertPoint = new XYZ(X0 + 100, Y0 + 100, 0);
    drawing.put(insert);
    const r = run(drawing, boxes);
    const out = r.decoded<Insert>(r.conversion.entity(r.group(insert)).records);
    const image = shifted([X0 + 100, Y0 + 100]);
    close(out.insertPoint.x, image[0], 9);
    // z → z + k(z − z0)²: its derivative there is 1 + 2k·(100 + 100i). The symbol's scale stays exactly 1.
    expect(out.xScale).toBe(1);
    close(out.rotation, Math.atan2(2 * K * 100, 1 + 2 * K * 100), 7);
  });
});

describe('DrawingConversion: what is left out', () => {
  it('leaves a left out solid out of its group and its draw order, so the drawing opens again and exports', () => {
    const drawing = new Drawing();
    const line = new Line();
    line.startPoint = new XYZ(X0, Y0, 0);
    line.endPoint = new XYZ(X0 + 10, Y0, 0);
    drawing.put(line);
    const solid = drawing.put(new Solid3D());
    const root = new CadDictionary();
    root.handle = drawing.take();
    const groups = new CadDictionary();
    groups.handle = drawing.take();
    groups.owner = root;
    root.add('ACAD_GROUP', groups);
    const group = new CadGroup();
    group.handle = drawing.take();
    group.owner = groups;
    group.name = 'PAIR';
    group.entities = [line, solid];
    groups.add('PAIR', group);
    drawing.document.rootDictionary = root;
    const dictionary = new CadDictionary();
    dictionary.handle = drawing.take();
    dictionary.owner = drawing.model;
    drawing.model.xDictionary = dictionary;
    const table = new SortEntitiesTable();
    table.handle = drawing.take();
    table.blockOwner = drawing.model;
    dictionary.add('ACAD_SORTENTS', table);
    [solid, line].forEach((entity, i) => table.add(entity, 0x40 + i));

    const r = run(drawing);
    // The pipeline's order: the entities, then the head.
    const out = new Map<string, RecordObject>();
    for (const group of r.groups.values()) for (const [handle, record] of r.conversion.entity(group).records) out.set(handle, record);
    expect(r.conversion.report.refused.map((item) => item.count)).toEqual([1]);
    const head = r.conversion.head(r.head, null);
    for (const [handle, record] of head.records) out.set(handle, record);
    const reopened = fromRecords({ schema: head.schema, document: head.document, records: out });
    const kept = [...reopened.rootDictionary!.entries()];
    expect(kept.length).toBeGreaterThan(0);
    expect(reopened.modelSpace()!.entities.length).toBe(1);
    const members = (reopened.modelSpace()!.entities[0] as Line).startPoint.x;
    expect(members).toBeGreaterThan(600_000);
    expect(writeDxf(reopened).data.length).toBeGreaterThan(0);
    // And no record of the group still names the solid.
    expect(JSON.stringify([...out.values()])).not.toContain('"$h":"' + keyOf(solid.handle) + '"');
  });
});

describe('DrawingConversion: viewports', () => {
  it('moves what a viewport shows and keeps its place and scale on the sheet exactly', () => {
    const drawing = new Drawing();
    const paper = drawing.block(blockPaperSpaceName);
    const viewport = new Viewport();
    viewport.center = new XYZ(148.5, 105, 0);
    viewport.width = 297;
    viewport.height = 210;
    viewport.viewHeight = 500;
    viewport.viewTarget = new XYZ(X0 + 50, Y0 + 30, 0);
    viewport.viewCenter = new XY(20, 10);
    viewport.twistAngle = 0;
    drawing.put(viewport, paper);
    const r = run(drawing);
    const out = r.decoded<Viewport>(r.conversion.entity(r.group(viewport)).records);
    expect([out.center.x, out.center.y, out.width, out.height, out.viewHeight]).toEqual([148.5, 105, 297, 210, 500]);
    const target = shifted([X0 + 50, Y0 + 30]);
    const centre = shifted([X0 + 70, Y0 + 40]);
    close(out.viewTarget.x, target[0], 9);
    close(out.viewCenter.x, centre[0] - target[0], 9);
    close(out.viewCenter.y, centre[1] - target[1], 9);
    expect(out.twistAngle).toBeGreaterThan(0);
    expect(out.twistAngle).toBeLessThan(1e-3);
  });

  it('keeps a twisted view\'s picture: two model points land on the same sheet places to within the map\'s scale error', () => {
    const drawing = new Drawing();
    const paper = drawing.block(blockPaperSpaceName);
    const viewport = new Viewport();
    viewport.center = new XYZ(148.5, 105, 0);
    viewport.width = 297;
    viewport.height = 210;
    viewport.viewHeight = 500;
    viewport.viewTarget = new XYZ(X0 + 50, Y0 + 30, 0);
    viewport.viewCenter = new XY(20, 10);
    viewport.twistAngle = 0.4;
    drawing.put(viewport, paper);
    const r = run(drawing);
    const out = r.decoded<Viewport>(r.conversion.entity(r.group(viewport)).records);
    // The DXF convention: the view is twisted counterclockwise, so the picture turns clockwise by the twist.
    // sheet = sheet centre + R(-twist) · (model point - the view's centre) · (sheet height / view height).
    const onSheet = (v: Viewport, p: readonly [number, number]): [number, number] => {
      const [cx, cy] = [v.viewTarget.x + v.viewCenter.x, v.viewTarget.y + v.viewCenter.y];
      const [dx, dy] = [p[0] - cx, p[1] - cy];
      const [cos, sin, k] = [Math.cos(-v.twistAngle), Math.sin(-v.twistAngle), v.height / v.viewHeight];
      return [v.center.x + k * (cos * dx - sin * dy), v.center.y + k * (sin * dx + cos * dy)];
    };
    const [a, b]: [[number, number], [number, number]] = [[X0 + 20, Y0 + 10], [X0 + 90, Y0 + 70]];
    const before = [onSheet(viewport, a), onSheet(viewport, b)];
    const after = [onSheet(out, shifted(a)), onSheet(out, shifted(b))];
    const angle = (p: [number, number][]) => Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]);
    // A wrong sign would turn the sheet's picture by twice the map's rotation, about 4e-3; the scale error leaves it at 1e-5.
    expect(Math.abs(angle(after) - angle(before))).toBeLessThan(5e-5);
    // The positions themselves differ by the map's scale error (about 2e-3 of the distance from the centre) and no more.
    for (let i = 0; i < 2; i++) expect(Math.hypot(after[i][0] - before[i][0], after[i][1] - before[i][1])).toBeLessThan(0.1);
  });

  it('leaves the other entities of paper space as they are', () => {
    const drawing = new Drawing();
    const paper = drawing.block(blockPaperSpaceName);
    const text = new TextEntity();
    text.value = 'title';
    text.insertPoint = new XYZ(20, 20, 0);
    drawing.put(text, paper);
    const r = run(drawing);
    const group = r.group(text);
    expect(r.conversion.entity(group).records).toBe(group);
  });
});

describe('DrawingConversion: the head', () => {
  const build = () => {
    const drawing = new Drawing();
    const header = drawing.document.header as CadHeader;
    header.modelSpaceInsertionBase = new XYZ(X0, Y0, 0);
    header.modelSpaceExtMin = new XYZ(X0, Y0, 0);
    header.modelSpaceExtMax = new XYZ(X0 + 10, Y0 + 10, 0);
    header.modelSpaceOrigin = new XYZ(X0 + 20, Y0 + 20, 0);
    const survey = new UCS('SURVEY');
    survey.handle = drawing.take();
    survey.origin = new XYZ(X0 + 100, Y0 + 100, 0);
    drawing.document.ucss.add(survey);
    const local = new UCS('LOCAL');
    local.handle = drawing.take();
    local.origin = new XYZ(5, 6, 0);
    drawing.document.ucss.add(local);
    const port = new VPort('*Active');
    port.handle = drawing.take();
    port.target = new XYZ(X0 + 50, Y0 + 30, 0);
    port.center = new XY(20, 10);
    port.viewHeight = 80;
    drawing.document.vports.add(port);
    return { drawing, survey, local, port };
  };

  it('moves the header\'s places, states the extents again and leaves paper space and the origin alone', () => {
    const { drawing } = build();
    const r = run(drawing);
    const out = r.conversion.head(r.head, [650_000, 770_000, 650_100, 770_100]);
    const header = out.document['header'] as RecordObject;
    const before = r.head.document['header'] as RecordObject;
    close((header['modelSpaceInsertionBase'] as RecordObject)['x'] as number, shifted([X0, Y0])[0], 9);
    expect(header['modelSpaceExtMin']).toMatchObject({ x: 650_000, y: 770_000 });
    expect(header['modelSpaceExtMax']).toMatchObject({ x: 650_100, y: 770_100 });
    close((header['modelSpaceOrigin'] as RecordObject)['x'] as number, shifted([X0 + 20, Y0 + 20])[0], 9);
    // The axes were the defaults; the origin moved, so they are written, turned by the rotation there.
    expect((header['modelSpaceXAxis'] as RecordObject)['y']).toBeGreaterThan(0);
    expect(header['modelSpaceLimitsMin']).toEqual(before['modelSpaceLimitsMin']);
    expect(header['paperSpaceExtMin']).toEqual(before['paperSpaceExtMin']);
    expect(out.document).not.toBe(r.head.document);
  });

  it('converts a UCS and a VPORT in the area, and leaves one at the origin', () => {
    const { drawing, survey, local, port } = build();
    const r = run(drawing);
    const out = r.conversion.head(r.head, null);
    const ucs = out.records.get(keyOf(survey.handle))!;
    close((ucs['origin'] as RecordObject)['x'] as number, shifted([X0 + 100, Y0 + 100])[0], 9);
    expect(ucs['xAxis']).toBeDefined();
    expect(out.records.get(keyOf(local.handle))).toBe(r.head.records.get(keyOf(local.handle)));
    const view = out.records.get(keyOf(port.handle))!;
    const target = shifted([X0 + 50, Y0 + 30]);
    close((view['target'] as RecordObject)['x'] as number, target[0], 9);
    expect(view['viewHeight']).toBe(80);
    expect(view['twistAngle']).toBeGreaterThan(0);
    expect(r.head.records.get(keyOf(port.handle))!['twistAngle']).toBeUndefined();
  });
});

describe('convertEntity: the kinds transform.ts has no rule for', () => {
  const sim: PointFunction = (p) => [1.6 * p[0] - 1.2 * p[1] + 100, 1.2 * p[0] + 1.6 * p[1] - 50];
  const m = composeSimilarity(translation(100, -50), composeSimilarity(scalingAbout([0, 0], 2), rotationAbout([0, 0], Math.atan2(0.6, 0.8))));

  it('converts a linear dimension\'s points and rotation, and keeps what it says', () => {
    const dimension = new DimensionLinear();
    dimension.definitionPoint = new XYZ(10, 0, 0);
    dimension.firstPoint = new XYZ(0, 0, 0);
    dimension.secondPoint = new XYZ(10, 0, 0);
    dimension.textMiddlePoint = new XYZ(5, 2, 0);
    dimension.measurement = 12.345;
    dimension.text = '12.345';
    convertEntity(dimension, sim);
    expect(m[0] * 10 + m[4]).toBeCloseTo(dimension.secondPoint.x, 9);
    expect(dimension.rotation).toBeCloseTo(Math.atan2(0.6, 0.8), 9);
    expect([dimension.measurement, dimension.text]).toEqual([12.345, '12.345']);
    expect(dimension.textMiddlePoint.x).toBeCloseTo(1.6 * 5 - 1.2 * 2 + 100, 9);
  });

  it('converts a leader and a shape', () => {
    const leader = new Leader();
    leader.vertices = [new XYZ(1, 1, 0), new XYZ(5, 3, 0)];
    leader.textHeight = 2;
    convertEntity(leader, sim);
    expect(leader.vertices[1].x).toBeCloseTo(1.6 * 5 - 1.2 * 3 + 100, 9);
    expect(leader.textHeight).toBe(2);
    const shape = new Shape();
    shape.insertionPoint = new XYZ(1, 1, 0);
    shape.size = 3;
    convertEntity(shape, sim);
    expect(shape.size).toBe(3);
    expect(shape.rotation).toBeCloseTo(Math.atan2(0.6, 0.8), 9);
  });
});

describe('DrawingConversion: a table, a legend, a north arrow, a scale bar (annotation PRD D29: one block each)', () => {
  // Its shapes stand round zero in its block and its place is its insert's, so only the insert goes through the map.
  const placed = (drawing: Drawing, name: string, id: string): { block: BlockRecord; label: TextEntity; insert: Insert } => {
    const block = drawing.block(name);
    const label = new TextEntity();
    label.insertPoint = new XYZ(2, 1, 0);
    label.height = 2.5;
    label.value = 'N';
    drawing.put(label, block);
    const insert = new Insert();
    insert.block = block;
    insert.insertPoint = new XYZ(X0 + 10, Y0 + 50, 0);
    writeKeyValues(insert, ANNOT_APP, { [TABLE_ID]: id });
    drawing.put(insert);
    return { block, label, insert };
  };

  it('moves and turns a table with the drawing, and leaves the shapes in its block as they are', () => {
    const drawing = new Drawing();
    const table = placed(drawing, '*U1', 't1');
    const r = run(drawing);
    const put = r.decoded<Insert>(r.conversion.entity(r.group(table.insert)).records);
    close(put.insertPoint.x, shifted([X0 + 10, Y0 + 50])[0], 9);
    close(put.insertPoint.y, shifted([X0 + 10, Y0 + 50])[1], 9);
    expect(put.rotation).toBeGreaterThan(1e-4);
    expect(put.xScale).toBe(1);
    const label = r.decoded<TextEntity>(r.conversion.entity(r.group(table.label)).records);
    expect([label.insertPoint.x, label.insertPoint.y, label.height]).toEqual([2, 1, 2.5]);
  });

  it('moves a north arrow without turning it: it points at the north of the new grid', () => {
    const drawing = new Drawing();
    const north = placed(drawing, '*U1', `${NORTH_TABLE}`);
    const r = run(drawing);
    const put = r.decoded<Insert>(r.conversion.entity(r.group(north.insert)).records);
    close(put.insertPoint.x, shifted([X0 + 10, Y0 + 50])[0], 9);
    expect(put.rotation).toBe(0);
  });
});

describe('DrawingConversion: a dimension and its picture (annotation PRD D28)', () => {
  it('moves the points of the dimension and the content of its anonymous block by the same map', () => {
    const drawing = new Drawing();
    const picture = drawing.block('*D1');
    const stroke = new Line();
    stroke.startPoint = new XYZ(X0, Y0, 0);
    stroke.endPoint = new XYZ(X0 + 10, Y0, 0);
    drawing.put(stroke, picture);
    const dimension = new DimensionLinear();
    dimension.definitionPoint = new XYZ(X0 + 10, Y0 + 2, 0);
    dimension.firstPoint = new XYZ(X0, Y0, 0);
    dimension.secondPoint = new XYZ(X0 + 10, Y0, 0);
    dimension.textMiddlePoint = new XYZ(X0 + 5, Y0 + 2, 0);
    dimension.measurement = 10;
    dimension.text = '';
    dimension.block = picture;
    drawing.put(dimension);
    const boxes = new Map([[keyOf(picture.handle), [X0, Y0, X0 + 10, Y0 + 2] as const]]);
    const r = run(drawing, boxes);
    const moved = r.decoded<DimensionLinear>(r.conversion.entity(r.group(dimension)).records);
    const drawn = r.decoded<Line>(r.conversion.entity(r.group(stroke)).records);
    // The picture lands where the dimension's own first point lands: no picture is left at the old place.
    close(drawn.startPoint.x, moved.firstPoint.x, 9);
    close(drawn.startPoint.y, moved.firstPoint.y, 9);
    expect(moved.block?.handle).toBe(picture.handle);
    expect(moved.text).toBe('');
  });
});

// The 100,000 survey points of the plan (surveying PRD M9): timed when SPARK_CONVERT_BENCH is set, as the sweep never needs it.
describe.skipIf(process.env['SPARK_CONVERT_BENCH'] === undefined)('DrawingConversion: 100,000 survey points', () => {
  it('converts them in a few seconds', () => {
    const drawing = new Drawing();
    const block = drawing.block('SURVEYPOINT');
    const point = surveyPointInsert({ number: '1', code: 'GB', height: 8.123 }, [X0, Y0], block, style);
    drawing.put(point);
    const r = run(drawing);
    const proto = r.group(point);
    const started = performance.now();
    for (let i = 0; i < 100_000; i++) {
      const group: Group = proto.map(([handle, record]) => [handle, structuredClone(record)]);
      const at = group[0][1]['insertPoint'] as RecordObject;
      at['x'] = X0 + (i % 400) * 0.5;
      at['y'] = Y0 + Math.floor(i / 400) * 0.5;
      r.conversion.entity(group);
    }
    const seconds = (performance.now() - started) / 1000;
    process.stdout.write(`SPARK_CONVERT_BENCH: 100,000 survey points in ${seconds.toFixed(2)} s\n`);
    expect(r.conversion.report.converted).toBe(100_000);
  });
});
