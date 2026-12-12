import { formatDms } from './angles';
import { BELGIAN_LAMBERT_2008, BELGIAN_LAMBERT_72, PROJECTED_CRS } from './crs';
import type { Vec2 } from './geometry';
import { formatFixed } from './measure';
import { formatDrawingLength, METRIC_SCALE, type LengthScale } from './lengths';
import { ETRS89, transformPoint } from './transforms';

/**
 * The live coordinate readout (PRD §5.25, D20): which second CRSs a drawing's CRS offers, the names the readout gives
 * them, and a point as rows with their units. The page only tracks the cursor.
 */

const NAMES: Readonly<Record<string, string>> = {
  [BELGIAN_LAMBERT_72.code]: 'Lambert 72',
  [BELGIAN_LAMBERT_2008.code]: 'Lambert 2008',
  [ETRS89]: 'ETRS89',
};

/** The readout's name for a CRS: a short name for those it knows, else the code. */
export function crsName(code: string): string {
  return NAMES[code] ?? code;
}

/** Whether a CRS has a pack (D6); the readout marks the others unverified. */
export function crsKnown(code: string): boolean {
  return code in PROJECTED_CRS;
}

/** The second CRSs a drawing's CRS offers, the default first: the other Belgian Lambert, then ETRS89 geographic. */
export function secondCrsChoices(code: string): string[] {
  if (code === BELGIAN_LAMBERT_72.code) return [BELGIAN_LAMBERT_2008.code, ETRS89];
  if (code === BELGIAN_LAMBERT_2008.code) return [BELGIAN_LAMBERT_72.code, ETRS89];
  return [];
}

export interface CoordinateRow {
  label: 'X' | 'Y' | 'φ' | 'λ';
  value: string;
}

/**
 * A point as the readout shows it: in a projected CRS, X (east) and Y (north) in metres to 3 decimals; in ETRS89, φ and
 * λ in DMS with their hemisphere, seconds to 4 decimals (about 3 mm); in paper space (`null`), bare to 3 decimals.
 */
export function coordinateRows(code: string | null, point: Vec2, scale: LengthScale = METRIC_SCALE): CoordinateRow[] {
  // Where a projection has no answer.
  const none = (value: number, text: () => string) => (Number.isFinite(value) ? text() : '–');
  if (code === ETRS89) {
    return [
      { label: 'φ', value: none(point[1], () => `${formatDms(Math.abs(point[1]), 4)} ${point[1] < 0 ? 'S' : 'N'}`) },
      { label: 'λ', value: none(point[0], () => `${formatDms(Math.abs(point[0]), 4)} ${point[0] < 0 ? 'W' : 'E'}`) },
    ];
  }
  // A projected CRS follows the user's length unit (line tools PRD D22); paper space is bare, to 3 decimals.
  const text = (value: number): string => (code === null ? formatFixed(value, 3) : formatDrawingLength(value, scale, { suffix: true }));
  return [
    { label: 'X', value: none(point[0], () => `${text(point[0])}`) },
    { label: 'Y', value: none(point[1], () => `${text(point[1])}`) },
  ];
}

/**
 * A point of the drawing's CRS in a second one: its rows, and whether they are approximate (across BD72 without NGI's
 * grid, or outside the grid's area).
 */
export function secondCoordinates(from: string, to: string, point: Vec2, scale: LengthScale = METRIC_SCALE): { rows: CoordinateRow[]; approximate: boolean } {
  // The transformation works in metres: the point is in drawing units, the answer shows in the length unit.
  // A geographic CRS (degrees) has no drawing unit to convert.
  const k = from === ETRS89 ? 1 : scale.metresPerDrawingUnit;
  const moved = transformPoint(from, to, [point[0] * k, point[1] * k]);
  return { rows: coordinateRows(to, moved.point, { unit: scale.unit, metresPerDrawingUnit: 1 }), approximate: moved.approximate };
}
