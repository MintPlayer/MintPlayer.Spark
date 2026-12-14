import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion, CadDocument, DwgWriterConfiguration, DxfWriterConfiguration, readDxf, writeDwg, writeDxf,
} from './index';
import { DrawingContent, countEntities, headWithSeed, isEmptyContent, readCadFile, recordsFromContent } from './content';
import { oldDrawing, oldPoint } from './pythagoras/pyt-old-synthetic';
import { drawingBytes, objectStream, point, settingsStream } from './pythagoras/pyt-synthetic';
import { NotificationType } from './generated/io/notification';
import { CadRecords, RecordObject, fromRecords, toRecords } from './records';
import { unzip } from './testing/zip';

// The content (docs/mercator_PRD.md D13, D32): a file to a CadDocument, and a drawing's content, as GET answers it,
// back to the document.
const conformance = join(__dirname, '..', 'conformance');
const s4 = () => [...unzip(readFileSync(join(conformance, 's4-samples.zip')))].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

function write(document: CadDocument, version: ACadVersion, dwg: boolean): Uint8Array {
  document.header.version = version;
  return dwg ? writeDwg(document, new DwgWriterConfiguration()).data : writeDxf(document, false, new DxfWriterConfiguration()).data;
}

// What GET answers (DrawingContentResult): the head, and the records as JSON grouped in chunks. The chunk a record
// lands in is the server's business, so here every third record goes to another one.
function store(records: CadRecords): DrawingContent {
  const chunks: DrawingContent['chunks'] = {};
  let i = 0;
  for (const [handle, record] of records.records) (chunks[String(i++ % 3)] ??= {})[handle] = JSON.parse(JSON.stringify(record)) as RecordObject;
  return JSON.parse(JSON.stringify({ head: { schema: records.schema, document: records.document }, chunks })) as DrawingContent;
}

describe('the import (D13, D32)', () => {
  it('reads a DXF and a DWG by their bytes, and refuses anything else', () => {
    const [, bytes] = s4()[0];
    const dxf = readCadFile(new Uint8Array(bytes));
    expect(dxf.format).toBe('dxf');

    const dwg = readCadFile(write(readDxf(new Uint8Array(bytes)).document, ACadVersion.AC1032, true));
    expect(dwg.format).toBe('dwg');
    expect(countEntities(dwg.document)).toBe(countEntities(dxf.document));

    const pyt = readCadFile(drawingBytes([settingsStream(['Alpha'], 0), objectStream(1, [point(1, 10, 20, 1, 0)])]));
    expect(pyt.format).toBe('pyt');
    expect(pyt.document.modelSpace()!.entities).toHaveLength(1);

    // One of before Pythagoras 15 (#831).
    const old = readCadFile(oldDrawing(120, { layers: ['Alpha'], objects: [oldPoint({ seq: 1, at: [10, 20] })] }));
    expect(old.format).toBe('pyt');
    expect(old.document.modelSpace()!.entities).toHaveLength(1);

    expect(() => readCadFile(new TextEncoder().encode('%PDF-1.7\n'))).toThrow(/not a DWG or DXF/);
  });

  it('keys every record by its handle in upper-case hex, as the server requires', () => {
    const [, bytes] = s4()[0];
    const records = toRecords(readDxf(new Uint8Array(bytes)).document);
    expect(records.records.size).toBeGreaterThan(0);
    for (const handle of records.records.keys()) expect(handle).toMatch(/^[1-9A-F][0-9A-F]*$/);
  });

  it('loads what GET answers back into a document that writes the same bytes, for every S4 sample', () => {
    const failures: string[] = [];
    for (const [name, bytes] of s4()) {
      const read = () => readDxf(new Uint8Array(bytes)).document;
      const content = store(toRecords(read()));
      for (const [version, dwg] of [[ACadVersion.AC1032, true], [ACadVersion.AC1032, false]] as const) {
        const expected = write(read(), version, dwg);
        const actual = write(fromRecords(recordsFromContent(content)), version, dwg);
        if (Buffer.compare(Buffer.from(expected), Buffer.from(actual)) !== 0) failures.push(`${name} as ${dwg ? 'DWG' : 'DXF'}`);
      }
    }
    expect(failures).toEqual([]);
  });
});

describe('a save\'s head (§5.36)', () => {
  it('is the stored head with the header\'s handle seed raised, and nothing else changed', () => {
    const [, bytes] = s4()[0];
    const records = toRecords(readDxf(new Uint8Array(bytes)).document);
    const content = store(records);
    const before = fromRecords(recordsFromContent(content)).header.handleSeed;

    const raised = headWithSeed(content.head, before + 7);
    expect(fromRecords(recordsFromContent({ ...content, head: raised })).header.handleSeed).toBe(before + 7);
    // The stored head is not touched, and the rest of the raised one is the stored one's.
    expect(fromRecords(recordsFromContent(content)).header.handleSeed).toBe(before);
    const strip = (head: DrawingContent['head']) => JSON.stringify({ ...head, document: { ...head.document, header: { ...(head.document['header'] as RecordObject), handleSeed: 0 } } });
    expect(strip(raised)).toBe(strip(content.head));
  });
});

describe('a new drawing: made with New, it has no content yet', () => {
  it('is told by its empty head, as GET answers it', () => {
    expect(isEmptyContent({ head: {} as DrawingContent['head'], chunks: {} })).toBe(true);
    const [, bytes] = s4()[0];
    expect(isEmptyContent(store(toRecords(readDxf(new Uint8Array(bytes)).document)))).toBe(false);
  });

  it('starts from the template, which the viewer imports into it: the standard tables, no entity', () => {
    const { format, document, notifications } = readCadFile(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf'))));
    expect(format).toBe('dxf');
    expect(notifications.filter((n) => n.type === NotificationType.Error)).toEqual([]);
    expect(document.modelSpace()).not.toBeNull();
    expect(document.paperSpace()).not.toBeNull();
    expect(document.layer('0')).not.toBeNull();
    expect(document.layouts().map((layout) => layout.name).sort()).toEqual(['Layout1', 'Model']);
    expect(countEntities(document)).toBe(0);
    // Stored and opened as the import stores it, it is a document with its model space.
    const opened = fromRecords(recordsFromContent(store(toRecords(document))));
    expect(opened.modelSpace()).not.toBeNull();
  });

  it('builds a Pythagoras drawing into the template, so it can be stored: alone its tables have no handles', () => {
    const template = () => readCadFile(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
    const bytes = drawingBytes([settingsStream(['Alpha'], 0), objectStream(1, [point(1, 10, 20, 1, 0)])]);
    expect(() => toRecords(readCadFile(bytes).document)).toThrow(/without a handle/);
    const { document } = readCadFile(bytes, { template: template() });
    const opened = fromRecords(recordsFromContent(store(toRecords(document))));
    expect(opened.modelSpace()!.entities).toHaveLength(1);
    expect(opened.layouts().map((layout) => layout.name).sort()).toEqual(['Layout1', 'Model']);
    expect(opened.layers.entries().map((l) => l.name)).toContain('Alpha');
    // The template's own entries are used, not doubled.
    expect(opened.layers.entries().filter((l) => l.name === '0')).toHaveLength(1);
    expect(opened.blockRecords.entries().filter((b) => b.name.toLowerCase() === '*model_space')).toHaveLength(1);
  });
});
