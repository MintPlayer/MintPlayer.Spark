/**
 * Length units (docs/mercator_line_tools_PRD.md D21–D25). The model stays in the drawing's own units; the unit the user
 * chose (kept per user) converts what is typed and what is shown, at the edge only. Nothing here reaches a file.
 */
export type LengthUnit = 'mm' | 'cm' | 'm' | 'km' | 'in' | 'ft' | 'yd' | 'mi' | 'mil';

/** The units offered, smallest first. */
export const LENGTH_UNITS: readonly LengthUnit[] = ['mm', 'cm', 'm', 'km', 'in', 'ft', 'yd', 'mi'];

/** The units a PCB design offers (PCB PRD D10): a thousandth of an inch is the board's own. Not among a surveyor's. */
export const BOARD_UNITS: readonly LengthUnit[] = ['mm', 'mil', 'in'];

/** The decimals a PCB design shows: a micrometre or finer. */
export const BOARD_DECIMALS: Readonly<Partial<Record<LengthUnit, number>>> = { mm: 3, mil: 1, in: 4 };

export const DEFAULT_LENGTH_UNIT: LengthUnit = 'm';

/** Metres in one of each unit. */
export const METRES_PER_UNIT: Record<LengthUnit, number> = {
  mm: 0.001,
  cm: 0.01,
  m: 1,
  km: 1000,
  in: 0.0254,
  ft: 0.3048,
  yd: 0.9144,
  mi: 1609.344,
  mil: 0.0000254,
};

/** The decimals that show a millimetre or finer (D22): `152008.123` m, `152008123` mm, `152.008123` km. */
export const LENGTH_DECIMALS: Record<LengthUnit, number> = {
  mm: 0,
  cm: 1,
  m: 3,
  km: 6,
  in: 2,
  ft: 3,
  yd: 3,
  mi: 7,
  mil: 0,
};

export const isLengthUnit = (value: unknown): value is LengthUnit => LENGTH_UNITS.includes(value as LengthUnit);

export const isBoardUnit = (value: unknown): value is LengthUnit => BOARD_UNITS.includes(value as LengthUnit);

const NUMBER = String.raw`[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?`;
const WITH_UNIT = new RegExp(String.raw`^(${NUMBER})\s*(mm|cm|km|m|in|ft|yd|mil|mi|"|')?$`, 'i');

/** What a suffix names. `m` is metres, `mi` miles; a quote is inches and an apostrophe feet. */
const SUFFIXES: Record<string, LengthUnit> = { mm: 'mm', cm: 'cm', m: 'm', km: 'km', in: 'in', '"': 'in', ft: 'ft', "'": 'ft', yd: 'yd', mi: 'mi', mil: 'mil' };

/**
 * Reads a length as a user types it and returns metres, or null: a plain number in `unit`, or a number with its own
 * unit (`50mm`, `0.5m`, `3ft`), which wins over `unit`.
 */
export function parseLength(text: string, unit: LengthUnit): number | null {
  const match = WITH_UNIT.exec(text.trim());
  if (match === null) return null;
  const value = Number(match[1].replace(',', '.'));
  if (!Number.isFinite(value)) return null;
  const suffix = match[2] === undefined ? unit : SUFFIXES[match[2].toLowerCase()];
  return value * METRES_PER_UNIT[suffix];
}

/** A number to `decimals`, never as a negative zero. */
function fixed(value: number, decimals: number): string {
  const text = value.toFixed(decimals);
  return /^-0\.?0*$/.test(text) ? text.slice(1) : text;
}

/** Metres shown in `unit`: the number alone, or with the unit after it. `decimals` replaces the unit's own. */
export function formatLength(metres: number, unit: LengthUnit, options: { suffix?: boolean; decimals?: number } = {}): string {
  const text = fixed(metres / METRES_PER_UNIT[unit], options.decimals ?? LENGTH_DECIMALS[unit]);
  return options.suffix === true ? `${text} ${unit}` : text;
}

/** Square metres shown in `unit` squared (D22). */
export function formatArea(squareMetres: number, unit: LengthUnit, options: { suffix?: boolean; decimals?: number } = {}): string {
  const factor = METRES_PER_UNIT[unit];
  const text = fixed(squareMetres / (factor * factor), options.decimals ?? LENGTH_DECIMALS[unit]);
  return options.suffix === true ? `${text} ${unit}²` : text;
}

/** `$INSUNITS` values (`UnitsType`) that are a unit offered here, and the other way round. */
const INSUNITS_OF_UNIT: Record<LengthUnit, number> = { in: 1, ft: 2, mi: 3, mm: 4, cm: 5, m: 6, km: 7, mil: 9, yd: 10 };
const UNIT_OF_INSUNITS = new Map<number, LengthUnit>(LENGTH_UNITS.map((unit) => [INSUNITS_OF_UNIT[unit], unit]));

