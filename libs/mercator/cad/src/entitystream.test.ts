import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BytesSource,
  DxfWriterConfiguration,
  EntityClasses,
  ImportStream,
  Notification,
  PartEncoder,
  RecordObject,
  encodeRecords,
  readDwg,
  readDxf,
  streamDwg,
  streamDxf,
  travelsWith,
  writeDxf,
} from './index';
import { addDrawOrder } from './testing/draworder';
import { unzip } from './testing/zip';

type Format = 'dxf' | 'dwg';

// D33: an import reads a drawing in two passes, the head and then the entities one at a time, and encodes each part on
// its own. Together the parts must be the records of the drawing read whole: the same records, places included.

const text = (lines: string[]) => new TextEncoder().encode(lines.join('\r\n') + '\r\n');
const header = (version: string) => ['  0', 'SECTION', '  2', 'HEADER', '  9', '$ACADVER', '  1', version, '  0', 'ENDSEC'];

interface Encoded {
  document: string;
  records: Map<string, string>;
  notifications: string[];
}

// Known difference (D33): where a drawing lacks a layer, line type or text style, the read makes one for the first
// object it builds that refers to it, and says which. The head's objects are built before the entities, so the two
// reads may name different objects.
const sortedMessages = (notifications: Notification[]) =>
  notifications
    .map((n) => `${n.type} ${n.message}`.replace(/^(.* table.*) for \S+ with handle \d+$/, '$1 for …'))
    .sort();

function whole(bytes: Uint8Array, format: Format): Encoded & { parsed: Map<string, RecordObject> } {
  const { document, notifications } = format === 'dwg' ? readDwg(bytes) : readDxf(bytes);
  const encoded = encodeRecords(document);
  const records = new Map<string, string>();
  const parsed = new Map<string, RecordObject>();
  for (const [key, record] of encoded.records) {
    records.set(key, JSON.stringify(record));
    parsed.set(key, record);
  }
  return { document: JSON.stringify(encoded.document), records, parsed, notifications: sortedMessages(notifications) };
}

function streamed(bytes: Uint8Array, window: number, format: Format) {
  const encoder = new PartEncoder();
  const records = new Map<string, string>();
  // The part each record came in: its entity's handle, or null for the head.
  const parts = new Map<string, string | null>();
  const add = (key: string, record: RecordObject, part: string | null) => {
    if (records.has(key)) throw new Error(`Record ${key} is in two parts.`);
    records.set(key, JSON.stringify(record));
    parts.set(key, part);
  };
  let entities = 0;
  let begun = 0;
  const stream = new ImportStream({
    begin: (document) => {
      begun++;
      expect(document.blockRecords.entries().every((record) => record.entities.length === 0)).toBe(true);
    },
    entity: (entity, _owner, place) => {
      entities++;
      const part = entity.handle.toString(16).toUpperCase();
      for (const [key, record] of encoder.entity(entity, place)) add(key, record, part);
    },
  });
  const { document, notifications } =
    // A DWG's objects through a cache of two pages, so that pages are let go and read again, and objects span two.
    format === 'dwg' ? streamDwg(new BytesSource(bytes), stream, 2) : streamDxf(new BytesSource(bytes), window, stream);
  expect(begun).toBe(1);
  expect(document.blockRecords.entries().every((record) => record.entities.length === 0)).toBe(true);
  const head = encoder.head(document);
  for (const [key, record] of head.records) add(key, record, null);
  return {
    document: JSON.stringify(head.document),
    records,
    parts,
    notifications: sortedMessages(notifications),
    entities,
    stubs: stream.classes.size,
  };
}

function expectSame(bytes: Uint8Array, window = bytes.length, format: Format = 'dxf') {
  const expected = whole(bytes, format);
  const actual = streamed(bytes, window, format);
  expect(actual.document).toBe(expected.document);
  const keys = (map: Map<string, string>) => [...map.keys()].sort();
  expect(keys(actual.records)).toEqual(keys(expected.records));
  for (const [key, record] of expected.records) expect(actual.records.get(key), key).toBe(record);
  // Each record came with the entity the cells put it with (travelsWith), or in the head.
  for (const [key, part] of actual.parts) expect(part, key).toBe(travelsWith(expected.parsed, key));
  expect(actual.notifications).toEqual(expected.notifications);
  return actual;
}

// The first S4 sample that can hold a draw order (testing/draworder.ts), given one and written as DXF.
function drawOrderedDxf(odd: boolean): Uint8Array {
  for (const [, bytes] of [...unzip(readFileSync(join(__dirname, '..', 'conformance', 's4-samples.zip')))].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const document = readDxf(new Uint8Array(bytes)).document;
    if (addDrawOrder(document, odd) === null) continue;
    const written = writeDxf(document, false, new DxfWriterConfiguration()).data;
    return typeof written === 'string' ? new TextEncoder().encode(written) : written;
  }
  throw new Error('No S4 sample has model space entities and a block with entities.');
}

describe('the stubs\' class table', () => {
  it('finds each class by handle, in any order, widening for large handles and many classes', () => {
    const classes = new EntityClasses();
    const expected = new Map<number, string>();
    for (let i = 0; i < 5000; i++) {
      const handle = ((i * 7919) % 5000) + 1;
      const name = `Class${i % 300}`;
      classes.add(handle, name);
      expected.set(handle, name);
    }
    classes.add(2 ** 40 + 3, 'Large');
    expected.set(2 ** 40 + 3, 'Large');
    expect(classes.size).toBe(5001);
    for (const [handle, name] of expected) expect(classes.classOf(handle)).toBe(name);
    expect(classes.classOf(6000)).toBeUndefined();
  });
});

