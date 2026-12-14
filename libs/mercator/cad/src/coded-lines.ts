import { arcOf, segmentLength, segmentsOf, type PolylineVertex } from '@mintplayer/mercator-core';
import type { Entity } from './generated/entities/entity';
import type { Operation } from './edits';
import { LINK_RECORD } from './link-mode';
import { changeKeyValues, readKeyValues, SURVEY_APP, writeKeyValues, type XDataValue } from './mercator-xdata';
import { recordGroup, recordKeyValues } from './record-xdata';
import type { RecordObject, RecordValue } from './records';

// The lines that were drawn from the codes of survey points (docs/mercator_surveying_PRD.md D17). Each is an ordinary
// polyline. Its vertices name their points through the node links (the MERCATOR xdata of libs/mercator/snap's nodes.ts), which
// a DWG, a DXF and a copy keep; its own data says from which code it was drawn, and what its form was then. So a later
// "Redraw lines from codes" knows which line is which, and which ones were changed by hand.

/** What a coded line says of itself. */
export interface LineMark {
  readonly code: string;
  /** Its form when it was drawn: `lineForm`. */
  readonly form: string;
  /** A line beside a measured one: how far to its right, in metres, and the measured line's handle. It has no points. */
  readonly beside: { readonly metres: number; readonly line: string } | null;
}

const [CODE, FORM, METRES, LINE] = ['lineCode', 'lineForm', 'lineBeside', 'lineBesideOf'];

function markOf(values: ReadonlyMap<string, XDataValue>): LineMark | null {
  const [code, form, metres, line] = [values.get(CODE), values.get(FORM), values.get(METRES), values.get(LINE)];
  if (typeof code !== 'string') return null;
  return { code, form: typeof form === 'string' ? form : '', beside: typeof metres === 'number' && typeof line === 'string' ? { metres, line } : null };
}

/** A line is a flat polyline or a 3D one (docs/mercator_leftovers_PRD.md D32). */
export const lineMarkOf = (line: Entity): LineMark | null => markOf(readKeyValues(line, SURVEY_APP));

/** Writes the mark, in place. The drawing has to register SURVEY_APP. */
export function setLineMark(line: Entity, { code, form, beside }: LineMark): void {
  writeKeyValues(line, SURVEY_APP, { [CODE]: code, [FORM]: form, ...(beside === null ? {} : { [METRES]: beside.metres, [LINE]: beside.line }) });
}

/**
 * A copy belongs to no survey: it keeps its number, its code and how well it was measured, but not what a redraw goes by. A
 * survey's number and its codes mean nothing in another drawing, and in the same one its lines would be drawn twice.
 */
export function leaveSurvey(copy: Entity): void {
  if ((copy.extendedData ?? []).some((data) => data.appId.name === SURVEY_APP)) changeKeyValues(copy, SURVEY_APP, { run: null, drawn: null, checked: null, [CODE]: null, [FORM]: null, [METRES]: null, [LINE]: null });
}

/**
 * The form of a line, for telling whether a hand has changed it. A measured line's vertices are at their points, so its form is
 * their number and its arcs. A line beside one has no points: its form is the length of every piece, which moving and turning
 * the drawing leave as they are.
 */
export function lineForm(vertices: readonly PolylineVertex[], closed: boolean, beside: boolean): string {
  const parts = beside
    ? segmentsOf(vertices, closed).map((segment) => `${segmentLength(segment, arcOf(segment)).toFixed(3)}/${segment.bulge.toFixed(4)}`)
    : vertices.map(([, , bulge], i) => (Math.abs(bulge) < 1e-9 ? '' : `${i}/${bulge.toFixed(6)}`)).filter((part) => part !== '');
  return `${vertices.length}${closed ? 'c' : ''}${parts.length === 0 ? '' : `:${hashOf(parts.join(' '))}`}`;
}

// FNV-1a, 32 bits: a form is compared with one other, not looked up among many.
function hashOf(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(36);
}

/**
 * How many of a line's vertices are linked to their points: the first ones. A link takes 37 bytes of extended data, and a DWG
 * holds 16 KB of that per shape. A measured line hardly ever comes near it, but one that was never ended can.
 */
export const MOST_LINKED_VERTICES = 400;

/** A coded line as the index holds it. */
export interface IndexedLine extends LineMark {
  readonly handle: string;
  readonly owner: string;
  readonly cell: string | null;
  readonly layer: string;
  readonly closed: boolean;
  readonly vertices: readonly PolylineVertex[];
  /** Per vertex its height: that of a 3D polyline's corner, or the one height of a flat one. 0 is "no height". */
  readonly heights: readonly number[];
  /** Whether it is a 3D polyline: a flat one with level heights is not. */
  readonly solid: boolean;
  /** Per vertex the point it is linked to and where that was then; null when it is free. */
  readonly links: readonly (VertexLink | null)[];
}

export type VertexLink = readonly [point: string, x: number, y: number];

type AppIdNames = ReadonlyMap<string, string>;

