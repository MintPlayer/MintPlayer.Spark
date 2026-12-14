/**
 * Typed numbers (annotation PRD D23). A number typed over a dimension's measured value exists on purpose (a length from a
 * deed), but one that nobody corrected after a change looks the same on paper. This lists them, by how much they differ.
 *
 * A typed text with `<>` keeps the measured value and is not in the list; neither are words.
 */
import { effectiveStyle, type DimensionData } from './dim-style';
import { dimensionTextParts, measure } from './measure';
import { plainText } from './match';

/** The application id of Mercator's annotation data on a drawing's objects (proposed: nothing writes it yet). */
export const ANNOT_APP = 'MERCATOR_ANNOT';
/** On a DIMENSION: "it is meant this way" (D23). A boolean, a 16-bit integer in the extended data. */
export const TYPED_SETTLED_KEY = 'typedSettled';

export interface TypedNumber {
  /** The dimension's id, or its index in the list given when it has none. */
  readonly id: string;
  readonly index: number;
  /** The typed number. */
  readonly typed: number;
  /** The typed text as written. */
  readonly text: string;
  /** The measured length in the typed number's unit. */
  readonly measured: number;
  /** typed - measured. */
  readonly difference: number;
  /** The difference is inside half a unit of the typed number's last digit: 12.35 for 12.347 is. */
  readonly withinRounding: boolean;
  /** The user said that it is meant this way. */
  readonly settled: boolean;
  /** The unit the number is in: its suffix, '' for the drawing's own. */
  readonly unit: string;
  readonly decimals: number;
}

export interface TypedNumberOptions {
  /** How many metres one drawing unit is, to compare a typed `12.35 m` with a drawing in millimetres. */
  drawingUnitMeters?: number;
}

const UNIT_METERS: Readonly<Record<string, number>> = { mm: 0.001, cm: 0.01, dm: 0.1, m: 1, km: 1000 };

interface Parsed {
  value: number;
  decimals: number;
  unit: string;
}

/** A number as a person types it: a decimal comma or point, thousands separators, a plus-minus sign and a unit. */
export function parseTypedNumber(text: string, decimalSeparator = '.'): Parsed | null {
  const t = plainText(text).replace(/^±\s*/, '').trim();
  const m = /^([+-]?)\s*([0-9][0-9.,' ]*)\s*([A-Za-z°]{0,3})$/.exec(t);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const raw = m[2].trim().replace(/[ ']/g, '');
  const lastDot = raw.lastIndexOf('.');
  const lastComma = raw.lastIndexOf(',');
  let decimalAt = -1;
  if (lastDot >= 0 && lastComma >= 0) decimalAt = Math.max(lastDot, lastComma);
  else {
    const only = lastDot >= 0 ? lastDot : lastComma;
    const mark = lastDot >= 0 ? '.' : ',';
    const count = raw.split(mark).length - 1;
    if (only >= 0 && count === 1) {
      const digitsAfter = raw.length - only - 1;
      // One mark with three digits after it is a thousands separator unless the drawing writes that mark as its decimal one.
      decimalAt = digitsAfter === 3 && mark !== decimalSeparator && !/^0/.test(raw) ? -1 : only;
    }
  }
  const intPart = (decimalAt >= 0 ? raw.slice(0, decimalAt) : raw).replace(/[.,]/g, '');
  const fracPart = decimalAt >= 0 ? raw.slice(decimalAt + 1) : '';
  if (!/^\d*$/.test(intPart) || !/^\d*$/.test(fracPart)) return null;
  const value = sign * Number(`${intPart || '0'}.${fracPart || '0'}`);
  if (!Number.isFinite(value)) return null;
  return { value, decimals: fracPart.length, unit: m[3] };
}

/** Every dimension with a typed number, the ones that differ most first. */
export function typedNumbers(dimensions: readonly DimensionData[], options: TypedNumberOptions = {}): TypedNumber[] {
  const out: TypedNumber[] = [];
  dimensions.forEach((d, index) => {
    if (d.text === '' || d.text === ' ' || d.text.includes('<>')) return;
    const style = effectiveStyle(d);
    const angular = d.kind === 'angular2' || d.kind === 'angular3';
    const parsed = parseTypedNumber(d.text, style.dimdsep);
    if (!parsed) return;
    let measured: number;
    if (angular) {
      if (parsed.unit !== '°') return;
      measured = (measure(d) * 180) / Math.PI;
    } else {
      measured = measure(d) * Math.abs(style.dimlfac || 1);
      const styleSuffix = /^[A-Za-z]{1,2}$/.test(style.dimpost.replace('<>', '').trim()) ? style.dimpost.replace('<>', '').trim() : '';
      const target = UNIT_METERS[parsed.unit];
      const known = UNIT_METERS[styleSuffix];
      if (target !== undefined) {
        if (known !== undefined) measured = (measured * known) / target;
        // A style with a linear scale factor (DIMLFAC 0.001 for a drawing in millimetres) has converted the value already: not twice.
        else if (options.drawingUnitMeters !== undefined && Math.abs(style.dimlfac || 1) === 1) measured = (measured * options.drawingUnitMeters) / target;
      } else if (parsed.unit !== '' && known === undefined) return;
    }
    const difference = parsed.value - measured;
    const half = 0.5 * 10 ** -parsed.decimals;
    out.push({
      id: d.id ?? String(index),
      index,
      typed: parsed.value,
      text: d.text,
      measured,
      difference,
      withinRounding: Math.abs(difference) <= half + 1e-9,
      settled: d.typedSettled === true,
      unit: parsed.unit,
      decimals: parsed.decimals,
    });
  });
  // Those that differ first, the largest difference at the top; the others in drawing order.
  return out.sort((a, b) => Number(a.withinRounding) - Number(b.withinRounding) || Math.abs(b.difference) - Math.abs(a.difference) || a.index - b.index);
}

/** Those that need a mark on the screen: they differ by more than their own rounding and nobody settled them (D23). */
export const marked = (list: readonly TypedNumber[]): TypedNumber[] => list.filter((t) => !t.withinRounding && !t.settled);

/** The count the check before plotting reports (D12): typed numbers that differ and are not settled. */
export const unsettledCount = (list: readonly TypedNumber[]): number => marked(list).length;

/** The text a dimension would show if its typed number were replaced by the measured length ("use the measured length"). */
export const measuredTextOf = (d: DimensionData): string => dimensionTextParts({ ...d, text: '' }).text;
