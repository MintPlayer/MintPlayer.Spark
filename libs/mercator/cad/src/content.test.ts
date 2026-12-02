import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion, CadDocument, DwgWriterConfiguration, DxfWriterConfiguration, readDxf, writeDwg, writeDxf,
} from './index';
import { DrawingContent, countEntities, gzipText, importLines, readCadFile, recordsFromContent } from './content';
import { RecordObject, fromRecords, recordSchema, toRecords } from './records';
import { unzip } from './testing/zip';

// The import (docs/mercator_PRD.md D13, D32, plan Stage 1 "the import worker"): a file to a CadDocument, to the
// server's import body, gzip'd; and a drawing's content, as GET answers it, back to the document.
const conformance = join(__dirname, '..', 'conformance');
const s4 = () => [...unzip(readFileSync(join(conformance, 's4-samples.zip')))].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

function write(document: CadDocument, version: ACadVersion, dwg: boolean): Uint8Array {
  document.header.version = version;
  return dwg ? writeDwg(document, new DwgWriterConfiguration()).data : writeDxf(document, false, new DxfWriterConfiguration()).data;
}

// What the server does with the body (DrawingService.ReplaceAsync, DrawingContentResult): the first value is the
// header, each further value is [handle, record], and GET answers the head with the records grouped in chunks. The
// chunk a record lands in is the server's business, so here every third record goes to another one.
function store(lines: string[]): { header: { version: number; entityCount: number }; content: DrawingContent } {
  const [first, ...rest] = lines;
  const header = JSON.parse(first) as { version: number; entityCount: number; head: DrawingContent['head'] };
  const chunks: DrawingContent['chunks'] = {};
  rest.forEach((line, i) => {
    const [handle, record] = JSON.parse(line) as [string, RecordObject];
    (chunks[String(i % 3)] ??= {})[handle] = record;
  });
  return { header, content: { head: header.head, chunks } };
}

describe('the import (D13, D32)', () => {
  it('reads a DXF and a DWG by their bytes, and refuses anything else', () => {
    const [, bytes] = s4()[0];
    const dxf = readCadFile(new Uint8Array(bytes));
    expect(dxf.format).toBe('dxf');

    const dwg = readCadFile(write(readDxf(new Uint8Array(bytes)).document, ACadVersion.AC1032, true));
    expect(dwg.format).toBe('dwg');
    expect(countEntities(dwg.document)).toBe(countEntities(dxf.document));

    expect(() => readCadFile(new TextEncoder().encode('%PDF-1.7\n'))).toThrow(/not a DWG or DXF/);
  });

  it('writes the server\'s body: a header, then one [handle, record] per line, upper-case hex', () => {
    const [, bytes] = s4()[0];
    const document = readDxf(new Uint8Array(bytes)).document;
    const lines = [...importLines(document, 7)];

    expect(lines.every((line) => line.endsWith('\n') && line.indexOf('\n') === line.length - 1)).toBe(true);
    const header = JSON.parse(lines[0]);
    expect(header).toEqual({ version: 7, entityCount: countEntities(document), head: { schema: recordSchema, document: expect.any(Object) } });
    const records = toRecords(readDxf(new Uint8Array(bytes)).document);
    expect(lines.length - 1).toBe(records.records.size);
    for (const line of lines.slice(1)) expect(JSON.parse(line)[0]).toMatch(/^[0-9A-F]+$/);
  });

  it('loads what GET answers back into a document that writes the same bytes, for every S4 sample', () => {
    const failures: string[] = [];
    for (const [name, bytes] of s4()) {
      const read = () => readDxf(new Uint8Array(bytes)).document;
      const { content } = store([...importLines(read(), 1)]);
      for (const [version, dwg] of [[ACadVersion.AC1032, true], [ACadVersion.AC1032, false]] as const) {
        const expected = write(read(), version, dwg);
        const actual = write(fromRecords(recordsFromContent(content)), version, dwg);
        if (Buffer.compare(Buffer.from(expected), Buffer.from(actual)) !== 0) failures.push(`${name} as ${dwg ? 'DWG' : 'DXF'}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('gzips the body as it streams, and the server reads back the same lines', async () => {
    const [, bytes] = s4()[0];
    const lines = [...importLines(readDxf(new Uint8Array(bytes)).document, 1)];
    const body = new Uint8Array(await new Response(gzipText(lines)).arrayBuffer());

    expect(body.length).toBeLessThan(lines.join('').length);
    expect(gunzipSync(body).toString('utf8')).toBe(lines.join(''));
  });
});
