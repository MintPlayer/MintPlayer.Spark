import { toRecords, travelsWith, type BlockRecord, type CadRecords, type RecordObject } from '@mintplayer/mercator-cad';
import type { Invented } from '../../../../../../../../../libs/mercator/plot/src/testing/invented';
import type { PlotHost } from './plot-source';

// Splits an invented drawing the way the server does, for the plot's specs: the head and the blocks in memory, a layout's entities in cells.

const isLayout = (name: string): boolean => /^\*(model|paper)_space/i.test(name);

// An invented drawing has no handles: every object it reaches gets one, as a file's objects have.
export function giveHandles(root: object): void {
  const seen = new Set<object>();
  let next = 1;
  const walk = (value: unknown): void => {
    if (typeof value !== 'object' || value === null || seen.has(value)) return;
    seen.add(value);
    const holder = value as { handle?: unknown };
    if (typeof holder.handle === 'number' && holder.handle === 0) holder.handle = next++;
    if (value instanceof Map) for (const item of value.values()) walk(item);
    else if (Array.isArray(value)) for (const item of value) walk(item);
    else for (const item of Object.values(value)) walk(item);
  };
  walk(root);
}

export function hostOf(d: Invented, perCell: number, leaveUnsaved = false): PlotHost & { opened: string[] } {
  giveHandles(d.document);
  const stored = toRecords(d.document);
  const records = new Map([...stored.records].map(([key, record]) => [key, JSON.parse(JSON.stringify(record)) as RecordObject]));
  const layouts = new Set(d.document.blockRecords.entries().filter((r: BlockRecord) => isLayout(r.name)).map((r: BlockRecord) => r.handle.toString(16).toUpperCase()));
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
  const unsaved = new Map<string, [string, RecordObject][]>();
  for (const [owner, places] of byOwner) {
    named.set(owner, []);
    const order = [...places.keys()].sort((a, b) => a - b);
    order.forEach((place, i) => {
      // The last cell stands for edits that are not saved: no cell holds it, the session does.
      if (leaveUnsaved && i === order.length - 1) {
        unsaved.set(owner, places.get(place)!);
        return;
      }
      const name = `${owner}:0:${place}:0`;
      named.get(owner)!.push(name);
      cells.set(name, places.get(place)!);
    });
  }
  const content: CadRecords = { schema: stored.schema, document: stored.document, records: head };
  const opened: string[] = [];
  return {
    key: 'drawing-1',
    opened,
    drawingScale: () => 500,
    head: () => ({ head: content, blocks }),
    layouts: () => named,
    cell: async (name) => {
      opened.push(name);
      return cells.get(name)!;
    },
    unsaved: (owner) => unsaved.get(owner) ?? [],
  };
}

