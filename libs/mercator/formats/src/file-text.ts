// The characters of a survey file (docs/mercator_surveying_PRD.md D8): no list says which set it was written in, so it is told
// from the bytes. Windows-1252 is what is left when the bytes are no UTF-8: every one-byte list of F1 reads right with it.

export type TextEncoding = 'utf-8' | 'windows-1252' | 'utf-16le' | 'utf-16be';

export const TEXT_ENCODINGS: readonly TextEncoding[] = ['utf-8', 'windows-1252', 'utf-16le', 'utf-16be'];

export function detectEncoding(bytes: Uint8Array): TextEncoding {
  const [a, b, c, d] = bytes;
  if (a === 0xff && b === 0xfe) return 'utf-16le';
  if (a === 0xfe && b === 0xff) return 'utf-16be';
  // Without a byte order mark: a list starts with ASCII, so every other byte is 0.
  if (b === 0 && d === 0 && a !== 0 && c !== 0 && bytes.length >= 4) return 'utf-16le';
  if (a === 0 && c === 0 && b !== 0 && d !== 0 && bytes.length >= 4) return 'utf-16be';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

/** The bytes as text, without a byte order mark. */
export const decodeText = (bytes: Uint8Array, encoding: TextEncoding): string => new TextDecoder(encoding).decode(bytes);

/**
 * Whether a decoded file is no text after all, as a photo or a `.job` is: it has characters no text has. DOS ended a text with
 * Ctrl+Z, so that one is fine.
 */
export const isBinary = (text: string): boolean => /[\u0000-\u0008\u000e-\u0019]/u.test(text.slice(0, 65_536));
