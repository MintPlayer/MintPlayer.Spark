import type { IndexedPoint } from './point-index';
import { nextNumber } from './point-numbers';
import type { PointDoubt, PointQuality, PointSource, SurveyPoint } from './survey-points';

// What an import does with each of its points (docs/mercator_surveying_PRD.md D12). A number can be a point's of the drawing
// already, and 8 real lists give one number to two points (F1). One choice goes for the whole import:
//
// - **renumber:** the new point gets the drawing's next free number. Nothing is lost, so it is the one offered first.
// - **skip:** the new point is left out.
// - **move:** the point that has the number goes to the new place, with the new height and code. Between two points of the
//   file the later one counts, as the last measurement does.
//
// A point that is in the drawing at the same place under the same number is the same point, whatever the choice: a list that
// grew in the field can be imported again.

/** A point to import, in the drawing's own units. */
export interface ImportedPoint extends SurveyPoint {
  readonly x: number;
  readonly y: number;
  readonly quality?: PointQuality;
  /** The surveyor said that the problem its code has is none (D18). */
  readonly checked?: true;
  /** Why the surveyor has to look at it (D11); absent when there is no reason. */
  readonly doubts?: readonly PointDoubt[];
  /** The kept job it was read from, and its record there (docs/mercator_field_notes_PRD.md D42); absent for a list. */
  readonly source?: PointSource;
}

export type ExistingPoints = 'renumber' | 'skip' | 'move';

/** What the import needs to know of the drawing. */
export interface NumberedDrawing {
  /** The points with this number in the sketch the import goes to. */
  held(number: string): readonly IndexedPoint[];
  /** Whether any point of the drawing has this number. */
  has(number: string): boolean;
  /** The number after the one given last, past those that are taken. */
  next(taken: (number: string) => boolean): string;
  /** Whether a point can be changed: its layer is an Edit layer. */
  editable(point: IndexedPoint): boolean;
  /** Points closer than this stand at the same place. */
  readonly tolerance: number;
}

/** The numbers that ask for a choice, each once, in the order of the file. */
export interface PointConflicts {
  /** Those of a point of the drawing that stands somewhere else. */
  readonly drawn: readonly string[];
  /** Those the file gives to more than one point. */
  readonly twice: readonly string[];
  /** Those that stand at the same place in the drawing already: they are no conflict. */
  readonly same: readonly string[];
}

export interface PointImportPlan {
  /** The points to add, each with the number it gets. */
  readonly add: readonly ImportedPoint[];
  readonly move: readonly { readonly point: IndexedPoint; readonly to: ImportedPoint }[];
  /** The numbers that became others, and what they became. */
  readonly renumbered: readonly (readonly [from: string, to: string])[];
  /** The numbers of the points that are there already. */
  readonly same: readonly string[];
  /** The numbers of the points that are left out: by choice, or because the point that has the number can't be moved. */
  readonly skipped: readonly string[];
}

interface Placed {
  readonly x: number;
  readonly y: number;
  readonly height: number | null;
}

const samePlace = (a: Placed, b: Placed, tolerance: number): boolean =>
  Math.hypot(a.x - b.x, a.y - b.y) <= tolerance && (a.height === b.height || (a.height !== null && b.height !== null && Math.abs(a.height - b.height) <= tolerance));

export function pointConflicts(points: readonly ImportedPoint[], drawing: Pick<NumberedDrawing, 'held' | 'tolerance'>): PointConflicts {
  const drawn = new Set<string>();
  const twice = new Set<string>();
  const same = new Set<string>();
  const seen = new Map<string, ImportedPoint>();
  for (const point of points) {
    if (point.number === '') continue;
    const held = drawing.held(point.number);
    if (held.length > 0) (held.some((other) => samePlace(other, point, drawing.tolerance)) ? same : drawn).add(point.number);
    const before = seen.get(point.number);
    if (before !== undefined && !samePlace(before, point, drawing.tolerance)) twice.add(point.number);
    seen.set(point.number, point);
  }
  return { drawn: [...drawn], twice: [...twice], same: [...same].filter((number) => !drawn.has(number)) };
}

export function planPointImport(points: readonly ImportedPoint[], existing: ExistingPoints, drawing: NumberedDrawing): PointImportPlan {
  const add: ImportedPoint[] = [];
  const move = new Map<string, { point: IndexedPoint; to: ImportedPoint }>();
  const renumbered: [string, string][] = [];
  const same: string[] = [];
  const skipped: string[] = [];
  /** Where the point this import added under a number stands in `add`. */
  const added = new Map<string, number>();
  // A number that comes later in the file is taken too: the point that gets another one would only push that one on.
  const own = new Set(points.map((point) => point.number));
  let last: string | null = null;
  const isTaken = (number: string): boolean => drawing.has(number) || own.has(number) || added.has(number);
  const take = (point: ImportedPoint, number: string): void => {
    added.set(number, add.length);
    add.push(point.number === number ? point : { ...point, number });
  };
  const fresh = (): string => (last = last === null ? drawing.next(isTaken) : nextNumber(last, isTaken));

  for (const point of points) {
    const { number } = point;
    if (number === '') {
      take(point, fresh());
      continue;
    }
    const held = drawing.held(number);
    const before = added.get(number);
    if (held.length === 0 && before === undefined) {
      take(point, number);
      continue;
    }
    const others: readonly Placed[] = before === undefined ? held : [add[before], ...held];
    const there = others.some((other) => samePlace(other, point, drawing.tolerance));
    // A point at its own place can still have another code by now.
    if (there && !(existing === 'move' && held.length === 1 && held[0].code !== point.code)) same.push(number);
    else if (existing === 'renumber') {
      const to = fresh();
      take(point, to);
      renumbered.push([number, to]);
    } else if (existing === 'skip') skipped.push(number);
    else if (before !== undefined) add[before] = point;
    else if (held.length === 1 && drawing.editable(held[0])) move.set(held[0].handle, { point: held[0], to: point });
    else skipped.push(number);
  }
  return { add, move: [...move.values()], renumbered, same, skipped };
}
