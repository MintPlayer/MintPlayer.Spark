/**
 * The text of a measured value: units, decimals, rounding, zero handling and the decimal separator (annotation PRD D5, F10).
 * 97 % of the real dimensions' texts come out as stored with these rules (S4); the rest is mostly the decimal separator
 * that a style reader did not give.
 */
import type { DimStyle } from './dim-style';

const roundTo = (v: number, step: number): number => (step > 0 ? Math.round(v / step) * step : v);

/** `toFixed` that rounds a .5 up as a person does: 0.285 with 2 places is 0.29. */
export function fixed(v: number, places: number): string {
  const p = Math.max(0, Math.min(places, 20));
  return (Math.round(v * 10 ** p + 1e-9) / 10 ** p).toFixed(p);
}

function suppressZeros(s: string, zin: number): string {
  let out = s;
  if (out.includes('.')) {
    if (zin & 8) out = out.replace(/0+$/, '').replace(/\.$/, '');
    if (zin & 4) out = out.replace(/^(-?)0\./, '$1.');
  } else if (zin & 4) {
    out = out.replace(/^(-?)0$/, '$1');
    if (out === '') out = '0';
  }
  return out;
}

function withSeparator(s: string, sep: string): string {
  return sep === '.' || sep === '' ? s : s.replace('.', sep);
}

function fraction(frac: number, denominator: number): string {
  // The fraction n/d in lowest terms, from a part of one.
  let n = Math.round(frac * denominator);
  let d = denominator;
  while (n > 0 && n % 2 === 0 && d % 2 === 0) {
    n /= 2;
    d /= 2;
  }
  return n === 0 ? '' : `${n}/${d}`;
}

/** Feet and inches from inches: engineering has decimal inches, architectural has fractions. */
function feetInches(inches: number, architectural: boolean, places: number, zin: number): string {
  const sign = inches < 0 ? '-' : '';
  let v = Math.abs(inches);
  const denominator = 2 ** Math.max(0, Math.min(places, 8));
  // Round to the precision first, so 11.999 inches becomes a foot.
  v = architectural ? Math.round(v * denominator) / denominator : Math.round(v * 10 ** places) / 10 ** places;
  const feet = Math.floor(v / 12);
  const rest = v - feet * 12;
  const whole = Math.floor(rest + 1e-9);
  const frac = rest - whole;
  let inch: string;
  if (architectural) {
    const f = fraction(frac, denominator);
    inch = f ? (whole > 0 ? `${whole}-${f}` : f) : `${whole}`;
  } else {
    inch = fixed(rest, places);
    if (zin & 8) inch = inch.replace(/0+$/, '').replace(/\.$/, '');
  }
  const showFeet = feet > 0 || (zin & 1) === 1 || (zin & 3) === 1 || (zin & 3) === 2;
  const showInches = rest > 1e-9 || feet === 0 || (zin & 3) === 1 || (zin & 3) === 3;
  const parts: string[] = [];
  if (showFeet) parts.push(`${feet}'`);
  if (showInches) parts.push(`${inch}"`);
  return sign + (parts.length === 2 ? `${parts[0]}-${parts[1]}` : (parts[0] ?? '0"'));
}

/** A length as the style writes it: DIMLFAC, DIMRND, DIMLUNIT, DIMDEC, DIMZIN, DIMDSEP. No prefix or suffix. */
export function formatLength(value: number, style: DimStyle, decimals = style.dimdec, zin = style.dimzin): string {
  let v = value * (style.dimlfac === 0 ? 1 : Math.abs(style.dimlfac));
  v = roundTo(v, style.dimrnd);
  const negative = v < 0;
  v = Math.abs(v);
  let body: string;
  switch (style.dimlunit) {
    case 1: {
      // Scientific: 1.23E+02.
      const exp = v === 0 ? 0 : Math.floor(Math.log10(v));
      const mant = v / 10 ** exp;
      body = `${suppressZeros(fixed(mant, decimals), zin)}E${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
      break;
    }
    case 3:
      body = feetInches(v, false, decimals, zin);
      break;
    case 4:
      body = feetInches(v, true, decimals, zin);
      break;
    case 5: {
      const d = 2 ** Math.max(0, Math.min(decimals, 8));
      const r = Math.round(v * d) / d;
      const whole = Math.floor(r + 1e-9);
      const f = fraction(r - whole, d);
      body = f ? (whole > 0 ? `${whole} ${f}` : f) : `${whole}`;
      break;
    }
    default:
      body = suppressZeros(fixed(v, decimals), zin);
  }
  const zero = /^[-.0 ]*$/.test(body) && !/[1-9]/.test(body);
  return withSeparator((negative && !zero ? '-' : '') + body, style.dimdsep);
}

/** An angle in radians as DIMAUNIT says: degrees, degrees minutes seconds, gradians (gon) or radians. */
export function formatAngle(radians: number, style: DimStyle): string {
  const dec = style.dimadec >= 0 ? style.dimadec : style.dimdec;
  const azin = style.dimazin;
  const sep = style.dimdsep;
  const trim = (s: string): string => {
    let out = s;
    if (out.includes('.')) {
      if (azin & 2) out = out.replace(/0+$/, '').replace(/\.$/, '');
      if (azin & 1) out = out.replace(/^(-?)0\./, '$1.');
    }
    return out;
  };
  switch (style.dimaunit) {
    case 1: {
      const total = (Math.abs(radians) * 180) / Math.PI;
      const places = Math.max(0, dec - 2);
      let d = Math.floor(total + 1e-9);
      let m = Math.floor((total - d) * 60 + 1e-9);
      let s = ((total - d) * 60 - m) * 60;
      s = Math.round(s * 10 ** places) / 10 ** places;
      if (s >= 60) {
        s -= 60;
        m += 1;
      }
      if (m >= 60) {
        m -= 60;
        d += 1;
      }
      let out = `${d}°`;
      if (dec >= 1) out += `${String(m).padStart(2, '0')}'`;
      if (dec >= 2) out += `${places > 0 ? fixed(s, places).padStart(3 + places, '0') : String(Math.round(s)).padStart(2, '0')}"`;
      if (azin & 2) out = out.replace(/(?:00"|00')+$/, '').replace(/°$/, '°');
      return (radians < 0 ? '-' : '') + withSeparator(out, sep);
    }
    case 2:
      return withSeparator(`${trim(fixed((radians * 200) / Math.PI, dec))}g`, sep);
    case 3:
      return withSeparator(`${trim(fixed(radians, dec))}r`, sep);
    default:
      return withSeparator(`${trim(fixed((radians * 180) / Math.PI, dec))}°`, sep);
  }
}

/** Where `<>` stands in a DIMPOST-like string; with none the string is a suffix. */
export function applyPost(number: string, post: string): string {
  if (!post) return number;
  return post.includes('<>') ? post.replace('<>', number) : number + post;
}
