import { CloudFileError, columnsFor, FARTHEST, toByte, usualLimits, type ByteFile, type CloudPart, type PointColumns, type PointValues, type Triple } from './file';

// Lists of points as text: XYZ, PTS, and whatever else has one point on a line. Which column is what isn't written anywhere as a rule, so it is
// seen in some of the lines, unless there is a line with names.

/** Bytes in a piece. */
const PIECE = 4 << 20;
/** Bytes that are looked at in three places to see what the columns are. */
const SAMPLE = 64 << 10;
const MOST_COLUMNS = 32;

export interface TextHow {
  /** The columns of x, y and z. */
  readonly place: Triple;
  readonly brightness: number | null;
  readonly colors: Triple | null;
  /** What is white, or as bright as it gets; and what is black. */
  readonly brightnessLimits: readonly [number, number];
  readonly colorMost: number;
  /** A comma is in the numbers, and not between them. */
  readonly commas: boolean;
}

export type TextPart = CloudPart<TextHow>;

export async function openText(file: ByteFile): Promise<TextPart> {
  const starts = [...new Set([0, Math.floor(file.size / 2), Math.max(file.size - SAMPLE, 0)])];
  const samples = await Promise.all(starts.map(async (at) => file.read(at, Math.min(SAMPLE, file.size - at))));
  if (samples.some((bytes) => bytes.includes(0))) throw new CloudFileError('kind', 'Not a text.');
  // The first and the last line of a sample can be a part of one, except where the file begins and ends.
  const texts = samples.map((bytes, i) => {
    const lines = new TextDecoder().decode(bytes).split(/\r\n|\r|\n/u);
    return lines.slice(i === 0 ? 0 : 1, starts[i] + bytes.length < file.size ? -1 : undefined);
  });
  const lines = texts.flat().filter((line) => line.trim() !== '');
  const commas = decimalCommas(lines);
  const separator = commas ? /[\s;]+/u : /[\s;,]+/u;
  const split = (line: string): string[] => line.replace(/^\uFEFF/u, '').trim().split(separator).filter((word) => word !== '');
  const rows = lines.map(split);
  const isRow = (words: readonly string[]): boolean => words.length >= 3 && words.every((word) => NUMBER.test(word));
  const good = rows.filter(isRow);
  // Another text can have a line of three numbers too.
  if (good.length === 0 || good.length < rows.filter((words) => words.length > 1).length / 3) throw new CloudFileError('kind', 'Not a list of points.');

  const width = mostCommon(good.map((words) => words.length));
  const numbers = good.filter((words) => words.length === width).map((words) => words.map((word) => Number(word.replace(',', '.'))));
  const names = rows.slice(0, rows.findIndex(isRow)).map((words) => words.map((word) => word.replace(/^[#/]+/u, '').toLowerCase()).filter((word) => word !== ''));
  const { place, brightness, colors } = columnsByName(names.find((words) => words.length === width)) ?? columnsBySight(numbers, width);

  const column = (index: number): number[] => numbers.map((row) => row[index]);
  const decimals = Math.max(...good.flatMap((words) => place.map((index) => decimalsOf(words[index] ?? ''))));
  const offset = place.map((index) => Math.round(numbers[0][index])) as unknown as Triple;
  // The rest of the file may go four times as far as what was looked at.
  const far = 4 * mostOf(place.flatMap((index, a) => column(index).map((value) => Math.abs(value - offset[a]))));
  const scale = 10 ** Math.max(-Math.min(decimals, 5), Math.ceil(Math.log10(Math.max(far, 1) / FARTHEST)));
  const first = texts[0].find((line) => line.trim() !== '')?.trim() ?? '';
  return {
    kind: 'text',
    name: null,
    // A PTS file begins with how many there are.
    points: /^\d+$/u.test(first) ? Number(first) : null,
    scale: [scale, scale, scale],
    offset,
    box: null,
    has: { brightness: brightness !== null, kind: false, colors: colors !== null },
    crs: null,
    pieces: Math.ceil(file.size / PIECE),
    how: { place, brightness, colors, brightnessLimits: brightness === null ? [0, 1] : usualLimits(column(brightness)), colorMost: colors === null ? 255 : usualLimits(colors.flatMap(column))[1], commas },
  };
}

const NUMBER = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/u;

/** How many numbers stand behind the point: 4 in `12.3456`, and 2 in `225e-2`. */
function decimalsOf(word: string): number {
  const [, behind, power] = /^[^.,eE]*(?:[.,](\d*))?(?:[eE]([+-]?\d+))?$/u.exec(word) ?? [];
  return Math.max((behind?.length ?? 0) - Number(power ?? 0), 0);
}

/** `1,5;2,5;3,5` or `1,5 2,5 3,5`: when each number has one comma at most, and something else is between them. */
function decimalCommas(lines: readonly string[]): boolean {
  const some = lines.filter((line) => line.includes(','));
  const words = some.map((line) => line.trim().split(/[\s;]+/u).filter((word) => word !== ''));
  return some.length > 0 && some.every((line) => !line.includes('.')) && words.filter((one) => one.length >= 3 && one.every((word) => NUMBER.test(word))).length > some.length / 2;
}

function mostCommon(values: readonly number[]): number {
  const times = new Map<number, number>();
  for (const value of values) times.set(value, (times.get(value) ?? 0) + 1);
  return [...times].reduce((best, one) => (one[1] > best[1] ? one : best))[0];
}

const mostOf = (values: readonly number[]): number => values.reduce((most, value) => Math.max(most, value), -Infinity);

type Columns = Pick<TextHow, 'place' | 'brightness' | 'colors'>;

function columnsByName(names: readonly string[] | undefined): Columns | null {
  if (names === undefined) return null;
  const find = (...ways: string[]): number => names.findIndex((name) => ways.includes(name));
  const place: Triple = [find('x', 'east', 'easting'), find('y', 'north', 'northing'), find('z', 'h', 'height', 'elevation')];
  if (place.some((index) => index < 0)) return null;
  const colors: Triple = [find('r', 'red'), find('g', 'green'), find('b', 'blue')];
  const brightness = find('i', 'intensity', 'reflectance');
  return { place, brightness: brightness < 0 ? null : brightness, colors: colors.some((index) => index < 0) ? null : colors };
}

function columnsBySight(rows: readonly (readonly number[])[], width: number): Columns {
  const isColor = (from: number): boolean => width >= from + 3 && rows.every((row) => row.slice(from, from + 3).every((value) => Number.isInteger(value) && value >= 0 && value <= 255));
  const place: Triple = [0, 1, 2];
  // PTS has the brightness before the colour, and most lists that have both do as it does.
  if (isColor(4)) return { place, brightness: 3, colors: [4, 5, 6] };
  if (isColor(3)) return { place, brightness: width === 7 ? 6 : null, colors: [3, 4, 5] };
  return { place, brightness: width === 4 || width === 5 ? 3 : null, colors: null };
}

const [TAB, LINE, RETURN, SPACE, PLUS, COMMA, MINUS, POINT, SEMICOLON] = [9, 10, 13, 32, 43, 44, 45, 46, 59];

export async function readText(file: ByteFile, part: TextPart, piece: number): Promise<PointColumns> {
  const { how, scale, offset, has } = part;
  const bytes = await linesOf(file, piece);
  const row = new Float64Array(MOST_COLUMNS);
  // A line of a point has 6 bytes at least ("1 2 3" and its end). Most have many more, so the lists grow.
  let out = columnsFor(Math.min(1 << 16, Math.ceil(bytes.length / 6)), has);
  let kept = 0;
  let lost = 0;
  const needed = Math.max(...how.place) + 1;
  for (let at = 0; at < bytes.length; ) {
    const width = (at = readRow(bytes, at, row, how.commas)) >= 0 ? rowWidth : 0;
    if (width < needed) continue;
    if (kept === out.x.length) out = larger(out, has);
    // A line with something else than three numbers at the place is no point; one too far away is a point that is lost.
    if (Number.isNaN(row[how.place[0]] + row[how.place[1]] + row[how.place[2]])) continue;
    let good = true;
    for (let a = 0; a < 3; a++) {
      const value = (row[how.place[a]] - offset[a]) / scale[a];
      const whole = Math.round(value);
      good &&= Math.abs(whole) < FARTHEST;
      (a === 0 ? out.x : a === 1 ? out.y : out.z)[kept] = whole;
    }
    if (!good) {
      lost++;
      continue;
    }
    if (how.brightness !== null) {
      const [low, high] = how.brightnessLimits;
      const value = how.brightness < width ? (row[how.brightness] - low) / (high - low) : 0;
      out.brightness![kept] = Math.min(Math.max(Math.round(value * 65535), 0), 65535);
    }
    if (how.colors !== null) for (let c = 0; c < 3; c++) out.colors![3 * kept + c] = how.colors[c] < width ? toByte(row[how.colors[c]], 0, how.colorMost) : 0;
    kept++;
  }
  return { ...out, count: kept, lost };
}

/** The lines that begin in a piece. */
async function linesOf(file: ByteFile, piece: number): Promise<Uint8Array> {
  const at = piece * PIECE;
  const end = Math.min(at + PIECE, file.size);
  // One byte earlier: if that ends a line, the piece begins with a whole one.
  let bytes = await file.read(Math.max(at - 1, 0), end - Math.max(at - 1, 0));
  const isEnd = (byte: number): boolean => byte === LINE || byte === RETURN;
  let from = 0;
  if (at > 0) {
    while (from < bytes.length && !isEnd(bytes[from])) from++;
    if (from === bytes.length) return new Uint8Array(0);
  }
  for (let next = end; next < file.size && !isEnd(bytes[bytes.length - 1]); ) {
    const more = await file.read(next, Math.min(4096, file.size - next));
    const stop = more.findIndex(isEnd);
    const joined = new Uint8Array(bytes.length + (stop < 0 ? more.length : stop + 1));
    joined.set(bytes);
    joined.set(more.subarray(0, joined.length - bytes.length), bytes.length);
    bytes = joined;
    next += more.length;
  }
  return bytes.subarray(from);
}

const larger = (columns: PointColumns, has: PointValues): PointColumns => {
  const next = columnsFor(2 * columns.x.length, has);
  for (const name of ['x', 'y', 'z', 'brightness', 'kind', 'colors'] as const) next[name]?.set(columns[name]!);
  return next;
};

/** How many numbers the last row had. A second result without an object for every line of a file with millions of them. */
let rowWidth = 0;

/** Reads the numbers of a line, NaN for a word that is none, and gives where the next line begins. */
function readRow(bytes: Uint8Array, at: number, row: Float64Array, commas: boolean): number {
  rowWidth = 0;
  for (;;) {
    let byte = bytes[at];
    while (byte === SPACE || byte === TAB || byte === SEMICOLON || (byte === COMMA && !commas)) byte = bytes[++at];
    if (at >= bytes.length) return at;
    if (byte === LINE || byte === RETURN) return at + 1;
    // The mark at the start of a file.
    if (byte === 0xef && bytes[at + 1] === 0xbb) {
      at += 3;
      continue;
    }
    const minus = byte === MINUS;
    if (minus || byte === PLUS) byte = bytes[++at];
    let digits = 0;
    let power = 0;
    let value = 0;
    let behind = false;
    for (; ; byte = bytes[++at]) {
      if (byte >= 48 && byte <= 57) {
        digits++;
        // Past 2^53 more digits don't fit; they only make the number larger.
        if (value < 9e14) {
          value = 10 * value + byte - 48;
          if (behind) power--;
        } else if (!behind) power++;
      } else if (!behind && (byte === POINT || (byte === COMMA && commas))) behind = true;
      else break;
    }
    if (digits > 0 && (byte === 69 || byte === 101)) {
      let sign = 1;
      let exponent = 0;
      byte = bytes[++at];
      if (byte === MINUS || byte === PLUS) {
        sign = byte === MINUS ? -1 : 1;
        byte = bytes[++at];
      }
      for (; byte >= 48 && byte <= 57; byte = bytes[++at]) exponent = 10 * exponent + byte - 48;
      power += sign * exponent;
    }
    const ends = at >= bytes.length || byte === SPACE || byte === TAB || byte === SEMICOLON || byte === LINE || byte === RETURN || (byte === COMMA && !commas);
    if (!ends || digits === 0) {
      // A word: to its end.
      while (at < bytes.length && byte !== SPACE && byte !== TAB && byte !== SEMICOLON && byte !== LINE && byte !== RETURN && (byte !== COMMA || commas)) byte = bytes[++at];
      value = NaN;
    } else if (power < 0) value /= 10 ** -power;
    else if (power > 0) value *= 10 ** power;
    if (rowWidth < row.length) row[rowWidth++] = minus ? -value : value;
  }
}
