import type { GridPlace } from './job-station';
import type { StationPlace } from './job-total-station';

// The corrections of a job's measurements (docs/mercator_field_scans_PRD.md D33, D35). A correction never changes the job: the points are
// computed again from the measurements and the corrections that are on. Each refers to the job's own records by their ids, which are their
// ids in a JobXML, or to a nail by its name, as the surveyor knows it.

/** A correction the user types in, or one the scans propose (D37). */
export type JobCorrection =
  /** The instrument stood `height` metres above its nail: every reading of that station. */
  | { readonly kind: 'instrumentHeight'; readonly station: number; readonly height: number }
  /** The target was `height` metres above the point, for these readings: one, or every reading with one prism. Ids of the points' records. */
  | { readonly kind: 'targetHeight'; readonly readings: readonly number[]; readonly height: number }
  /** The station stood on the nail of this name. */
  | { readonly kind: 'nail'; readonly station: number; readonly name: string }
  /** The nail of this name lies here: every typed-in or GPS point of that name, and what hangs on them. */
  | { readonly kind: 'nailPlace'; readonly name: string; readonly place: GridPlace }
  /** Every direction measured from the station turns by `turn` radians, clockwise: its bearing back was that much off. */
  | { readonly kind: 'bearingBack'; readonly station: number; readonly turn: number };

/**
 * The corrections as the reader looks them up. The last of a kind for the same record counts. Without one, the reader computes with what
 * it read, by the same operations: computing again without corrections gives the points of the Upload to the last bit (S20).
 */
export class JobCorrections {
  static readonly none = new JobCorrections([]);

  private readonly instrumentHeights = new Map<number, number>();
  private readonly targetHeights = new Map<number, number>();
  private readonly nails = new Map<number, string>();
  private readonly nailPlaces = new Map<string, GridPlace>();
  private readonly turns = new Map<number, number>();

  constructor(corrections: readonly JobCorrection[]) {
    for (const correction of corrections) {
      switch (correction.kind) {
        case 'instrumentHeight':
          this.instrumentHeights.set(correction.station, correction.height);
          break;
        case 'targetHeight':
          for (const reading of correction.readings) this.targetHeights.set(reading, correction.height);
          break;
        case 'nail':
          this.nails.set(correction.station, correction.name);
          break;
        case 'nailPlace':
          this.nailPlaces.set(correction.name, correction.place);
          break;
        case 'bearingBack':
          this.turns.set(correction.station, correction.turn);
          break;
      }
    }
  }

  instrumentHeight(station: number, measured: number): number {
    return this.instrumentHeights.get(station) ?? measured;
  }

  targetHeight(reading: number, measured: number | null): number | null {
    return this.targetHeights.get(reading) ?? measured;
  }

  nail(station: number, typed: string): string {
    return this.nails.get(station) ?? typed;
  }

  /** The place a nail of this name was given instead of `measured`; `measured` when none. */
  nailPlace(names: readonly string[], measured: GridPlace | null): GridPlace | null {
    const name = names.at(-1);
    return (name === undefined ? undefined : this.nailPlaces.get(name)) ?? measured;
  }

  /** Whether the station's bearing back was typed in: its directions are turned by that, and by nothing else. */
  isTurned(station: number): boolean {
    return this.turns.has(station);
  }

  /** How far the station's directions are turned by its correction, in radians: 0 when it has none. */
  turn(station: number): number {
    return this.turns.get(station) ?? 0;
  }

  /** A direction measured from the station, turned by its correction; the same number when it has none. */
  direction(station: number, measured: number): number {
    const turn = this.turns.get(station);
    return turn === undefined ? measured : measured + turn;
  }
}

const isRecord = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isLength = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * Whether a value is a correction this reader takes: one the drawing kept (docs/mercator_field_scans_PRD.md D34), which another program or an
 * older version may have changed. One that isn't is left out, not guessed at.
 */
export function isJobCorrection(value: unknown): value is JobCorrection {
  if (value === null || typeof value !== 'object') return false;
  const correction = value as { readonly [member: string]: unknown };
  switch (correction['kind']) {
    case 'instrumentHeight':
      return isRecord(correction['station']) && isLength(correction['height']);
    case 'targetHeight':
      return Array.isArray(correction['readings']) && correction['readings'].length > 0 && correction['readings'].every(isRecord) && isLength(correction['height']);
    case 'nail':
      return isRecord(correction['station']) && typeof correction['name'] === 'string' && correction['name'] !== '';
    case 'nailPlace': {
      const place = correction['place'] as { readonly [axis: string]: unknown } | null | undefined;
      return typeof correction['name'] === 'string' && correction['name'] !== '' && place !== null && typeof place === 'object' && isLength(place['x']) && isLength(place['y']) && (place['z'] === null || isLength(place['z']));
    }
    case 'bearingBack':
      return isRecord(correction['station']) && isLength(correction['turn']);
    default:
      return false;
  }
}

/**
 * How the corrections move a station, against the job's own: what its scans are moved by (D23). The scans were placed by the job's own
 * stations, so the shift is from there, in metres in the job's system, and the turn is the station's own, clockwise as its directions.
 */
export interface StationShift {
  /** The station's record (`0x1d`), which its scans name. */
  readonly record: number;
  /** Its nail, as the job has it: the scans turn about it. */
  readonly x: number;
  readonly y: number;
  /** How far the nail moves east and north, and the instrument's axis up: the nail's height and the instrument height together. */
  readonly dx: number;
  readonly dy: number;
  readonly dz: number;
  /** In radians, clockwise from above: every direction measured from it is turned by as much. */
  readonly turn: number;
}

/**
 * The stations that the corrections move, from the job's own read (`own`) to the corrected one (`now`). A station that has no place or no
 * height in either is left out: its scans can't stand anywhere (`scanStation`), and one that stays where it was isn't listed.
 */
export function stationShifts(own: readonly StationPlace[], now: readonly StationPlace[]): StationShift[] {
  const corrected = new Map(now.map((station) => [station.record, station]));
  return own.flatMap((station): StationShift[] => {
    const after = corrected.get(station.record);
    const [from, to] = [station.place, after?.place ?? null];
    if (after === undefined || from === null || to === null || from.z === null || to.z === null) return [];
    const [dx, dy, dz] = [to.x - from.x, to.y - from.y, to.z + after.instrumentHeight - (from.z + station.instrumentHeight)];
    const turn = after.turn - station.turn;
    return dx === 0 && dy === 0 && dz === 0 && turn === 0 ? [] : [{ record: station.record, x: from.x, y: from.y, dx, dy, dz, turn }];
  });
}
