import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as library from './index';
import {
  ACadVersion, CadDocument, CadObject, DwgWriterConfiguration, DxfWriterConfiguration, readDwg, readDxf, writeDwg,
  writeDxf,
} from './index';
import {
  CadRecords, PartialDocument, RecordObject, RecordShapes, RecordValue, describeRecordSchema, fromRecords,
  recordMigrationCount, recordSchema, storedClassName, toRecords, travelsWith,
} from './records';
import { unzip } from './testing/zip';

// The Mercator format (docs/mercator_PRD.md D32). The proof: a document goes to records, through JSON, and back, and
// the DWG and DXF files written from both are the same bytes. The S4 corpus runs everywhere, the twins where
// MERCATOR_S4_SAMPLES names ACadSharp's samples.
const conformance = join(__dirname, '..', 'conformance');
const twins = process.env['MERCATOR_S4_SAMPLES'];

type Target = [name: string, version: ACadVersion, dwg: boolean];
const targets: Target[] = [
  ['DWG R2000', ACadVersion.AC1015, true],
  ['DWG 2004', ACadVersion.AC1018, true],
  ['DWG 2010', ACadVersion.AC1024, true],
  ['DWG 2013', ACadVersion.AC1027, true],
  ['DWG 2018', ACadVersion.AC1032, true],
  ['DXF R2000', ACadVersion.AC1015, false],
  ['DXF 2018', ACadVersion.AC1032, false],
];

// The records as the server stores them: JSON.
const toJson = (records: CadRecords): string =>
  JSON.stringify({ schema: records.schema, document: records.document, records: [...records.records] });

function fromJson(json: string): CadRecords {
  const parsed = JSON.parse(json) as { schema: number; document: RecordObject; records: [string, RecordObject][] };
  return { schema: parsed.schema, document: parsed.document, records: new Map(parsed.records) };
}

function write(document: CadDocument, [, version, dwg]: Target): Uint8Array | string {
  document.header.version = version;
  try {
    return dwg ? writeDwg(document, new DwgWriterConfiguration()).data
      : writeDxf(document, false, new DxfWriterConfiguration()).data;
  } catch (error) {
    return `throws: ${error instanceof Error ? error.message : String(error)}`;
  }
}

// Where two writes differ: nothing when they are the same.
function difference(a: Uint8Array | string, b: Uint8Array | string): string | null {
  if (typeof a === 'string' || typeof b === 'string') return a === b ? null : `${String(a).slice(0, 80)} / ${String(b).slice(0, 80)}`;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) if (a[i] !== b[i]) return `byte ${i} of ${a.length} / ${b.length}`;
  return a.length === b.length ? null : `lengths ${a.length} / ${b.length}`;
}

// The proof for one drawing: the loaded document stores the same records, and writes the same files, as the one read.
// Each write starts from a fresh read and a fresh load: a writer may change the document it writes.
function prove(name: string, read: () => CadDocument, with_: Target[]): string[] {
  const json = toJson(toRecords(read()));
  const again = toJson(toRecords(fromRecords(fromJson(json))));
  const failures: string[] = [];
  if (again !== json) {
    let at = 0;
    while (at < json.length && json[at] === again[at]) at++;
    failures.push(`${name}: the records differ at ${at}: ${json.slice(at - 40, at + 40)} / ${again.slice(at - 40, at + 40)}`);
  }
  for (const target of with_) {
    const different = difference(write(read(), target), write(fromRecords(fromJson(json)), target));
    if (different !== null) failures.push(`${name} as ${target[0]}: ${different}`);
  }
  return failures;
}

const s4 = () => [...unzip(readFileSync(join(conformance, 's4-samples.zip')))].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

const key = (handle: number): string => handle.toString(16).toUpperCase();

// Every { $h } a stored value holds.
function* referencesIn(value: RecordValue): Generator<{ [key: string]: RecordValue }> {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) yield* referencesIn(item);
    return;
  }
  if ('$h' in value) {
    yield value;
    return;
  }
  for (const item of Object.values(value)) yield* referencesIn(item);
}

