import { restoreAnimations } from './animation-xrecord';
import { restorePcb } from './pcb-xrecord';
import { CadDocument } from './generated/document';
import { readDwg } from './generated/io/dwg/dwgreader';
import { readDxf } from './generated/io/dxf/dxfreader';
import { Notification, NotificationType } from './generated/io/notification';
import { readPythagorasDrawing, type PytReadOptions } from './pythagoras/pyt-document';
import { CadRecords, RecordObject } from './records';

// The Mercator content on the wire (docs/mercator_PRD.md D13, D32, D33): an import goes up as the parts of an upload
// session (the app's streaming worker makes them, §5.14), and a drawing comes back with its head's records in chunks
// (`GET /api/mercator/drawings/{key}`). The server never parses a record; it keys each by its handle.

/** A file the import read: which format it was, the document, and what the reader noted. */
export interface CadFileRead {
  format: 'dwg' | 'dxf' | 'pyt';
  document: CadDocument;
  notifications: Notification[];
}

/**
 * Reads a DWG, a DXF (ASCII or binary) or a Pythagoras drawing by its first bytes, not by its name: a DWG starts with its
 * version (`AC1015`, …), a Pythagoras drawing with `SFS_ADW1`, or `SFS_ADW0` when it is an older one, a binary DXF with its
 * sentinel, an ASCII DXF with a group code. Anything else is refused. What a Pythagoras drawing cannot carry over is a
 * warning; it is built into `template`, the new-drawing template read (`PytReadOptions.document`), when given, with its point
 * labels on `labelLayers`.
 */
export function readCadFile(bytes: Uint8Array, options: { template?: CadDocument; labelLayers?: PytReadOptions['labelLayers'] } = {}): CadFileRead {
  let start = '';
  for (let i = 0; i < Math.min(bytes.length, 32); i++) start += String.fromCharCode(bytes[i]);
  // A shape's animation (#850 D15) travels in DXF and DWG as XRecords; it goes back into the model's members here, so every
  // import gets it and the records never see the XRecords.
  if (/^AC\d{4}/.test(start)) {
    const { document, notifications } = readDwg(bytes);
    restoreAnimations(document);
    restorePcb(document);
    return { format: 'dwg', document, notifications };
  }
  if (/^SFS_ADW[01]/.test(start)) {
    const { document, notes } = readPythagorasDrawing(bytes, { document: options.template, labelLayers: options.labelLayers });
    return { format: 'pyt', document, notifications: notes.map((note) => new Notification(NotificationType.Warning, note)) };
  }
  if (start.startsWith('AutoCAD Binary DXF') || /^(\xEF\xBB\xBF)?\s*\d+[ \t]*\r?\n/.test(start)) {
    const { document, notifications } = readDxf(bytes);
    restoreAnimations(document);
    restorePcb(document);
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

/** The head a save sends when new handles were taken (§5.36): the stored one, with the header's HANDSEED at `seed`. */
export function headWithSeed(head: ContentHead, seed: number): ContentHead {
  const header = head.document['header'];
  if (header === null || typeof header !== 'object' || Array.isArray(header)) throw new Error('The head has no header to raise the handle seed in.');
  return { ...head, document: { ...head.document, header: { ...(header as RecordObject), handleSeed: seed } } };
}

/**
 * A drawing made with New has no content yet: GET answers an empty head (`"head": {}`), no document and no records.
 * The viewer imports the new-drawing template (`templates/new-drawing.dxf`) into it before it opens it: our documents
 * start bare, and the template brings the standard tables and objects.
 */
export function isEmptyContent(content: DrawingContent): boolean {
  return content.head?.document === undefined;
}

/** The records of a drawing as GET answers them, for {@link fromRecords}. The chunks' grouping is the server's. */
export function recordsFromContent(content: DrawingContent): CadRecords {
  const records = new Map<string, RecordObject>();
  for (const chunk of Object.values(content.chunks)) {
    for (const [handle, record] of Object.entries(chunk)) records.set(handle, record);
  }
  return { schema: content.head.schema, document: content.head.document, records };
}
