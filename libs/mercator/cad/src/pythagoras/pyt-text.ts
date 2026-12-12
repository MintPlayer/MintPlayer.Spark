const utf8 = new TextDecoder('utf-8', { fatal: true });
const windows1252 = new TextDecoder('windows-1252');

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
