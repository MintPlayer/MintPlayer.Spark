import { numberSortKey } from '@mintplayer/mercator-cad';
import { fieldTimeUtc, type PointField } from '@mintplayer/mercator-formats';
import type { PointRow } from './point-rows';

// The survey points as the points window lists them (docs/mercator_surveying_PRD.md D4): found by a text, sorted, and with the
// numbers that are used twice. It follows the worker's changes, so a drawing of 100,000 points is told once.

/** A column of the window. */
export type PointColumn = 'number' | 'code' | 'height' | 'x' | 'y' | 'quality' | 'measured';

/** A point's field data, as the page has read it from its source (docs/mercator_field_notes_PRD.md D44); undefined while it hasn't. */
export type FieldOfRow = (row: PointRow) => PointField | undefined;

export interface PointSort {
  readonly column: PointColumn;
  readonly descending: boolean;
}

/** Which points the window shows, and in which order. */
export interface PointQuery {
  /** The sketch whose points they are, by its block record. */
  readonly owner: string;
  /** Part of a number, a code or an attribute's value (D51), whatever its case; empty for all. */
  readonly text: string;
  /** Only points whose number another one has too. */
  readonly twice: boolean;
  /** Only points measured without a fixed solution (D30). */
  readonly notFixed: boolean;
  /** Only points the surveyor has to look at (D11). */
  readonly doubtful?: boolean;
  readonly sort: PointSort;
}

interface Held {
  readonly row: PointRow;
  readonly numberKey: string;
  readonly codeKey: string;
}

// By the column; equal ones by their number, and then as they were drawn.
const ORDERS: Readonly<Record<PointColumn, (a: Held, b: Held, field: FieldOfRow) => number>> = {
  number: () => 0,
  code: (a, b) => compare(a.codeKey, b.codeKey),
  height: (a, b) => (a.row.height ?? 0) - (b.row.height ?? 0),
  x: (a, b) => a.row.x - b.row.x,
  y: (a, b) => a.row.y - b.row.y,
  quality: (a, b) => Number(isNotFixed(a.row)) - Number(isNotFixed(b.row)) || (a.row.quality?.horizontal ?? 0) - (b.row.quality?.horizontal ?? 0),
  measured: (a, b, field) => (measuredAt(a.row, field) ?? 0) - (measuredAt(b.row, field) ?? 0),
};

/** When a point was measured, in milliseconds since 1970; null when its source doesn't say. */
const measuredAt = (row: PointRow, field: FieldOfRow): number | null => {
  const measured = field(row)?.measured;
  return measured === null || measured === undefined ? null : fieldTimeUtc(measured);
};

/** Whether the receiver had no fixed solution for this point. */
const isNotFixed = (row: PointRow): boolean => row.quality?.fixed === false;

/** Whether the point carries a mark that says to look at it (D11). */
export const isDoubtful = (row: PointRow): boolean => (row.doubts?.length ?? 0) > 0;

// What a column has nothing for comes last, whichever way it is sorted.
const EMPTY: Readonly<Partial<Record<PointColumn, (held: Held, field: FieldOfRow) => boolean>>> = {
  number: ({ row }) => row.number === '',
  code: ({ row }) => row.code === '',
  height: ({ row }) => row.height === null,
  quality: ({ row }) => row.quality === undefined,
  measured: ({ row }, field) => measuredAt(row, field) === null,
};

/** Whether one of a point's attributes has `sought` in its value (D51). */
const inAttributes = (field: PointField | undefined, sought: string): boolean =>
  field?.attributes.some(({ value }) => value !== null && String(value).toLowerCase().includes(sought)) ?? false;

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export class PointTable {
  private readonly held = new Map<string, Held>();
  private readonly uses = new Map<string, number>();
  private readonly field: FieldOfRow;

  constructor(field: FieldOfRow = () => undefined) {
    this.field = field;
  }

  apply(put: readonly PointRow[], removed: readonly string[]): void {
    for (const handle of removed) this.drop(handle);
    for (const row of put) {
      this.drop(row.handle);
      this.held.set(row.handle, { row, numberKey: numberSortKey(row.number), codeKey: numberSortKey(row.code) });
      this.count(row, 1);
    }
  }

  clear(): void {
    this.held.clear();
    this.uses.clear();
  }

  get(handle: string): PointRow | undefined {
    return this.held.get(handle)?.row;
  }

  /** A sketch's points in the order they were drawn, which is that of the measurement. */
  inOrder(owner: string): PointRow[] {
    return [...this.held.values()]
      .filter(({ row }) => row.owner === owner)
      .map(({ row }) => ({ row, place: parseInt(row.handle, 16) }))
      .sort((a, b) => a.place - b.place)
      .map(({ row }) => row);
  }

  /** Whether another point of the same sketch has this one's number. */
  isTwice(row: PointRow): boolean {
    return row.number !== '' && (this.uses.get(useOf(row)) ?? 0) > 1;
  }

  /**
   * How many of a sketch's points there are, have a number another one has too, have a quality, had no fixed solution, carry a mark to
   * look at them, and have a time their source gives (D51).
   */
  counts(owner: string): { readonly points: number; readonly twice: number; readonly measured: number; readonly notFixed: number; readonly doubtful: number; readonly timed: number } {
    let [points, twice, measured, notFixed, doubtful, timed] = [0, 0, 0, 0, 0, 0];
    for (const { row } of this.held.values()) {
      if (row.owner !== owner) continue;
      points++;
      if (this.isTwice(row)) twice++;
      if (row.quality !== undefined) measured++;
      if (isNotFixed(row)) notFixed++;
      if (isDoubtful(row)) doubtful++;
      if (measuredAt(row, this.field) !== null) timed++;
    }
    return { points, twice, measured, notFixed, doubtful, timed };
  }

  rows({ owner, text, twice, notFixed, doubtful = false, sort }: PointQuery): PointRow[] {
    const sought = text.trim().toLowerCase();
    const found = [...this.held.values()].filter(
      ({ row }) => row.owner === owner && (!twice || this.isTwice(row)) && (!notFixed || isNotFixed(row)) && (!doubtful || isDoubtful(row)) && (sought === '' || row.number.toLowerCase().includes(sought) || row.code.toLowerCase().includes(sought) || inAttributes(this.field(row), sought)),
    );
    const order = ORDERS[sort.column];
    const empty = EMPTY[sort.column];
    const way = sort.descending ? -1 : 1;
    found.sort(
      (a, b) =>
        (empty === undefined ? 0 : Number(empty(a, this.field)) - Number(empty(b, this.field))) ||
        way * (order(a, b, this.field) || compare(a.numberKey, b.numberKey) || a.row.handle.length - b.row.handle.length || compare(a.row.handle, b.row.handle)),
    );
    return found.map(({ row }) => row);
  }

  private drop(handle: string): void {
    const held = this.held.get(handle);
    if (held === undefined) return;
    this.held.delete(handle);
    this.count(held.row, -1);
  }

  private count(row: PointRow, by: number): void {
    if (row.number === '') return;
    const use = useOf(row);
    const uses = (this.uses.get(use) ?? 0) + by;
    if (uses > 0) this.uses.set(use, uses);
    else this.uses.delete(use);
  }
}

// A sheet's points are numbered apart from the model's: a point shown on a sheet is no second one.
const useOf = (row: PointRow): string => `${row.owner}:${row.number}`;
