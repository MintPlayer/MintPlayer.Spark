export type Format = 'musicxml' | 'mxl' | 'midi' | 'abc' | 'gp';

const EXTENSIONS: Readonly<Record<string, Format>> = { musicxml: 'musicxml', xml: 'musicxml', mxl: 'mxl', mid: 'midi', midi: 'midi', abc: 'abc', gp: 'gp', gp3: 'gp', gp4: 'gp', gp5: 'gp', gpx: 'gp' };

/** Enough of a file to know it by. */
const HEAD = 8 * 1024;

/** The format by what is in the file, else by its name. */
export function detect(input: Uint8Array | string, name?: string): Format | 'unknown' {
  const extension = EXTENSIONS[/\.([a-z]+\d?)$/i.exec(name ?? '')?.[1].toLowerCase() ?? ''];
  let text: string;
  if (typeof input === 'string') text = input.slice(0, HEAD);
  else {
    if (input[0] === 0x4d && input[1] === 0x54 && input[2] === 0x68 && input[3] === 0x64) return 'midi';
    // A zip archive: MXL, or a Guitar Pro file, whose list of names is at its end.
    if (input[0] === 0x50 && input[1] === 0x4b) return new TextDecoder('latin1').decode(input.subarray(-64 * 1024)).includes('Content/score.gpif') ? 'gp' : 'mxl';
    const start = new TextDecoder('latin1').decode(input.subarray(0, 16));
    // Before version 6 of Guitar Pro, and version 6.
    if (start.startsWith('FICHIER GUITAR', 1) || start.startsWith('BCFZ') || start.startsWith('BCFS')) return 'gp';
    const encoding = input[0] === 0xff && input[1] === 0xfe ? 'utf-16le' : input[0] === 0xfe && input[1] === 0xff ? 'utf-16be' : 'utf-8';
    text = new TextDecoder(encoding).decode(input.subarray(0, HEAD));
  }
  text = text.trimStart();
  if (text.startsWith('<')) {
    if (/<(!DOCTYPE\s+)?score-(partwise|timewise)/.test(text)) return 'musicxml';
    return extension === 'musicxml' ? 'musicxml' : 'unknown';
  }
  // Every ABC tune has a key.
  if (/^K:/m.test(text) || (/^X:\s*\d/.test(text) && /^[A-Za-z]:/m.test(text))) return 'abc';
  return extension ?? 'unknown';
}
