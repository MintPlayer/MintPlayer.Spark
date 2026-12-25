import { formatAngle, formatLength, type ReadoutAngleUnit } from '@mintplayer/mercator-core';
import type { GridPlace, JobCorrection, JobPoints, StationOffset, StationPlace } from '@mintplayer/mercator-formats';

// What the corrections a user types in do (docs/mercator_field_scans_PRD.md D33, D35), before they do it: the job is computed again with
// them, and its points are compared with the job's own by the record each was made from. Computing again without a correction gives the
// points of the Upload to the last bit (S20), so a point that no correction touches never shows up here.

/** How a point fares when the job is computed again with the corrections. */
export interface PointMove {
  readonly number: string;
  /**
   * - `moved`: it has a place either way;
   * - `placed`: it had none, and the corrections give it one;
   * - `unplaced`: it had one, and the corrections leave it none: a station whose nails no longer fit, say.
   */
  readonly kind: 'moved' | 'placed' | 'unplaced';
  /** How far it moves in plan, in metres; null unless it moved. */
  readonly plan: number | null;
  /** How far it rises, in metres, and drops below 0; null unless it moved with a height before and after. */
  readonly height: number | null;
}

/** The points whose place the corrections change, those that lose or get a place first, then the furthest moved first. */
export function movesOf(before: JobPoints, after: JobPoints): PointMove[] {
  const placesOf = (job: JobPoints) => new Map(job.records.map((record, i) => [record, job.points[i]]));
  const was = placesOf(before);
  const now = placesOf(after);
  const moves: PointMove[] = [];
  for (const [record, point] of was) {
    const next = now.get(record);
    if (next === undefined) moves.push({ number: point.number, kind: 'unplaced', plan: null, height: null });
    else if (next.x !== point.x || next.y !== point.y || next.z !== point.z) {
      const height = next.z === null || point.z === null ? null : next.z - point.z;
      moves.push({ number: next.number, kind: 'moved', plan: Math.hypot(next.x - point.x, next.y - point.y), height });
    }
  }
  for (const [record, point] of now) if (!was.has(record)) moves.push({ number: point.number, kind: 'placed', plan: null, height: null });
  const rank = { unplaced: 0, placed: 1, moved: 2 } as const;
  const size = ({ plan, height }: PointMove): number => Math.max(plan ?? 0, Math.abs(height ?? 0));
  return moves.sort((a, b) => rank[a.kind] - rank[b.kind] || size(b) - size(a));
}

/** Where a correction stands in the window: one of each kind per station, prism or nail. */
export const correctionKey = (correction: JobCorrection): string => {
  switch (correction.kind) {
    case 'instrumentHeight':
    case 'nail':
    case 'bearingBack':
    case 'station':
      return `${correction.kind}:${correction.station}`;
    case 'targetHeight':
      return `${correction.kind}:${correction.readings.join(',')}`;
    case 'nailPlace':
      return `${correction.kind}:${correction.name}`;
  }
};

/** The turn that gives a station's shot back the bearing typed in, between -π and π: the station's own bearing is the job's. */
export function turnTo(station: StationPlace, bearing: number): number | null {
  if (station.bearingBack === null) return null;
  const turn = (bearing - station.bearingBack) % (2 * Math.PI);
  return turn > Math.PI ? turn - 2 * Math.PI : turn <= -Math.PI ? turn + 2 * Math.PI : turn;
}

const signed = (text: string, value: number): string => (value > 0 ? `+${text}` : text);

/** A station's own correction (D37) as the list shows it: east, north and up in metres, and its turn, clockwise as a bearing, when it has one. */
export function stationText(shift: StationOffset, turn: number, unit: ReadoutAngleUnit): string {
  const parts = [shift.x, shift.y, shift.z].map((value) => signed(formatLength(value, 'm', { decimals: 3 }), value)).join(' / ');
  return turn === 0 ? parts : `${parts} · ${signed(formatAngle(turn, unit), turn)}`;
}

/** A sentence of the page's texts, filled in. */
export type CorrectionSay = (key: string, ...values: (string | number)[]) => string;

const TAU = 2 * Math.PI;
const correctionMetres = (value: number): string => formatLength(value, 'm', { decimals: 3 });
const stationName = (survey: Pick<JobPoints, 'stationPlaces'> | null, record: number): string =>
  survey?.stationPlaces.find((station) => station.record === record)?.name ?? String(record);

/** What a correction corrects, as the window lists it and the job's report prints it (docs/mercator_field_notes_PRD.md D52). */
export function correctionWhat(correction: JobCorrection, survey: Pick<JobPoints, 'stationPlaces' | 'prisms'> | null, say: CorrectionSay): string {
  switch (correction.kind) {
    case 'instrumentHeight':
      return say('app.jobCorrectionsEntryInstrumentHeight', stationName(survey, correction.station));
    case 'targetHeight': {
      const readings = correction.readings.join(',');
      const prism = survey?.prisms.find((one) => one.readings.join(',') === readings);
      return say('app.jobCorrectionsEntryTargetHeight', prism?.name ?? correction.readings.length);
    }
    case 'nail':
      return say('app.jobCorrectionsEntryNail', stationName(survey, correction.station));
    case 'nailPlace':
      return say('app.jobCorrectionsEntryNailPlace', correction.name);
    case 'bearingBack':
      return say('app.jobCorrectionsEntryBearingBack', stationName(survey, correction.station));
    case 'station':
      return say('app.jobCorrectionsEntryStation', stationName(survey, correction.station));
  }
}

/** A correction's value: a height or a place in metres, a nail's name, a bearing or a station's shift. */
export function correctionValue(correction: JobCorrection, survey: Pick<JobPoints, 'stationPlaces'> | null, unit: ReadoutAngleUnit): string {
  switch (correction.kind) {
    case 'instrumentHeight':
    case 'targetHeight':
      return correctionMetres(correction.height);
    case 'nail':
      return correction.name;
    case 'nailPlace': {
      const { x, y, z } = correction.place;
      return [x, y, ...(z === null ? [] : [z])].map(correctionMetres).join(' / ');
    }
    case 'bearingBack': {
      const back = survey?.stationPlaces.find((station) => station.record === correction.station)?.bearingBack ?? null;
      return back === null ? '' : formatAngle((((back + correction.turn) % TAU) + TAU) % TAU, unit);
    }
    case 'station':
      return stationText(correction.shift, correction.turn, unit);
  }
}

/** A number typed in a field: null for an empty field, NaN for one that isn't a number. */
export const typedNumber = (text: string): number | null => (text.trim() === '' ? null : Number(text.trim().replace(',', '.')));

/** A nail's coordinates with one of them typed again: the others as they are. */
export const withAxis = (place: GridPlace, axis: 'x' | 'y' | 'z', value: number | null): GridPlace => ({ ...place, [axis]: value });