describe('an import in two passes (D33)', () => {
  it('reads model space and a block, one entity at a time, at their places', () => {
    const bytes = text([
      ...header('AC1015'),
      '  0', 'SECTION', '  2', 'BLOCKS',
      '  0', 'BLOCK', '  5', '30', '100', 'AcDbEntity', '  8', '0', '100', 'AcDbBlockBegin', '  2', 'MARK', ' 70', '0',
      ' 10', '0', ' 20', '0', ' 30', '0', '  3', 'MARK',
      '  0', 'CIRCLE', '  5', '31', '100', 'AcDbEntity', '  8', '0', '100', 'AcDbCircle', ' 10', '0', ' 20', '0', ' 30', '0',
      ' 40', '1',
      '  0', 'ENDBLK', '  5', '32', '100', 'AcDbEntity', '  8', '0', '100', 'AcDbBlockEnd',
      '  0', 'ENDSEC',
      '  0', 'SECTION', '  2', 'ENTITIES',
      '  0', 'LINE', '  5', '40', '100', 'AcDbEntity', '  8', 'Walls', '100', 'AcDbLine', ' 10', '1', ' 20', '2', ' 30', '0',
      ' 11', '3', ' 21', '4', ' 31', '0',
      '  0', 'INSERT', '  5', '41', '100', 'AcDbEntity', '  8', '0', '100', 'AcDbBlockReference', '  2', 'MARK',
      ' 10', '5', ' 20', '6', ' 30', '0',
      '  0', 'POLYLINE', '  5', '42', '100', 'AcDbEntity', '  8', '0', '100', 'AcDb2dPolyline', ' 66', '1',
      ' 10', '0', ' 20', '0', ' 30', '0', ' 70', '1',
      '  0', 'VERTEX', '  5', '43', '100', 'AcDbEntity', '  8', '0', '100', 'AcDbVertex', '100', 'AcDb2dVertex',
      ' 10', '0', ' 20', '0', ' 30', '0',
      '  0', 'VERTEX', '  5', '44', '100', 'AcDbEntity', '  8', '0', '100', 'AcDbVertex', '100', 'AcDb2dVertex',
      ' 10', '1', ' 20', '1', ' 30', '0',
      '  0', 'SEQEND', '  5', '45', '100', 'AcDbEntity', '  8', '0',
      '  0', 'TEXT', '  5', '46', '100', 'AcDbEntity', '  8', '0', '100', 'AcDbText', ' 10', '7', ' 20', '8', ' 30', '0',
      ' 40', '2.5', '  1', 'P12',
      '  0', 'ENDSEC',
      '  0', 'EOF',
    ]);
    const result = expectSame(bytes);
    // The block's circle, then model space's line, insert, polyline (with its vertices and SEQEND) and text.
    expect(result.entities).toBe(5);
    expect(result.stubs).toBe(8);
    expect(JSON.parse(result.records.get('42')!)['$k']).toBe(2);
    expect(JSON.parse(result.records.get('43')!)['$k']).toBeUndefined();
  });

  it('reads an R12 drawing, whose entities name no owner and whose inserts carry their attributes', () => {
    const bytes = text([
      ...header('AC1009'),
      '  0', 'SECTION', '  2', 'ENTITIES',
      '  0', 'POINT', '  8', 'PTS', ' 10', '1', ' 20', '2', ' 30', '0',
      '  0', 'POINT', '  8', 'PTS', ' 10', '3', ' 20', '4', ' 30', '0',
      '  0', 'ENDSEC',
      '  0', 'EOF',
    ]);
    expectSame(bytes, 16);
  });

  // The draw order travels with the entities (D33): each brings its sorter, which the entities pass knows only as it
  // goes by, and the head's table keeps the rest at their positions.
  it('reads a draw order: each entity brings its sorter, and the table keeps what cannot travel', () => {
    for (const odd of [false, true]) {
      const bytes = drawOrderedDxf(odd);
      const result = expectSame(bytes, 4096);
      const travelled = [...result.records.values()].filter((record) => record.includes('"$d"')).length;
      expect(travelled, odd ? 'odd' : 'plain').toBeGreaterThanOrEqual(3);
      const table = [...result.records.values()].find((record) => record.includes('"$t":"SortEntitiesTable"'))!;
      expect(table.includes('"$p"'), odd ? 'odd' : 'plain').toBe(odd);
    }
  });

  const samples = process.env['MERCATOR_S4_SAMPLES'];
  const twins = ['AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032'];

  it.skipIf(!samples)('reads the samples, ASCII and binary, as the whole read does', () => {
    for (const twin of twins) {
      for (const kind of ['ascii', 'binary']) {
        const bytes = new Uint8Array(readFileSync(join(samples!, `sample_${twin}_${kind}.dxf`)));
        const result = expectSame(bytes, 4096);
        expect(result.entities, `${twin} ${kind}`).toBeGreaterThan(0);
      }
    }
  });

  it.skipIf(!samples)('reads the DWG samples as the whole read does, R14 chains and R2004+ lists alike', () => {
    for (const version of ['AC1014', ...twins]) {
      const bytes = new Uint8Array(readFileSync(join(samples!, `sample_${version}.dwg`)));
      const result = expectSame(bytes, bytes.length, 'dwg');
      expect(result.entities, version).toBeGreaterThan(0);
    }
  });
});
