import { fromRadians, toRadians } from '@mintplayer/mercator-core';
import { formatColor, formatLineWeight, formatTransparency, parseColor, parseLineWeight, parseTransparency, type PropertyRow } from '@mintplayer/mercator-snap';

/** The unit an angle is shown and typed in: gon, or else degrees. */
export type AngleUnit = 'gon' | 'deg';

/** The unit of the readout's setting: gon, or else degrees. */
export const angleUnitOf = (setting: string): AngleUnit => (setting === 'gon' ? 'gon' : 'deg');

/** A number as a field shows it: no float noise past the sixth decimal. */
const shownNumber = (value: number): string => String(Math.round(value * 1e6) / 1e6);

/** A typed number, a decimal comma accepted; null when it is none. */
const typedNumber = (text: string): number | null => (/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(text.trim()) ? Number(text.trim().replace(',', '.')) : null);

/** A row's label key: `app.prop<Key>`. */
export const propertyLabel = (row: Pick<PropertyRow, 'key'>): string => `app.prop${row.key.charAt(0).toUpperCase()}${row.key.slice(1)}`;

/**
 * A row's value as a field shows it (§5.38): a colour, a lineweight and a transparency as they are typed, an angle in the
 * readout's unit; empty when the selection differs. The properties panel's and the Style dialog's (§5.54).
 */
export function propertyText(row: PropertyRow, unit: AngleUnit): string {
  const value = row.value;
  if (value === null) return '';
  switch (row.kind) {
    case 'color':
      return formatColor(value as number);
    case 'lineweight':
      return formatLineWeight(value as number);
    case 'transparency':
      return formatTransparency(value as number);
    case 'angle':
      return shownNumber(fromRadians(value as number, unit));
    case 'number':
      return shownNumber(value as number);
    default:
      return String(value);
  }
}

/** A field's text parsed by its row's kind; null when it is no value of that kind. */
export function parsePropertyText(row: PropertyRow, text: string, unit: AngleUnit): string | number | null {
  switch (row.kind) {
    case 'color':
      return parseColor(text);
    case 'lineweight':
      return parseLineWeight(text);
    case 'transparency':
      return parseTransparency(text);
    case 'angle': {
      const n = typedNumber(text);
      return n === null ? null : toRadians(n, unit);
    }
    case 'number':
      return typedNumber(text);
    case 'layer':
    case 'linetype':
      return text.trim() === '' ? null : text.trim();
    default:
      return text;
  }
}
