import { BytesSource, fromRecords, ImportStream, PartEncoder, StreamedRestore, streamDwg, streamDxf, type CadDocument, type RecordObject } from '../index';

/**
 * A file as the app's import reads it (Mercator's `stream-import.worker.ts`, docs/mercator_PRD.md D33): the two passes of `streamDxf`
 * or `streamDwg`, Mercator's own members restored as the parts come (`StreamedRestore`), each part encoded, and the drawing read back
 * from the records, through JSON as a stored drawing is. A DXF is read through a window of 4 kB, so it comes in slices.
 */
export function streamedImport(bytes: Uint8Array, format: 'dxf' | 'dwg'): CadDocument {
  const encoder = new PartEncoder();
  const restore = new StreamedRestore();
  const records = new Map<string, RecordObject>();
  const stream = new ImportStream({
    begin: (document) => restore.begin(document),
    entity: (entity, _owner, place) => {
      const kept = restore.entity(entity);
      if (kept === null) return;
      for (const [key, record] of encoder.entity(kept, place)) records.set(key, record);
    },
  });
  const { document } = format === 'dwg' ? streamDwg(new BytesSource(bytes), stream, 2) : streamDxf(new BytesSource(bytes), 4096, stream);
  const head = encoder.head(document);
  for (const [key, record] of head.records) records.set(key, record);
  const json = new Map([...records].map(([key, record]) => [key, JSON.parse(JSON.stringify(record)) as RecordObject]));
  return fromRecords({ schema: head.schema, document: JSON.parse(JSON.stringify(head.document)), records: json });
}
