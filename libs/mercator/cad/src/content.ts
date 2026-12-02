import { CadDocument } from './generated/document';
import { readDwg } from './generated/io/dwg/dwgreader';
import { readDxf } from './generated/io/dxf/dxfreader';
import { Notification } from './generated/io/notification';
import { CadRecords, RecordObject, encodeRecords } from './records';

// The Mercator content on the wire (docs/mercator_PRD.md D13, D32): an import goes up as one gzip'd body
// (`PUT /api/mercator/drawings/{key}/content`), and a drawing comes back with its records in chunks
// (`GET /api/mercator/drawings/{key}`). The server never parses a record; it keys each by its handle.

/** A file the import read: which format it was, the document, and what the reader noted. */
export interface CadFileRead {
  format: 'dwg' | 'dxf';
  document: CadDocument;
  notifications: Notification[];
}

/**
 * Reads a DWG or a DXF (ASCII or binary) by its first bytes, not by its name: a DWG starts with its version
 * (`AC1015`, …), a binary DXF with its sentinel, an ASCII DXF with a group code. Anything else is refused.
 */
export function readCadFile(bytes: Uint8Array): CadFileRead {
  let start = '';
  for (let i = 0; i < Math.min(bytes.length, 32); i++) start += String.fromCharCode(bytes[i]);
  if (/^AC\d{4}/.test(start)) {
    const { document, notifications } = readDwg(bytes);
    return { format: 'dwg', document, notifications };
  }
  if (start.startsWith('AutoCAD Binary DXF') || /^(\xEF\xBB\xBF)?\s*\d+[ \t]*\r?\n/.test(start)) {
    const { document, notifications } = readDxf(bytes);
    return { format: 'dxf', document, notifications };
  }
  throw new Error('The file is not a DWG or DXF drawing.');
}

/** The entities of every block record: model space, the layouts and the block definitions. The drawing list shows it. */
export function countEntities(document: CadDocument): number {
  let entities = 0;
  for (const record of document.blockRecords.entries()) entities += record.entities.length;
  return entities;
}

/** What the server keeps as a drawing's head, as the import sent it: the schema and the document's own members. */
export interface ContentHead {
  schema: number;
  document: RecordObject;
}

/** The part of `GET /api/mercator/drawings/{key}` that holds the content: the head and the records, chunk by chunk. */
export interface DrawingContent {
  head: ContentHead;
  chunks: Record<string, Record<string, RecordObject>>;
}

/**
 * The import body, line by line: first `{ version, entityCount, head }`, then each record as `[handle, record]`, every
 * value on its own line. The records are encoded as the lines are taken, so a caller that writes them out (gzip,
 * {@link gzipText}) never holds them all (D13).
 */
export function* importLines(document: CadDocument, version: number): Generator<string> {
  const entityCount = countEntities(document);
  const encoded = encodeRecords(document);
  const head: ContentHead = { schema: encoded.schema, document: encoded.document };
  yield `${JSON.stringify({ version, entityCount, head })}\n`;
  for (const [handle, record] of encoded.records) yield `${JSON.stringify([handle, record])}\n`;
}

/**
 * The text gzip'd as it is pulled: the pieces are taken about 64 K characters at a time, so a body of hundreds of
 * megabytes never exists uncompressed. Read it with `new Response(stream).blob()` and send it with
 * `Content-Encoding: gzip`.
 */
export function gzipText(pieces: Iterable<string>): ReadableStream<Uint8Array> {
  const iterator = pieces[Symbol.iterator]();
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      let batch = '';
      while (batch.length < 65536) {
        const next = iterator.next();
        if (next.done) {
          if (batch.length > 0) controller.enqueue(encoder.encode(batch));
          controller.close();
          return;
        }
        batch += next.value;
      }
      controller.enqueue(encoder.encode(batch));
    },
  }).pipeThrough(new CompressionStream('gzip')) as ReadableStream<Uint8Array>;
}

/** The records of a drawing as GET answers them, for {@link fromRecords}. The chunks' grouping is the server's. */
export function recordsFromContent(content: DrawingContent): CadRecords {
  const records = new Map<string, RecordObject>();
  for (const chunk of Object.values(content.chunks)) {
    for (const [handle, record] of Object.entries(chunk)) records.set(handle, record);
  }
  return { schema: content.head.schema, document: content.head.document, records };
}
