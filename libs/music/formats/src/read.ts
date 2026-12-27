import type { NewId, Song } from '@mintplayer/music-model';
import { readAbc } from './abc/read';
import { build } from './build';
import type { Format } from './detect';
import { detect } from './detect';
import type { Draft } from './draft';
import { FormatError } from './errors';
import type { Grid } from './midi/quantise';
import { readGuitarPro } from './guitarpro/read';
import { readMidi } from './midi/read';
import { readMusicXml } from './musicxml/read';
import type { Report } from './report';
import { Tally } from './report';

export interface ReadOptions {
  /** The file's name, for when its content does not tell its format. */
  readonly name?: string;
  readonly format?: Format;
  /** The grid that a MIDI file is quantised to. */
  readonly grid?: Grid;
  readonly newId?: NewId;
}

export interface ReadResult {
  readonly format: Format;
  readonly song: Song;
  readonly report: Report;
}

/** Ids that are not taken by anything else, so that imported records can go into a song that has others. */
const randomId: NewId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
};

function draftOf(format: Format, input: Uint8Array | string, options: ReadOptions, tally: Tally): Draft {
  if (format === 'abc') return readAbc(typeof input === 'string' ? input : new TextDecoder().decode(input), tally);
  if (format === 'midi') {
    if (typeof input === 'string') throw new FormatError('invalid');
    return readMidi(input, tally, options.grid);
  }
  if (format === 'gp') {
    if (typeof input === 'string') throw new FormatError('invalid');
    return readGuitarPro(input, tally);
  }
  return readMusicXml(input, tally);
}

/** A file or a pasted text as a song. Throws a FormatError, and nothing else. */
export function read(input: Uint8Array | string, options: ReadOptions = {}): ReadResult {
  const format = options.format ?? detect(input, options.name);
  if (format === 'unknown') throw new FormatError('unknownFormat');
  const tally = new Tally();
  try {
    const song = build(draftOf(format, input, options, tally), options.newId ?? randomId, tally);
    return { format, song, report: tally.report() };
  } catch (error) {
    // Whatever else goes wrong comes from a file that says something impossible.
    throw error instanceof FormatError ? error : new FormatError('invalid');
  }
}