/** Metres in one drawing unit, for every `UnitsType` the format has; Unitless (0) has none of its own. */
const METRES_PER_INSUNITS: Record<number, number> = {
  1: 0.0254,
  2: 0.3048,
  3: 1609.344,
  4: 0.001,
  5: 0.01,
  6: 1,
  7: 1000,
  8: 2.54e-8,
  9: 2.54e-5,
  10: 0.9144,
  11: 1e-10,
  12: 1e-9,
  13: 1e-6,
  14: 0.1,
  15: 10,
  16: 100,
  17: 1e9,
  18: 149597870700,
  19: 9460730472580800,
  20: 30856775814913670,
  21: 1200 / 3937,
  22: 1 / 39.37,
  23: 3600 / 3937,
  24: 6336000 / 3937,
};

/** The drawing's unit, from its header's `insUnits`, for the strip and the conversion. */
export interface DrawingUnit {
  /** Metres in one drawing unit. Unitless is metres (D23). */
  readonly metresPerUnit: number;
  /** True when the file says no unit and metres are assumed. */
  readonly assumed: boolean;
  /** The unit offered here that the drawing is in, or null for one the dropdown lacks (microns, parsecs, ...). */
  readonly unit: LengthUnit | null;
}

export function drawingUnitOf(insUnits: number): DrawingUnit {
  const metres = METRES_PER_INSUNITS[insUnits];
  if (metres === undefined) return { metresPerUnit: 1, assumed: true, unit: 'm' };
  return { metresPerUnit: metres, assumed: false, unit: UNIT_OF_INSUNITS.get(insUnits) ?? null };
}

/** The `$INSUNITS` value that names a unit (the drawing's own, set in the strip). */
export const insUnitsOf = (unit: LengthUnit): number => INSUNITS_OF_UNIT[unit];

/** The user's unit as seen on one drawing: what converts a typed or shown number to or from drawing units. */
export interface LengthScale {
  readonly unit: LengthUnit;
  /** Metres in one drawing unit. */
  readonly metresPerDrawingUnit: number;
  /** The decimals a length shows in place of the unit's own: a PCB design's (BOARD_DECIMALS). */
  readonly decimals?: number;
}

export const METRIC_SCALE: LengthScale = { unit: 'm', metresPerDrawingUnit: 1 };

export const lengthScaleOf = (unit: LengthUnit, insUnits: number): LengthScale => ({ unit, metresPerDrawingUnit: drawingUnitOf(insUnits).metresPerUnit });

/** A typed length, in drawing units; null when it is none. */
export function parseDrawingLength(text: string, scale: LengthScale): number | null {
  const metres = parseLength(text, scale.unit);
  return metres === null ? null : metres / scale.metresPerDrawingUnit;
}

const AREA_WITH_UNIT = new RegExp(String.raw`^(${NUMBER})\s*(?:(mm|cm|km|m|in|ft|yd|mi)\s*(?:²|2|\^2))?$`, 'i');

/**
 * A typed area, in drawing units squared (surveying PRD D23): a plain number is in the user's unit squared, a number with
 * a unit and its square (`250 m²`, `250 m2`, `0.5 km2`) in that one. Null when it is none, and for an area that is not above zero.
 */
export function parseDrawingArea(text: string, scale: LengthScale): number | null {
  const match = AREA_WITH_UNIT.exec(text.trim());
  if (match === null) return null;
  const value = Number(match[1].replace(',', '.'));
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = match[2] === undefined ? scale.unit : (match[2].toLowerCase() as LengthUnit);
  const metres = METRES_PER_UNIT[unit];
  return (value * metres * metres) / (scale.metresPerDrawingUnit * scale.metresPerDrawingUnit);
}

/** A length in drawing units, as the number in the user's unit (D22), or with the unit after it. */
export function formatDrawingLength(value: number, scale: LengthScale, options: { suffix?: boolean; decimals?: number } = {}): string {
  return formatLength(value * scale.metresPerDrawingUnit, scale.unit, { ...options, decimals: options.decimals ?? scale.decimals });
}

/** An area in drawing units squared, in the user's unit squared. */
export function formatDrawingArea(value: number, scale: LengthScale, options: { suffix?: boolean; decimals?: number } = {}): string {
  return formatArea(value * scale.metresPerDrawingUnit * scale.metresPerDrawingUnit, scale.unit, { ...options, decimals: options.decimals ?? scale.decimals });
}

/** A length in drawing units as a number in the user's unit: the value a box holds. */
export const lengthToUnit = (value: number, scale: LengthScale): number => (value * scale.metresPerDrawingUnit) / METRES_PER_UNIT[scale.unit];

/** An area in drawing units squared as a number in the user's unit squared. */
export const areaToUnit = (value: number, scale: LengthScale): number => {
  const k = scale.metresPerDrawingUnit / METRES_PER_UNIT[scale.unit];
  return value * k * k;
};

/** An area in the user's unit squared, in drawing units squared. */
export const areaFromUnit = (value: number, scale: LengthScale): number => {
  const k = scale.metresPerDrawingUnit / METRES_PER_UNIT[scale.unit];
  return value / (k * k);
};

/** A length in the user's unit, in drawing units. */
export const lengthFromUnit = (value: number, scale: LengthScale): number => (value * METRES_PER_UNIT[scale.unit]) / scale.metresPerDrawingUnit;
