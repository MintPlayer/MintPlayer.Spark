import { codedLineOf, CodedLineIndex, isCornerLine, mayBeCodedLine, type IndexedLine } from './coded-lines';
import type { Operation } from './edits';
import { SURVEY_APP } from './mercator-xdata';
import { nextNumber } from './point-numbers';
import { recordKeyValues } from './record-xdata';
import type { RecordObject, RecordValue } from './records';
import { pointHeight, pointLabelOf, pointMarksOf, pointQualityOf, pointSourceOf, type PointLabel, type PointMarks, type PointQuality, type PointSource } from './survey-points';

// Where a drawing's survey points are (docs/mercator_surveying_PRD.md D3). Cells load with the view, so a number can only be
// found by reading every cell once. The index reads the records, not entities: only the lines that can hold a point are
// parsed, which is what keeps a drawing of a million shapes at seconds (F12). It holds each cell's points by the cell's
// version, so after that only a changed cell is read; the session's own edits come in through their operations. The lines drawn
// from the points' codes (D17) come out of the same read.

/** A survey point as the index holds it. */
export interface IndexedPoint extends PointMarks {
  /** The INSERT's handle, as the records name it. */
  readonly handle: string;
  /** The block record the point stands in (model space, a layout), by its handle. */
  readonly owner: string;
  /** The cell it is stored in; null for one the session drew and no cell was read with. */
  readonly cell: string | null;
  readonly x: number;
  readonly y: number;
  readonly number: string;
  readonly code: string;
  readonly height: number | null;
  readonly layer: string;
  /** How well it was measured (D30), where its file said. */
  readonly quality?: PointQuality;
  /** The kept source it was read from, and its record there (docs/mercator_field_notes_PRD.md D42). */
  readonly source?: PointSource;
}

/** The names of the drawing's application ids by their handles, as `recordKeyValues` takes them. */
export type AppIdNames = ReadonlyMap<string, string>;
const NO_NAMES: AppIdNames = new Map();

type Texts = { readonly [label in PointLabel]?: string };

const isObject = (value: RecordValue | undefined): value is RecordObject => value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value);
const numberOf = (value: RecordValue | undefined): number => (typeof value === 'number' ? value : 0);
const refOf = (value: RecordValue | undefined): string | undefined => (isObject(value) && typeof value['$h'] === 'string' ? value['$h'] : undefined);

// An attribute's label and text; null for an attribute that is no label. `value` is stored under its field in some records.
function labelOf(record: RecordObject): readonly [PointLabel, string] | null {
  const label = typeof record['tagName'] === 'string' ? pointLabelOf(record['tagName']) : null;
  if (label === null) return null;
  const value = record['value'] ?? record['_value'];
  return [label, typeof value === 'string' ? value : ''];
}

/**
 * The survey points among these records. An attribute is stored in its INSERT's record, or is a record of its own that the
 * INSERT names: those are looked up among the records, and then with `known`.
 */
export function pointsAmong(records: Iterable<readonly [string, RecordObject]>, cell: string | null, known?: (attribute: string) => RecordObject | undefined, appIds: AppIdNames = NO_NAMES): IndexedPoint[] {
  const inserts: (readonly [string, RecordObject])[] = [];
  const attributes = new Map<string, RecordObject>();
  for (const entry of records) {
    if (entry[1].$t === 'Insert') inserts.push(entry);
    else if (entry[1].$t === 'AttributeEntity') attributes.set(entry[0], entry[1]);
  }
  const points: IndexedPoint[] = [];
  for (const [handle, record] of inserts) {
    const texts: { [label in PointLabel]?: string } = {};
    for (const item of Array.isArray(record['attributes']) ? record['attributes'] : []) {
      if (!isObject(item)) continue;
      const ref = refOf(item);
      const attribute = ref === undefined ? item : (attributes.get(ref) ?? known?.(ref));
      const label = attribute === undefined ? null : labelOf(attribute);
      if (label !== null && texts[label[0]] === undefined) texts[label[0]] = label[1];
    }
    if (texts.number !== undefined) points.push(pointOf(handle, record, texts, cell, appIds));
  }
  return points;
}

function pointOf(handle: string, record: RecordObject, texts: Texts, cell: string | null, appIds: AppIdNames): IndexedPoint {
  const at = isObject(record['insertPoint']) ? record['insertPoint'] : null;
  const values = record['extendedData'] === undefined ? null : recordKeyValues(record, SURVEY_APP, appIds);
  const quality = values === null ? null : pointQualityOf(values);
  const source = values === null ? null : pointSourceOf(values);
  return {
    handle,
    owner: refOf(record['owner']) ?? '',
    cell,
    x: numberOf(at?.['x']),
    y: numberOf(at?.['y']),
    number: texts.number ?? '',
    code: texts.code ?? '',
    height: pointHeight(texts.height, numberOf(at?.['z'])),
    layer: refOf(record['layer']) ?? '',
    ...(quality === null ? {} : { quality }),
    ...(source === null ? {} : { source }),
    ...(values === null ? {} : pointMarksOf(values)),
  };
}