describe('records (D32)', () => {
  it('round-trips every S4 sample, so that every target writes the same bytes', () => {
    const failures: string[] = [];
    for (const [name, bytes] of s4()) failures.push(...prove(name, () => readDxf(new Uint8Array(bytes)).document, targets));
    expect(failures).toEqual([]);
  });

  it.skipIf(!twins)('round-trips the twins, so that their own version and DXF 2018 write the same bytes', () => {
    const failures: string[] = [];
    const offered = new Set(targets.filter(([, , dwg]) => dwg).map(([, version]) => version));
    for (const file of readdirSync(twins!).filter((f) => /^sample_AC10\d\d(\.dwg|_ascii\.dxf|_binary\.dxf)$/.test(f)).sort()) {
      const bytes = new Uint8Array(readFileSync(join(twins!, file)));
      const read = () => (file.endsWith('.dwg') ? readDwg(bytes) : readDxf(bytes)).document;
      const version = read().header.version;
      const own: Target = [`its own ${file.endsWith('.dwg') ? 'DWG' : 'DXF'} version`,
        offered.has(version) ? version : ACadVersion.AC1032, file.endsWith('.dwg')];
      failures.push(...prove(file, read, [own, targets[6]]));
    }
    expect(failures).toEqual([]);
    // 21 drawings, each read, stored, loaded and written four times: 16 to 30 s.
  }, 120_000);

  // D33: a block record's entities are spread over cells, so no record lists them.
  it('stores no entity list in a block record: each entity holds its owner and its place', () => {
    let listed = 0;
    for (const [, bytes] of s4()) {
      const document = readDxf(new Uint8Array(bytes)).document;
      const records = toRecords(document).records;
      for (const block of document.blockRecords.entries()) {
        expect(records.get(key(block.handle))!['entities']).toBeUndefined();
        block.entities.forEach((entity, i) => expect(records.get(key(entity.handle))!['$k']).toBe(i));
        listed += block.entities.length;
      }
    }
    expect(listed).toBeGreaterThan(100);
  });

  // D33: a reference that can lead from one cell into another names its target's class, so a partial document can
  // hold a stub of the right class until the target's cell loads.
  it('names the class of every reference that can lead out of its cell', () => {
    let crossing = 0;
    for (const [, bytes] of s4()) {
      const records = toRecords(readDxf(new Uint8Array(bytes)).document).records;
      for (const [handle, record] of records) {
        const from = travelsWith(records, handle);
        for (const [member, value] of Object.entries(record)) {
          if (member === 'owner') continue;
          for (const reference of referencesIn(value)) {
            const to = travelsWith(records, reference['$h'] as string);
            if (to === null || to === from) continue;
            crossing++;
            expect(reference['$t'], `${record.$t}.${member} > ${reference['$h']}`).toBe(records.get(reference['$h'] as string)!.$t);
          }
        }
      }
    }
    expect(crossing).toBeGreaterThan(0);
  });

  // D33: a view loads the head, then the cells it shows, one at a time. Here every sample's entities go into two cells,
  // by their place; whatever order they load in, the document ends up as a whole load gives it.
  it('loads a head and then cells, holding a stub for what is not loaded yet, and ends as a whole load', () => {
    const failures: string[] = [];
    let stubbed = 0;
    for (const [name, bytes] of s4()) {
      const records = fromJson(toJson(toRecords(readDxf(new Uint8Array(bytes)).document)));
      const cellOf = (handle: string): number => {
        const entity = travelsWith(records.records, handle);
        return entity === null ? -1 : (records.records.get(entity)!['$k'] as number) % 2;
      };
      const cells: [string, RecordObject][][] = [[], [], []];
      for (const [handle, record] of records.records) cells[cellOf(handle) + 1].push([handle, record]);
      for (const order of [[0, 1], [1, 0]]) {
        const partial = PartialDocument.open({ schema: records.schema, document: records.document, records: new Map(cells[0]) });
        partial.load(cells[order[0] + 1]);
        for (const [handle, record] of cells[order[1] + 1]) {
          if (partial.isLoaded(handle)) failures.push(`${name}: ${handle} loaded before its cell`);
          const stub = partial.stub(handle);
          if (stub !== undefined) {
            stubbed++;
            if (storedClassName(stub) !== record.$t) failures.push(`${name}: ${handle}'s stub is a ${storedClassName(stub)}`);
          }
        }
        const stubs = cells[order[1] + 1].map(([handle]) => partial.stub(handle));
        partial.load(cells[order[1] + 1]);
        cells[order[1] + 1].forEach(([handle], i) => {
          if (stubs[i] !== undefined && partial.object(handle) !== stubs[i]) failures.push(`${name}: ${handle}'s stub was replaced`);
        });
        const loaded = toJson(toRecords(partial.document));
        if (loaded !== toJson(records)) failures.push(`${name}: cells ${order.join(', ')} end as other records`);
        const different = difference(write(partial.document, targets[4]), write(fromRecords(fromJson(toJson(records))), targets[4]));
        if (different !== null) failures.push(`${name}, cells ${order.join(', ')}, as DWG 2018: ${different}`);
      }
    }
    expect(failures).toEqual([]);
    expect(stubbed).toBeGreaterThan(0);
  });

  // Schema 1 (D32) listed each block record's entities and named no reference's class: its records load the same.
  it('upgrades schema 1 records: block records listed their entities, and references named no class', () => {
    const failures: string[] = [];
    for (const [name, bytes] of s4()) {
      const current = toJson(toRecords(readDxf(new Uint8Array(bytes)).document));
      const old = fromJson(current);
      old.schema = 1;
      const lists = new Map<string, [number, string][]>();
      for (const [handle, record] of old.records) {
        for (const reference of referencesIn(record)) delete reference['$t'];
        if (typeof record['$k'] !== 'number') continue;
        const block = (record['owner'] as { $h: string }).$h;
        if (!lists.has(block)) lists.set(block, []);
        lists.get(block)!.push([record['$k'] as number, handle]);
        delete record['$k'];
      }
      for (const [handle, record] of old.records) {
        if (record.$t === 'BlockRecord') record['entities'] = (lists.get(handle) ?? []).sort(([a], [b]) => a - b).map(([, h]) => ({ $h: h }));
      }
      if (toJson(toRecords(fromRecords(old))) !== current) failures.push(name);
    }
    expect(failures).toEqual([]);
  });

  // A rename or removal, or a changed default, needs a new schema and a migration (records.ts).
  it('lists every stored class\'s members and defaults, and refuses a breaking change without a migration', () => {
    const { classes, variants } = storable();
    // What the samples store is within what the declarations reach, so reading them works.
    const shapes: RecordShapes = { classes: new Set(), variants: new Set() };
    for (const [, bytes] of s4()) toRecords(readDxf(new Uint8Array(bytes)).document, shapes);
    expect([...shapes.classes].filter((name) => !classes.has(name))).toEqual([]);
    const declared = new Set([...variants].map((v) => v.replace(/^\w+\.(\w+) \{ (.*) \}$/, (_, tag: string, body: string) =>
      `${tag}: ${['tag', ...(body === '' ? [] : body.split('; ').map((m) => m.split(':')[0]))].join(', ')}`)));
    expect([...shapes.variants].filter((v) => !declared.has(v))).toEqual([]);
    const current = describeRecordSchema(classes, variants);
    const path = join(conformance, 'records-schema.golden.txt');
    const golden = existsSync(path) ? readFileSync(path, 'utf8').replace(/\r\n/g, '\n') : '';
    if (golden !== '') {
      const goldenSchema = Number(/^schema (\d+)/.exec(golden)![1]);
      if (goldenSchema === recordSchema) {
        const now = new Set(entries(current));
        const lost = entries(golden).filter((entry) => !now.has(entry));
        expect(lost, 'renamed, removed or changed: move recordSchema and add a migration').toEqual([]);
      } else {
        expect(goldenSchema).toBeLessThan(recordSchema);
        expect(recordMigrationCount()).toBe(recordSchema - 1);
      }
    }
    if (process.env['SPARK_UPDATE_GOLDEN']) writeFileSync(path, current);
    else expect(current).toBe(golden);
  });
});