const isObject = (value: RecordValue | undefined): value is RecordObject => value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value);
const numberOf = (value: RecordValue | undefined): number => (typeof value === 'number' ? value : 0);
const refOf = (value: RecordValue | undefined): string => (isObject(value) && typeof value['$h'] === 'string' ? value['$h'] : '');

const SOLID = 'Polyline3D';

/**
 * The coded line a record is; null for any other. A 3D polyline's corners are records of their own: `parts` has the records of
 * the cell or the edit that holds the line, by handle. Without a corner's record the line is not known.
 */
export function codedLineOf(handle: string, record: RecordObject, cell: string | null, appIds: AppIdNames, parts: ReadonlyMap<string, RecordObject> = NO_PARTS): IndexedLine | null {
  const solid = record.$t === SOLID;
  if ((record.$t !== 'LwPolyline' && !solid) || record['extendedData'] === undefined) return null;
  const mark = markOf(recordKeyValues(record, SURVEY_APP, appIds));
  if (mark === null) return null;
  const items = (Array.isArray(record['vertices']) ? record['vertices'] : []).filter(isObject);
  const places: { x: number; y: number; z: number; bulge: number }[] = [];
  for (const item of items) {
    // A corner of a 3D polyline is a reference to its record; a flat one's corner is in the line's own record.
    const vertex = solid ? parts.get(refOf(item)) : item;
    if (vertex === undefined) return null;
    const at = isObject(vertex['location']) ? vertex['location'] : null;
    places.push({ x: numberOf(at?.['x']), y: numberOf(at?.['y']), z: solid ? numberOf(at?.['z']) : numberOf(record['elevation']), bulge: solid ? 0 : numberOf(vertex['bulge']) });
  }
  const vertices = places.map(({ x, y, bulge }): PolylineVertex => [x, y, bulge]);
  const heights = places.map(({ z }) => z);
  const links: (VertexLink | null)[] = vertices.map(() => null);
  const data = recordGroup(record, LINK_RECORD, appIds);
  for (let i = 0; i + 2 < data.length; i += 3) {
    const [index, node, at] = [data[i]['value'], data[i + 1], data[i + 2]['value']];
    if (typeof index === 'number' && index < links.length && typeof node['handle'] === 'number' && isObject(at)) links[index] = [node['handle'].toString(16).toUpperCase(), numberOf(at['x']), numberOf(at['y'])];
  }
  return { ...mark, handle, owner: refOf(record['owner']), cell, layer: refOf(record['layer']), closed: (numberOf(record['flags']) & 1) !== 0, vertices, heights, solid, links };
}

const NO_PARTS: ReadonlyMap<string, RecordObject> = new Map();

/** Whether a line of a cell's text can be a coded line: only those are parsed. */
export const mayBeCodedLine = (text: string): boolean => (text.includes('"$t":"LwPolyline"') || text.includes(`"$t":"${SOLID}"`)) && text.includes(`"${CODE}"`);

/** Whether a line of a cell's text is a corner of a 3D polyline. */
export const isCornerLine = (text: string): boolean => text.includes('"$t":"Vertex3D"');

/** The drawing's coded lines by handle. `PointIndex` keeps it: the same cells are read for both. */
export class CodedLineIndex {
  private readonly lines = new Map<string, IndexedLine>();
  private readonly cells = new Map<string, string[]>();
  /** What the session changed or took away: what a cell read later says of it is older. */
  private readonly touched = new Set<string>();

  constructor(private readonly appIds: () => AppIdNames) {}

  load(cell: string, lines: readonly IndexedLine[]): void {
    for (const handle of this.cells.get(cell) ?? []) if (!this.touched.has(handle) && this.lines.get(handle)?.cell === cell) this.lines.delete(handle);
    for (const line of lines) if (!this.touched.has(line.handle)) this.lines.set(line.handle, line);
    this.cells.set(cell, lines.map((line) => line.handle));
  }

  note(operations: readonly Operation[]): void {
    // A 3D polyline's corners are put in the same command as the line: the last record of each handle counts.
    const corners = new Map<string, RecordObject>();
    for (const operation of operations) if (operation.op === 'put' && operation.record.$t === 'Vertex3D') corners.set(operation.handle, operation.record);
    for (const operation of operations) {
      if (operation.op === 'header') continue;
      if (operation.op === 'remove') {
        this.touched.add(operation.handle);
        this.lines.delete(operation.handle);
        continue;
      }
      if (operation.record.$t !== 'LwPolyline' && operation.record.$t !== SOLID) continue;
      this.touched.add(operation.handle);
      const line = codedLineOf(operation.handle, operation.record, this.lines.get(operation.handle)?.cell ?? null, this.appIds(), corners);
      if (line === null) this.lines.delete(operation.handle);
      else this.lines.set(operation.handle, line);
    }
  }

  get(handle: string): IndexedLine | undefined {
    return this.lines.get(handle);
  }

  all(): IndexedLine[] {
    return [...this.lines.values()];
  }
}
