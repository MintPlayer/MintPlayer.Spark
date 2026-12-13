import { referenceKey, travelsWith, type BlockRecord, type CadDocument, type RecordObject } from '@mintplayer/mercator-cad';
import { areaOf, PROJECTED_CRS, transformPoint, type Vec2 } from '@mintplayer/mercator-core';
import { addBoxThrough, BlockBoxes, BoundsSink, DrawContext, importMeasure, type CellRecords, type PendingBlock } from '@mintplayer/mercator-render';

// What a conversion to another coordinate system needs beside the library's `DrawingConversion` (surveying PRD D26, M9): the map
// between the two systems in drawing units, the boxes of the blocks as they are, and a cell's records per entity.

/** The conversion the page asks for. */
export interface ConvertJob {
  /** The system the coordinates are in. */
  from: string;
  /** The one they go to. */
  to: string;
  /** The metres in one drawing unit: the systems count in metres. */
  metresPerUnit: number;
}

export type Box = readonly [number, number, number, number];

/** The map from one system to the other, in drawing units. It remembers whether a point fell outside NGI's grid. */
export class SystemMap {
  /** A point since the last `reset` had only the seven-parameter shift: 11 to 30 cm off (D20 of the main PRD). */
  outside = false;
  private readonly area: Box | null;

  constructor(private readonly job: ConvertJob) {
    const known = PROJECTED_CRS[job.from];
    this.area = known === undefined ? null : areaOf(known);
  }

  readonly point = ([x, y]: Vec2): Vec2 => {
    const k = this.job.metresPerUnit;
    const { point, approximate } = transformPoint(this.job.from, this.job.to, [x * k, y * k]);
    if (approximate) this.outside = true;
    return [point[0] / k, point[1] / k];
  };

  /** Whether a point lies where the system's coordinates lie. */
  readonly inArea = ([x, y]: Vec2): boolean => {
    if (this.area === null) return false;
    const k = this.job.metresPerUnit;
    const [x0, y0, x1, y1] = this.area;
    return x * k >= x0 && x * k <= x1 && y * k >= y0 && y * k <= y1;
  };
}

/** The boxes of a document's blocks by their records' handles, each worked out when it is asked for; null for an empty one. */
export function blockBoxesOf(document: CadDocument, context = new DrawContext(document)): (handle: string) => Box | null {
  const boxes = new BlockBoxes();
  const records = new Map(document.blockRecords.entries().map((record) => [record.handle.toString(16).toUpperCase(), record]));
  const measured = new Set<BlockRecord>();
  const measure = (record: BlockRecord): void => {
    // A block that reaches itself is cut there.
    if (measured.has(record)) return;
    measured.add(record);
    for (const entity of record.entities) {
      const pending: PendingBlock[] = [];
      const { box } = importMeasure(entity, context, boxes, pending);
      if (box !== null) boxes.add(record, box);
      for (const { record: inserted, matrix } of pending) {
        measure(inserted);
        const inner = boxes.boxOf(inserted);
        if (inner === undefined) continue;
        const sink = new BoundsSink();
        addBoxThrough(sink, inner, matrix);
        boxes.add(record, sink.bounds());
      }
    }
  };
  return (handle) => {
    const record = records.get(handle);
    if (record === undefined) return null;
    measure(record);
    return boxes.boxOf(record) ?? null;
  };
}

/** A cell's records per entity: each entity's own first, then what travels with it, in the cell's order. */
export function entitiesOf(cell: CellRecords): { owner: string; records: [string, RecordObject][] }[] {
  const all = new Map(cell);
  const groups = new Map<string, [string, RecordObject][]>();
  // An entity's own record is usually ahead of what travels with it, but a save may have put them the other way round.
  for (const [handle, record] of cell) if (typeof record['$k'] === 'number') groups.set(handle, [[handle, record]]);
  for (const [handle, record] of cell) {
    const entity = travelsWith(all, handle);
    if (entity !== null && entity !== handle) groups.get(entity)!.push([handle, record]);
  }
  return [...groups.values()].map((records) => ({ owner: referenceKey(records[0][1]['owner']) ?? '', records }));
}
