// Writes a small file of version 3, 4 or 5.0 for the tests, by the description in NOTICE.md: Guitar Pro 8 saves 5.10 only.

export type Version = '3.00' | '4.06' | '5.00' | '5.10';

export interface TestNote {
  /** From 1, the highest string. */
  readonly string: number;
  readonly fret: number;
  readonly kind?: 'tie' | 'dead';
  /** The two sums of effects, and the bytes that they ask for. */
  readonly effects?: readonly [first: number, second: number, ...rest: number[]];
}

export interface TestBeat {
  /** -2 is a whole note, 0 a quarter. */
  readonly value?: number;
  readonly dotted?: boolean;
  readonly tuplet?: number;
  /** A chord diagram in the short form and in the long one. */
  readonly chord?: 'short' | 'long';
  readonly bpm?: number;
  readonly notes: readonly TestNote[];
}

export interface TestBar {
  /** The sum that says what follows, and what follows. */
  readonly flags?: number;
  readonly rest?: readonly number[];
  readonly beats: readonly TestBeat[];
}

export function testFile(version: Version, bars: readonly TestBar[], words = ''): Uint8Array {
  const out: number[] = [];
  const is5 = version.startsWith('5');
  const is3 = version.startsWith('3');
  const byte = (...values: number[]): void => void out.push(...values.map((v) => v & 255));
  const whole = (value: number): void => byte(value, value >> 8, value >> 16, value >> 24);
  const many = (count: number, value = 0): void => byte(...new Array<number>(count).fill(value));
  const letters = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
  const fixed = (text: string, size: number): void => {
    byte(text.length, ...letters(text));
    many(size - text.length);
  };
  const text = (value: string): void => {
    whole(value.length + 1);
    fixed(value, value.length);
  };

  fixed(`FICHIER GUITAR PRO v${version}`, 30);
  // é as the code page has it.
  for (const line of ['\xc9t\xe9', '', 'Artist', '', ...(is5 ? ['Words'] : []), 'Music', 'Copyright', '', '']) text(line);
  whole(1);
  text('A notice');
  if (!is5) byte(0);
  if (!is3) {
    whole(1);
    for (let i = 0; i < 5; i++) {
      whole(1);
      whole(i === 0 ? words.length : 0);
      if (i === 0) byte(...letters(words));
    }
  }
  if (is5) {
    many(version === '5.10' ? 19 : 0);
    many(30);
    for (let i = 0; i < 11; i++) text('');
  }
  whole(100);
  if (version === '5.10') byte(0);
  // A sharp.
  if (is3) whole(1);
  else byte(1, 0, 0, 0, 0);
  for (let i = 0; i < 64; i++) {
    whole(i === 9 ? 0 : 25);
    byte(8, 16, 0, 0, 0, 0, 0, 0);
  }
  if (is5) {
    many(38, 255);
    whole(0);
  }
  whole(bars.length);
  whole(1);
  for (const { flags = 0, rest = [] } of bars) {
    byte(flags, ...rest);
    if (!is5) continue;
    // The beams of a new meter, no ending, no swing.
    if ((flags & 3) !== 0) many(4, 2);
    many(3);
  }
  byte(0);
  fixed('Guitar', 40);
  whole(6);
  for (const key of [64, 59, 55, 50, 45, 40, 0]) whole(key);
  for (const value of [1, 1, 2, 24, 2, 0]) whole(value);
  if (version === '5.10') {
    many(49);
    text('');
    text('');
  } else if (is5) many(45);

  for (const { beats } of bars) {
    if (is5) byte(0);
    whole(beats.length);
    beats.forEach((beat) => writeBeat(beat));
    // The second voice has nothing.
    if (is5) whole(0);
  }

  function writeBeat({ value = 0, dotted, tuplet, chord, bpm, notes }: TestBeat): void {
    const isRest = notes.length === 0;
    byte((dotted ? 1 : 0) | (chord ? 2 : 0) | (bpm === undefined ? 0 : 16) | (tuplet === undefined ? 0 : 32) | (isRest ? 64 : 0));
    if (isRest) byte(2);
    byte(value);
    if (tuplet !== undefined) whole(tuplet);
    if (chord === 'short') {
      byte(0);
      text('Am');
      whole(1);
      for (let i = 0; i < 6; i++) whole(i);
    } else if (chord === 'long') {
      byte(1);
      many(is3 ? 124 : 106, 1);
    }
    if (bpm !== undefined) {
      // No other instrument; the volume changes too.
      byte(-1);
      if (is5) many(16, 255);
      byte(10, -1, -1, -1, -1, -1);
      if (is5) text('Fast');
      whole(bpm);
      byte(1, 1);
      if (version === '5.10') byte(0);
      if (!is3) byte(0);
      if (is5) byte(0);
      if (version === '5.10') {
        text('');
        text('');
      }
    }
    byte(notes.reduce((sum, n) => sum | (1 << (7 - n.string)), 0));
    for (const { fret, kind, effects } of [...notes].sort((a, b) => a.string - b.string)) {
      byte(48 | (effects === undefined ? 0 : 8), kind === 'tie' ? 2 : kind === 'dead' ? 3 : 1, 7, fret);
      if (is5) byte(0);
      if (effects === undefined) continue;
      const [first, second, ...rest] = effects;
      byte(first, ...(is3 ? [] : [second]), ...rest);
    }
    if (is5) byte(0, 0);
  }
  return new Uint8Array(out);
}
