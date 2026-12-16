import { BlockRecord } from '../generated/blocks/blockrecord';
import type { CadDocument } from '../generated/document';
import type { ExportSource } from '../export';
import { toRecords, travelsWith } from '../records';
import type { CadRecords, RecordObject } from '../records';

// A document as the server holds it for an export: the head, the block cells (one list) and each layout's entities in cells of
// `perCell` entities, contiguous by place, each cell with what travels with its entities (the same split export.test.ts makes).

const isLayout = (name: string): boolean => /^\*(model|paper)_space/i.test(name);

export function splitSource(document: CadDocument, perCell: number): ExportSource {
  const stored = toRecords(document);
  const records = new Map([...stored.records].map(([key, record]) => [key, JSON.parse(JSON.stringify(record)) as RecordObject]));
  const layouts = new Set(document.blockRecords.entries().filter((r: BlockRecord) => isLayout(r.name)).map((r: BlockRecord) => r.handle.toString(16).toUpperCase()));
  const head = new Map<string, RecordObject>();
  const blocks: [string, RecordObject][] = [];
  const byOwner = new Map<string, Map<number, [string, RecordObject][]>>();
  for (const [key, record] of records) {
    const entity = travelsWith(records, key);
    if (entity === null) {
      head.set(key, record);
      continue;
    }
    const owner = (records.get(entity)!['owner'] as { $h: string }).$h;
    if (!layouts.has(owner)) {
      blocks.push([key, record]);
      continue;
    }
    const place = Math.floor((records.get(entity)!['$k'] as number) / perCell);
    if (!byOwner.has(owner)) byOwner.set(owner, new Map());
    const places = byOwner.get(owner)!;
    if (!places.has(place)) places.set(place, []);
    places.get(place)!.push([key, record]);
  }
  const cells = new Map<string, [string, RecordObject][]>();
  const named = new Map<string, string[]>();
  for (const [owner, places] of byOwner) {
    named.set(owner, []);
    for (const place of [...places.keys()].sort((a, b) => a - b)) {
      const name = `${owner}:0:${place}:0`;
      named.get(owner)!.push(name);
      cells.set(name, places.get(place)!);
    }
  }
  const content: CadRecords = { schema: stored.schema, document: stored.document, records: head };
  return { head: content, blocks, layouts: named, handleSeed: document.header.handleSeed, cell: async (name) => cells.get(name)! };
}