/** What a cell holds of a survey. */
export interface CellSurvey {
  readonly points: readonly IndexedPoint[];
  readonly lines: readonly IndexedLine[];
}

/** The survey points of a cell and the lines drawn from them, from its text: a `[handle, record]` per line, of which only those that can matter are parsed. */
export function surveyOfCell(text: string, cell: string, appIds: AppIdNames = NO_NAMES): CellSurvey {
  const records: [string, RecordObject][] = [];
  const lines: IndexedLine[] = [];
  // A 3D polyline's corners are records of their own: only those of a coded line are parsed, when the cell is through.
  const solids: [string, RecordObject][] = [];
  const corners: string[] = [];
  for (const line of text.split('\n')) {
    if (line.includes('"$t":"Insert"') || line.includes('"$t":"AttributeEntity"')) records.push(JSON.parse(line) as [string, RecordObject]);
    else if (mayBeCodedLine(line)) {
      const [handle, record] = JSON.parse(line) as [string, RecordObject];
      if (record.$t === 'Polyline3D') {
        solids.push([handle, record]);
        continue;
      }
      const coded = codedLineOf(handle, record, cell, appIds);
      if (coded !== null) lines.push(coded);
    } else if (isCornerLine(line)) corners.push(line);
  }
  if (solids.length > 0) {
    const parts = new Map<string, RecordObject>();
    for (const line of corners) {
      const [handle, record] = JSON.parse(line) as [string, RecordObject];
      parts.set(handle, record);
    }
    for (const [handle, record] of solids) {
      const coded = codedLineOf(handle, record, cell, appIds, parts);
      if (coded !== null) lines.push(coded);
    }
  }
  return { points: pointsAmong(records, cell, undefined, appIds), lines };
}

// A cell's survey as the browser keeps it beside the cell (D3), so that the next visit reads it and not the cell.
type KeptPoint = readonly [handle: string, owner: string, x: number, y: number, number: string, code: string, height: number | null, layer: string, more?: Pick<IndexedPoint, 'quality' | keyof PointMarks>];
interface KeptSurvey {
  readonly points: readonly KeptPoint[];
  readonly lines: readonly Omit<IndexedLine, 'cell'>[];
}

/** A cell's survey as a text to keep; `keptSurvey` reads it. */
export const surveyToKeep = ({ points, lines }: CellSurvey): string =>
  JSON.stringify({
    points: points.map(({ handle, owner, cell: _, x, y, number, code, height, layer, ...more }): KeptPoint => [handle, owner, x, y, number, code, height, layer, ...(Object.keys(more).length === 0 ? ([] as const) : ([more] as const))]),
    lines: lines.map(({ cell: _, ...line }) => line),
  } satisfies KeptSurvey);

export function keptSurvey(text: string, cell: string): CellSurvey {
  const { points, lines } = JSON.parse(text) as KeptSurvey;
  return {
    points: points.map(([handle, owner, x, y, number, code, height, layer, more]) => ({ handle, owner, cell, x, y, number, code, height, layer, ...more })),
    // What an older version kept has no heights: it was flat at 0.
    lines: lines.map((line: Omit<IndexedLine, 'cell'> & Partial<Pick<IndexedLine, 'heights' | 'solid'>>) => ({ ...line, heights: line.heights ?? line.vertices.map(() => 0), solid: line.solid ?? false, cell })),
  };
}

const orderOf = (handle: string): number => parseInt(handle, 16);

/** The points that came or changed, and the handles of those that went. */
export interface PointChanges {
  readonly put: readonly IndexedPoint[];
  readonly removed: readonly string[];
}

/** The drawing's survey points: see the top of this file. */
export class PointIndex {
  private readonly points = new Map<string, IndexedPoint>();
  private readonly numbers = new Map<string, Set<string>>();
  /** What each cell held when it was read, and the version it was read at. */
  private readonly cells = new Map<string, { version: number; handles: string[] }>();
  /** The entities the session changed or took away: what a cell read later says of them is older. */
  private readonly touched = new Set<string>();
  /** The attributes that are records of their own, as the session's edits put them. */
  private readonly attributes = new Map<string, RecordObject>();
  /** The points' handles in the order they were drawn; null when that has to be found again. */
  private order: string[] | null = null;
  /** What `takeChanges` has not told yet. */
  private readonly changes = new Set<string>();
  /** The lines drawn from the points' codes. */
  readonly lines: CodedLineIndex;

  /** `appIds` gives the names of the drawing's application ids as they are now: the first point with a quality adds one. */
  constructor(private readonly appIds: () => AppIdNames = () => NO_NAMES) {
    this.lines = new CodedLineIndex(appIds);
  }