// What a document can hold, from the generated declarations (types are TypeScript's alone, so reflection cannot see
// them). It starts from CadDocument and every class with a handle, then follows each field's declared type, its base
// class and each union's variants (as "Union.Tag { member: type; ... }", the members after the tag) to every class
// and variant they name.
function storable(): { classes: Set<string>; variants: Set<string> } {
  const fieldTypes = new Map<string, string[]>();
  const unions = new Map<string, string[]>();
  const generated = join(__dirname, 'generated');
  for (const file of readdirSync(generated, { recursive: true }) as string[]) {
    if (!file.endsWith('.ts')) continue;
    const text = readFileSync(join(generated, file), 'utf8');
    for (const [, name, base, body] of text.matchAll(/^export (?:abstract )?class (\w+)(?:<[^\n{]*?>)?(?: extends (\w+)[^\n{]*)? \{\n([\s\S]*?)^\}/gm)) {
      const fields = [...body.matchAll(/^ {4}(?:readonly )?\w+\??: (.+?)(?: = .*)?;$/gm)].map(([, type]) => type);
      fieldTypes.set(name, [base ?? '', ...fields]);
    }
    for (const [, union, body] of text.matchAll(/^export type (\w+) = (\{ tag: .*);$/gm)) {
      unions.set(union, [...body.matchAll(/\{ tag: "(\w+)"(?:; (.*?))? \}(?= \||$)/g)]
        .map(([, tag, members]) => `${union}.${tag} { ${members ?? ''} }`));
    }
  }
  const classes = new Set<string>(['CadDocument']);
  for (const [name, value] of Object.entries(library)) {
    if (typeof value === 'function' && value.prototype instanceof CadObject) classes.add(name);
  }
  // A field of a base type holds its subclasses too.
  const subclasses = new Map<string, string[]>();
  for (const [name, [base]] of fieldTypes) if (base !== '') subclasses.set(base, [...(subclasses.get(base) ?? []), name]);
  const add = (name: string): void => {
    if (classes.has(name)) return;
    classes.add(name);
    for (const subclass of subclasses.get(name) ?? []) add(subclass);
  };
  const variants = new Set<string>();
  const follow = (types: string): void => {
    for (const word of types.match(/\w+/g) ?? []) {
      if (fieldTypes.has(word)) add(word);
      for (const variant of unions.get(word) ?? []) {
        if (variants.has(variant)) continue;
        variants.add(variant);
        follow(variant.slice(variant.indexOf('{')));
      }
    }
  };
  // The set grows while it is iterated, so the classes it gains are followed too.
  for (const name of classes) for (const types of fieldTypes.get(name) ?? []) follow(types);
  return { classes, variants };
}

// A schema description's entries: each class, and each of its members with its default.
function entries(description: string): string[] {
  const result: string[] = [];
  let type = '';
  for (const line of description.split('\n').slice(1)) {
    if (line === '') continue;
    if (line.startsWith('  ')) result.push(`${type}.${line.trim()}`);
    else result.push(type = line);
  }
  return result;
}
