import { CloudFileError, viewOf } from '../file';
import { numberIn, type XmlElement } from './xml';

// The values of an E57's points. Each has a stream of its own: numbers of 4 or 8 bytes, or whole numbers with as many bits as they need, one
// after the other without anything in between.

export type Field =
  | { readonly kind: 'float'; readonly bits: 32 | 64; readonly least: number | null; readonly most: number | null }
  /** The value is \`(least whole number + what is written) × scale + offset\`. */
  | { readonly kind: 'whole'; readonly bits: number; readonly from: number; readonly scale: number; readonly offset: number; readonly least: number; readonly most: number };

const attribute = (element: XmlElement, name: string): number | null => {
  const text = element.attributes.get(name);
  const value = text === undefined ? NaN : Number(text);
  return Number.isFinite(value) ? value : null;
};

function wholeAttribute(element: XmlElement, name: string, otherwise: bigint): bigint {
  const text = element.attributes.get(name)?.trim();
  if (text === undefined || text === '') return otherwise;
  if (!/^[+-]?\d+$/u.test(text)) throw new CloudFileError('damaged', `${element.name} has no whole number as its ${name}.`);
  return BigInt(text);
}

/** Null for a text, which has no fixed length. */
export function fieldOf(element: XmlElement): Field | null {
  const type = element.attributes.get('type');
  if (type === 'Float') {
    const [least, most] = [attribute(element, 'minimum'), attribute(element, 'maximum')];
    return { kind: 'float', bits: element.attributes.get('precision') === 'single' ? 32 : 64, least, most };
  }
  if (type !== 'Integer' && type !== 'ScaledInteger') return null;
  const [low, high] = [wholeAttribute(element, 'minimum', -(2n ** 63n)), wholeAttribute(element, 'maximum', 2n ** 63n - 1n)];
  if (high < low) throw new CloudFileError('damaged', `${element.name} has its limits the wrong way round.`);
  const scaled = type === 'ScaledInteger';
  const scale = scaled ? (attribute(element, 'scale') ?? 1) : 1;
  const offset = scaled ? (attribute(element, 'offset') ?? 0) : 0;
  const bits = high === low ? 0 : (high - low).toString(2).length;
  return { kind: 'whole', bits, from: Number(low), scale, offset, least: Number(low) * scale + offset, most: Number(high) * scale + offset };
}

/** The lowest and the highest that a value can be, when that says anything. */
export function limitsOf(field: Field, low?: XmlElement, high?: XmlElement): readonly [number, number] | null {
  const said: readonly (number | null)[] = [numberIn(low), numberIn(high)];
  // A writer that knows no limits writes 0 and 0, or the largest numbers there are.
  const sensible = ([a, b]: readonly (number | null)[]): boolean => a !== null && b !== null && b > a && b - a < 1e18;
  const limits = [said, [field.least, field.most]].find(sensible);
  return limits === undefined ? null : (limits as [number, number]);
}

/** So many values, from the bytes of a stream; the first begins at bit `skip` of them. */
export function readValues(field: Field, bytes: Uint8Array, skip: number, count: number): Float64Array {
  const values = new Float64Array(count);
  if (field.kind === 'float') {
    const view = viewOf(bytes);
    if (field.bits === 32) for (let i = 0; i < count; i++) values[i] = view.getFloat32(4 * i, true);
    else for (let i = 0; i < count; i++) values[i] = view.getFloat64(8 * i, true);
    return values;
  }
  const { bits, from, scale, offset } = field;
  for (let i = 0, bit = skip; i < count; i++, bit += bits) {
    let at = bit >>> 3;
    let have = Math.min(8 - (bit & 7), bits);
    let value = (bytes[at] >> (bit & 7)) & ((1 << have) - 1);
    while (have < bits) {
      const take = Math.min(8, bits - have);
      value += (bytes[++at] & ((1 << take) - 1)) * 2 ** have;
      have += take;
    }
    values[i] = (from + value) * scale + offset;
  }
  return values;
}
