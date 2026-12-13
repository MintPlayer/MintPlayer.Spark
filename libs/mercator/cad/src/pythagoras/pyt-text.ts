const utf8 = new TextDecoder('utf-8', { fatal: true });
const windows1252 = new TextDecoder('windows-1252');

/**
 * A text as an MTEXT's value: its line breaks (a carriage return in Pythagoras' files) as \P, as the DWG export writes them,
 * its tabs as they are, and the characters MTEXT reads as codes escaped. Any other control character is a code of
 * Pythagoras' own, and left out.
 */
export const mtextOf = (text: string): string =>
  text
    .replace(/[\\{}]/g, '\\$&')
    .replace(/\r\n|\r|\n/g, '\\P')
    .replace(/[\x00-\x08\x0b-\x1f]/g, '');

/**
 * The text a Pythagoras string holds, from its bytes read one per character. A drawing (.pyt) writes UTF-8: "ë" is the
 * two bytes C3 AB, on the texts of the surveys checked against their DWG export (S12). Bytes that are not UTF-8 are read as
 * Windows-1252, the code page of the older files, such as a symbol library.
 */
export function decodePytText(raw: string): string {
  if (!/[\x80-\xff]/.test(raw)) return raw;
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  try {
    return utf8.decode(bytes);
  } catch {
    return windows1252.decode(bytes);
  }
}