  get size(): number {
    return this.points.size;
  }

  /** The cells among these that still have to be read: not held, or at another version. */
  missing(cells: Iterable<readonly [cell: string, version: number]>): string[] {
    return [...cells].filter(([cell, version]) => this.cells.get(cell)?.version !== version).map(([cell]) => cell);
  }

  /** Takes a cell's survey as its version has it, in place of what the index held of it. */
  load(cell: string, version: number, { points, lines }: CellSurvey): void {
    this.lines.load(cell, lines);
    for (const handle of this.cells.get(cell)?.handles ?? []) if (!this.touched.has(handle) && this.points.get(handle)?.cell === cell) this.drop(handle);
    for (const point of points) if (!this.touched.has(point.handle)) this.put(point);
    this.cells.set(cell, { version, handles: points.map((point) => point.handle) });
  }

  /** The session saved a cell: it is at this version, and the index knows what changed in it already. */
  saved(cell: string, version: number): void {
    const held = this.cells.get(cell);
    if (held !== undefined) held.version = version;
  }

  /** Forgets a cell the drawing no longer has. */
  forget(cell: string): void {
    this.load(cell, 0, { points: [], lines: [] });
    this.cells.delete(cell);
  }

  /** Takes over an edit, an undo or a redo: the records it puts and removes. Returns whether a point came, went or changed. */
  note(operations: readonly Operation[]): boolean {
    this.lines.note(operations);
    let changed = false;
    const puts: [string, RecordObject][] = [];
    for (const operation of operations) {
      if (operation.op === 'header') continue;
      if (operation.op === 'remove') {
        this.attributes.delete(operation.handle);
        if (this.points.has(operation.handle)) changed = true;
        this.drop(operation.handle);
        this.touched.add(operation.handle);
        continue;
      }
      if (operation.record.$t === 'AttributeEntity') this.attributes.set(operation.handle, operation.record);
      puts.push([operation.handle, operation.record]);
    }
    const points = new Map(pointsAmong(puts, null, (handle) => this.attributes.get(handle), this.appIds()).map((point) => [point.handle, point]));
    for (const [handle, record] of puts) {
      if (record.$t !== 'Insert') continue;
      const before = this.points.get(handle);
      const point = points.get(handle);
      this.touched.add(handle);
      if (before === undefined && point === undefined) continue;
      changed = true;
      if (point === undefined) this.drop(handle);
      else this.put({ ...point, cell: before?.cell ?? null });
    }
    return changed;
  }

  /** What changed since the last time it was asked: for who keeps the points too, as the points window does. */
  takeChanges(): PointChanges {
    const put: IndexedPoint[] = [];
    const removed: string[] = [];
    for (const handle of this.changes) {
      const point = this.points.get(handle);
      if (point === undefined) removed.push(handle);
      else put.push(point);
    }
    this.changes.clear();
    return { put, removed };
  }

  /** The points with this number, in the order they were drawn. */
  byNumber(number: string): IndexedPoint[] {
    return [...(this.numbers.get(number) ?? [])].sort((a, b) => orderOf(a) - orderOf(b)).map((handle) => this.points.get(handle)!);
  }

  has(number: string): boolean {
    return this.numbers.has(number);
  }

  get(handle: string): IndexedPoint | undefined {
    return this.points.get(handle);
  }

  /** Every point, in the order they were drawn: a survey's own order, which its lines depend on. */
  all(): IndexedPoint[] {
    this.order ??= [...this.points.keys()].sort((a, b) => orderOf(a) - orderOf(b));
    return this.order.map((handle) => this.points.get(handle)!);
  }

  /** The number the next point gets (D5): after the one drawn last that has a number, past those that are taken. */
  next(taken: (number: string) => boolean = (number) => this.has(number)): string {
    let last: IndexedPoint | null = null;
    for (const point of this.points.values()) if (point.number !== '' && (last === null || orderOf(point.handle) > orderOf(last.handle))) last = point;
    return nextNumber(last?.number ?? '', taken);
  }

  private put(point: IndexedPoint): void {
    this.changes.add(point.handle);
    const before = this.points.get(point.handle);
    if (before === undefined) this.order = null;
    else if (before.number !== point.number) this.unnumber(before);
    this.points.set(point.handle, point);
    if (point.number === '') return;
    const same = this.numbers.get(point.number);
    if (same === undefined) this.numbers.set(point.number, new Set([point.handle]));
    else same.add(point.handle);
  }

  private drop(handle: string): void {
    const point = this.points.get(handle);
    if (point === undefined) return;
    this.changes.add(handle);
    this.unnumber(point);
    this.points.delete(handle);
    this.order = null;
  }

  private unnumber(point: IndexedPoint): void {
    const same = this.numbers.get(point.number);
    if (same === undefined) return;
    same.delete(point.handle);
    if (same.size === 0) this.numbers.delete(point.number);
  }
}
