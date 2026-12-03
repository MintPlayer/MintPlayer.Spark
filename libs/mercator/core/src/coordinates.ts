import { formatDms } from './angles';
import { BELGIAN_LAMBERT_2008, BELGIAN_LAMBERT_72, PROJECTED_CRS } from './crs';
import type { Vec2 } from './geometry';
import { formatFixed } from './measure';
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
export function coordinateRows(code: string | null, point: Vec2): CoordinateRow[] {
  // Where a projection has no answer.
  const none = (value: number, text: () => string) => (Number.isFinite(value) ? text() : '–');
  if (code === ETRS89) {
    return [
      { label: 'φ', value: none(point[1], () => `${formatDms(Math.abs(point[1]), 4)} ${point[1] < 0 ? 'S' : 'N'}`) },
      { label: 'λ', value: none(point[0], () => `${formatDms(Math.abs(point[0]), 4)} ${point[0] < 0 ? 'W' : 'E'}`) },
    ];
  }
  const unit = code === null ? '' : ' m';
  return [
    { label: 'X', value: none(point[0], () => `${formatFixed(point[0], 3)}${unit}`) },
    { label: 'Y', value: none(point[1], () => `${formatFixed(point[1], 3)}${unit}`) },
  ];
}

/**
 * A point of the drawing's CRS in a second one: its rows, and whether they are approximate (across BD72 without NGI's
 * grid, or outside the grid's area).
 */
export function secondCoordinates(from: string, to: string, point: Vec2): { rows: CoordinateRow[]; approximate: boolean } {
  const moved = transformPoint(from, to, point);
  return { rows: coordinateRows(to, moved.point), approximate: moved.approximate };
}
