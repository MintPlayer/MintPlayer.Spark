import { normalizeAngle, TAU } from './geometry';

/**
 * Angle units and directions (D10). The model stores radians, counter-clockwise from +X (DXF). Surveyors read
 * bearings: clockwise from grid north, in gon in Belgium (Pythagoras' default), degrees elsewhere.
 */
export type AngleUnit = 'deg' | 'gon' | 'rad';

const FULL_TURN: Record<AngleUnit, number> = { deg: 360, gon: 400, rad: TAU };

export const toRadians = (value: number, unit: AngleUnit): number => (value * TAU) / FULL_TURN[unit];
export const fromRadians = (radians: number, unit: AngleUnit): number => (radians * FULL_TURN[unit]) / TAU;

/** A model angle (counter-clockwise from +X) as a bearing: clockwise from north, in [0, 2π). */
export const bearingFromAngle = (angle: number): number => normalizeAngle(Math.PI / 2 - angle);

/** A bearing (clockwise from north) as a model angle, in [0, 2π). */
export const angleFromBearing = (bearing: number): number => normalizeAngle(Math.PI / 2 - bearing);

/** Degrees as D°M'S.ss", carrying a rounded 60" into the minutes. */
export function formatDms(degrees: number, secondDecimals = 2): string {
  const sign = degrees < 0 ? '-' : '';
  const factor = 10 ** secondDecimals;
  // Work in whole units of the last shown decimal, so rounding carries instead of printing 60".
  let total = Math.round(Math.abs(degrees) * 3600 * factor);
  const perMinute = 60 * factor;
  const perDegree = 3600 * factor;
  const d = Math.floor(total / perDegree);
  total -= d * perDegree;
  const m = Math.floor(total / perMinute);
  total -= m * perMinute;
  const s = (total / factor).toFixed(secondDecimals);
  const [whole, fraction] = s.split('.');
  return `${sign}${d}°${String(m).padStart(2, '0')}'${whole.padStart(2, '0')}${fraction ? '.' + fraction : ''}"`;
}

/** An angle in radians, shown in `unit` with `decimals` (seconds' decimals for DMS degrees). */
export function formatAngle(radians: number, unit: AngleUnit | 'dms', decimals = 4): string {
  if (unit === 'dms') return formatDms(fromRadians(radians, 'deg'), decimals);
  const value = fromRadians(radians, unit).toFixed(decimals);
  return unit === 'gon' ? `${value}g` : unit === 'deg' ? `${value}°` : value;
}

const NUMBER = String.raw`[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)`;
const DMS = new RegExp(String.raw`^(${NUMBER})\s*(?:°|d|\s)\s*(?:(\d+(?:[.,]\d*)?)\s*(?:'|m|′|\s)\s*)?(?:(\d+(?:[.,]\d*)?)\s*(?:"|s|″|'')?)?$`, 'i');
const WITH_UNIT = new RegExp(String.raw`^(${NUMBER})\s*(gon|grad|g|deg|°|rad|r)?$`, 'i');

const num = (s: string): number => Number(s.replace(',', '.'));

/**
 * Reads an angle as a user types it and returns radians, or null: a plain number in `unit`, a number with its unit
 * (`100g`, `100gon`, `90°`, `1.57rad`), or degrees, minutes and seconds (`45°30'15.5"`, `45d30m15s`, `45 30 15.5`).
 */
export function parseAngle(text: string, unit: AngleUnit): number | null {
  const t = text.trim();
  const plain = WITH_UNIT.exec(t);
  if (plain) {
    const value = num(plain[1]);
    const suffix = plain[2]?.toLowerCase();
    if (!Number.isFinite(value)) return null;
    if (!suffix) return toRadians(value, unit);
    if (suffix.startsWith('g')) return toRadians(value, 'gon');
    if (suffix === 'deg' || suffix === '°') return toRadians(value, 'deg');
    return value;
  }
  const dms = DMS.exec(t);
  if (dms) {
    const d = num(dms[1]);
    const m = dms[2] ? num(dms[2]) : 0;
    const s = dms[3] ? num(dms[3]) : 0;
    if (m >= 60 || s >= 60 || !Number.isFinite(d)) return null;
    const sign = dms[1].trim().startsWith('-') ? -1 : 1;
    return toRadians(sign * (Math.abs(d) + m / 60 + s / 3600), 'deg');
  }
  return null;
}

const QUADRANT = /^([NS])\s*(.+?)\s*([EOW])$/i;

/**
 * Reads a bearing and returns it in radians, clockwise from north: a plain angle (see {@link parseAngle}), or a
 * quadrant bearing such as `N 45°30' E` or `S12.5W` (O for oost/ouest is read as E).
 */
export function parseBearing(text: string, unit: AngleUnit): number | null {
  const quadrant = QUADRANT.exec(text.trim());
  if (!quadrant) {
    const plain = parseAngle(text, unit);
    return plain === null ? null : normalizeAngle(plain);
  }
  // In a quadrant bearing the angle is degrees unless it says otherwise.
  const angle = parseAngle(quadrant[2], 'deg');
  if (angle === null || angle < 0 || angle > Math.PI / 2 + 1e-12) return null;
  const north = quadrant[1].toUpperCase() === 'N';
  const east = quadrant[3].toUpperCase() !== 'W';
  if (north) return normalizeAngle(east ? angle : -angle);
  return east ? Math.PI - angle : Math.PI + angle;
}
