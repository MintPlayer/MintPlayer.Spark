// Small text helpers for PDF syntax: numbers, strings, names, dates. No state, no dependencies.

const encoder = new TextEncoder();

/** The bytes of a string as UTF-8 (all PDF syntax we write is ASCII; only XMP is not). */
export function utf8(text: string): Uint8Array {
  return encoder.encode(text);
}

/**
 * Makes the function that writes a number as short as `decimals` allows (annotation PRD F4, D13):
 * rounded, trailing zeros dropped, no exponent, no "-0". A number that is not finite is a bug of the caller, so it throws.
 */
export function makeNumberFormatter(decimals: number): (value: number) => string {
  const factor = Math.pow(10, decimals);
  return (value: number): string => {
    const rounded = Math.round(value * factor) / factor;
    if (rounded === 0) {
      return '0';
    }
    if (!Number.isFinite(rounded)) {
      throw new RangeError(`PDF: a coordinate is not a finite number (${value})`);
    }
    // Numbers this large would be written with an exponent, which PDF does not know.
    if (Math.abs(rounded) >= 1e21) {
      throw new RangeError(`PDF: a coordinate is too large (${value})`);
    }
    return String(rounded);
  };
}

/** A text string for the document info and outlines: a literal when it is ASCII, else UTF-16BE in hex with a byte-order mark. */
export function pdfText(text: string): string {
  let ascii = true;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) {
      ascii = false;
      break;
    }
  }
  if (ascii) {
    return '(' + text.replace(/[\\()]/g, '\\$&') + ')';
  }
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) {
    hex += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return '<' + hex + '>';
}

/** A name object, with every byte outside the regular printable ASCII written as #xx. */
export function pdfName(name: string): string {
  let out = '/';
  for (const byte of utf8(name)) {
    const regular = byte > 0x20 && byte < 0x7f && !'()<>[]{}/%#'.includes(String.fromCharCode(byte));
    out += regular ? String.fromCharCode(byte) : '#' + byte.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

/** The bytes as a hex string, `<0A1B...>`. */
export function hexString(bytes: ArrayLike<number>): string {
  let out = '<';
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] as number).toString(16).toUpperCase().padStart(2, '0');
  }
  return out + '>';
}

/** A glyph or character code as four hex digits. */
export function hex4(value: number): string {
  return value.toString(16).toUpperCase().padStart(4, '0');
}

const two = (v: number): string => String(v).padStart(2, '0');

/** `D:20261214103000Z` for the document info. */
export function pdfDate(date: Date): string {
  return `D:${date.getUTCFullYear()}${two(date.getUTCMonth() + 1)}${two(date.getUTCDate())}${two(date.getUTCHours())}${two(date.getUTCMinutes())}${two(date.getUTCSeconds())}Z`;
}

/** `2026-12-14T10:30:00Z` for XMP. */
export function isoDate(date: Date): string {
  return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}T${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}Z`;
}

/** A 64-bit FNV-1a hash of the bytes as 16 hex digits (for the file id and for finding the same image twice). */
export function fnv64(bytes: Uint8Array, seed = 0): string {
  let h1 = (0x811c9dc5 ^ seed) >>> 0;
  let h2 = (0x01000193 + seed * 7919) >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] as number;
    h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((b + i) & 0xff), 0x85ebca6b) >>> 0;
    h2 = (h2 ^ (h2 >>> 13)) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** Escapes text for an XML element or attribute. */
export function xmlEscape(text: string): string {
  return text.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] as string);
}
