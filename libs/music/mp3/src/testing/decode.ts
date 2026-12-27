import { analysisWindow, huffmanCodes, huffmanLengths, huffmanOffsets, huffmanSizes, linbits, longBands, quadCodes, quadLengths, shortBands } from '../generated/tables';

// A plain MP3 decoder for the tests: MPEG-1 Layer III, two channels, as the encoder writes it. It follows the formulas of ISO/IEC 11172-3 (2.4.3.4)
// without any shortcut, so it is slow. It throws at whatever a file of ours may not have.

export interface DecodedFrame {
  readonly isMiddle: boolean;
  /** Of the first granule and the second. */
  readonly blocks: readonly number[];
  readonly mainBits: number;
}

export interface Decoded {
  readonly sampleRate: number;
  readonly channels: readonly Float64Array[];
  readonly frames: readonly DecodedFrame[];
}

const RATES = [44100, 48000, 32000];
const BIT_RATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const LOW_WIDTHS = [0, 0, 0, 0, 3, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4];
const HIGH_WIDTHS = [0, 1, 2, 3, 0, 1, 2, 3, 1, 2, 3, 1, 2, 3, 2, 3];
const PRETAB = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 3, 2, 0];
const LEAKS = [-0.6, -0.535, -0.33, -0.185, -0.095, -0.041, -0.0142, -0.0037];
const SHORT = 2;

class Bits {
  constructor(private readonly bytes: Uint8Array, public at = 0) {}

  read(count: number): number {
    let value = 0;
    for (let i = 0; i < count; i++, this.at++) {
      if (this.at >> 3 >= this.bytes.length) throw new Error('The data ends too early.');
      value = value * 2 + ((this.bytes[this.at >> 3] >> (7 - (this.at & 7))) & 1);
    }
    return value;
  }

  /** The next code of a book. */
  code(book: ReadonlyMap<number, number>): number {
    let key = 1;
    for (let length = 1; length <= 24; length++) {
      key = key * 2 + this.read(1);
      const found = book.get(key);
      if (found !== undefined) return found;
    }
    throw new Error('No such code.');
  }
}

const TABLES = [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 24];
const placeOf = (table: number): number => (table >= 24 ? 14 : table >= 16 ? 13 : TABLES.indexOf(table));

/** A code with a 1 before it, so that its length is known too. */
const bookOf = (codes: readonly number[], lengths: readonly number[], from: number, count: number): ReadonlyMap<number, number> =>
  new Map(Array.from({ length: count }, (_, i) => [2 ** lengths[from + i] + codes[from + i], i]));
const books = TABLES.map((_, i) => bookOf(huffmanCodes, huffmanLengths, huffmanOffsets[i], huffmanSizes[i] ** 2));
const quadBooks = [0, 16].map((from) => bookOf(quadCodes, quadLengths, from, 16));

interface Side {
  readonly length: number;
  readonly pairs: number;
  readonly gain: number;
  readonly compress: number;
  readonly block: number;
  readonly tables: readonly number[];
  readonly regions: readonly number[];
  readonly windowGains: readonly number[];
  readonly isRaised: boolean;
  readonly isCoarse: boolean;
  readonly quadTable: number;
}

function readSide(bits: Bits): Side {
  const length = bits.read(12);
  const pairs = bits.read(9);
  if (pairs > 288) throw new Error('More pairs than lines.');
  const gain = bits.read(8);
  const compress = bits.read(4);
  let block = 0;
  let tables: number[];
  let regions = [8, 999];
  let windowGains = [0, 0, 0];
  if (bits.read(1) === 1) {
    block = bits.read(2);
    if (block === 0) throw new Error('A block that is not long has to say what it is.');
    if (bits.read(1) === 1) throw new Error('Mixed blocks are not written.');
    tables = [bits.read(5), bits.read(5), 0];
    windowGains = [bits.read(3), bits.read(3), bits.read(3)];
  } else {
    tables = [bits.read(5), bits.read(5), bits.read(5)];
    regions = [bits.read(4), bits.read(3)];
  }
  return { length, pairs, gain, compress, block, tables, regions, windowGains, isRaised: bits.read(1) === 1, isCoarse: bits.read(1) === 1, quadTable: bits.read(1) };
}

/** The lines of a granule: of a short block, 192 of each window after each other. */
function readLines(bits: Bits, side: Side, rate: number): Float64Array {
  const start = bits.at;
  const isShort = side.block === SHORT;
  const [scaled, border] = isShort ? [36, 18] : [21, 11];
  const factors = Array.from({ length: 39 }, (_, b) => (b < scaled ? bits.read((b < border ? LOW_WIDTHS : HIGH_WIDTHS)[side.compress]) : 0));

  const values = new Float64Array(576);
  const sign = (value: number): number => (value !== 0 && bits.read(1) === 1 ? -value : value);
  const long = longBands.slice(rate * 23, rate * 23 + 23);
  const [end0, end1] = side.block === 0 ? [long[Math.min(22, side.regions[0] + 1)], long[Math.min(22, side.regions[0] + side.regions[1] + 2)]] : [36, 576];
  let at = 0;
  for (; at < side.pairs * 2; at += 2) {
    const table = side.tables[at < end0 ? 0 : at < end1 ? 1 : 2];
    if (table === 0) continue;
    const place = placeOf(table);
    if (place < 0) throw new Error(`There is no table ${table}.`);
    const pair = bits.code(books[place]);
    const more = (value: number): number => sign(value === 15 && linbits[table] > 0 ? 15 + bits.read(linbits[table]) : value);
    values[at] = more(Math.floor(pair / huffmanSizes[place]));
    values[at + 1] = more(pair % huffmanSizes[place]);
  }
  while (bits.at < start + side.length) {
    if (at + 4 > 576) throw new Error('More lines than there are.');
    const quad = bits.code(quadBooks[side.quadTable]);
    for (let i = 0; i < 4; i++) values[at + i] = sign((quad >> (3 - i)) & 1);
    at += 4;
  }
  if (bits.at !== start + side.length) throw new Error(`The granule has ${bits.at - start} bits and says ${side.length}.`);

  const lines = new Float64Array(576);
  const unit = side.isCoarse ? 1 : 0.5;
  const real = (value: number, power: number): number => Math.sign(value) * Math.abs(value) ** (4 / 3) * 2 ** power;
  if (!isShort) {
    for (let b = 0; b < 22; b++) {
      const power = (side.gain - 210) / 4 - unit * (factors[b] + (side.isRaised ? PRETAB[b] : 0));
      for (let i = long[b]; i < long[b + 1]; i++) lines[i] = real(values[i], power);
    }
    return lines;
  }
  let from = 0;
  for (let b = 0; b < 13; b++) {
    for (let w = 0; w < 3; w++) {
      const power = (side.gain - 210) / 4 - 2 * side.windowGains[w] - unit * factors[b * 3 + w];
      for (let i = shortBands[rate * 14 + b]; i < shortBands[rate * 14 + b + 1]; i++) lines[w * 192 + i] = real(values[from++], power);
    }
  }
  return lines;
}

const shapes = [0, 1, 2, 3].map((block) =>
  Array.from({ length: block === SHORT ? 12 : 36 }, (_, i) => {
    const short = (at: number): number => Math.sin((Math.PI / 12) * (at + 0.5));
    if (block === SHORT) return short(i);
    if (block === 1 && i >= 18) return i < 24 ? 1 : i < 30 ? short(i - 18) : 0;
    if (block === 3 && i < 18) return i < 6 ? 0 : i < 12 ? short(i - 6) : 1;
    return Math.sin((Math.PI / 36) * (i + 0.5));
  }),
);

function inverse(lines: Float64Array, from: number, size: number, shape: readonly number[], out: Float64Array, at: number): void {
  for (let i = 0; i < 2 * size; i++) {
    let sum = 0;
    for (let k = 0; k < size; k++) sum += lines[from + k] * Math.cos((Math.PI / (4 * size)) * (2 * i + 1 + size) * (2 * k + 1));
    out[at + i] += sum * shape[i];
  }
}

/** What a channel keeps from one granule to the next. */
class Channel {
  private overlap = new Float64Array(576);
  private readonly v = new Float64Array(1024);

  play(lines: Float64Array, block: number, out: number[]): void {
    if (block !== SHORT) {
      for (let band = 1; band < 32; band++) {
        for (let i = 0; i < 8; i++) {
          const [cs, ca] = [1 / Math.hypot(1, LEAKS[i]), LEAKS[i] / Math.hypot(1, LEAKS[i])];
          const [low, high] = [lines[band * 18 - 1 - i], lines[band * 18 + i]];
          lines[band * 18 - 1 - i] = low * cs - high * ca;
          lines[band * 18 + i] = high * cs + low * ca;
        }
      }
    }
    const slots = new Float64Array(576);
    const next = new Float64Array(576);
    for (let band = 0; band < 32; band++) {
      const time = new Float64Array(36);
      if (block === SHORT) for (let w = 0; w < 3; w++) inverse(lines, w * 192 + band * 6, 6, shapes[SHORT], time, 6 + 6 * w);
      else inverse(lines, band * 18, 18, shapes[block], time, 0);
      for (let i = 0; i < 18; i++) {
        slots[band * 18 + i] = (time[i] + this.overlap[band * 18 + i]) * (band & i & 1 ? -1 : 1);
        next[band * 18 + i] = time[18 + i];
      }
    }
    this.overlap = next;
    for (let slot = 0; slot < 18; slot++) {
      this.v.copyWithin(64, 0, 960);
      for (let i = 0; i < 64; i++) {
        let sum = 0;
        for (let k = 0; k < 32; k++) sum += Math.cos(((16 + i) * (2 * k + 1) * Math.PI) / 64) * slots[k * 18 + slot];
        this.v[i] = sum;
      }
      for (let j = 0; j < 32; j++) {
        let sum = 0;
        for (let i = 0; i < 8; i++) {
          // The window of a decoder is that of the encoder times 32.
          sum += (this.v[i * 128 + j] * analysisWindow[i * 64 + j] + this.v[i * 128 + 96 + j] * analysisWindow[i * 64 + 32 + j]) / 65536;
        }
        out.push(sum);
      }
    }
  }
}

/** The sound of a file; `at` is where its first frame is, behind a tag. The first frame has to be the one that says how long the file is. */
export function decodeMp3(file: Uint8Array, at = 0): Decoded {
  const channels = [new Channel(), new Channel()];
  const out: number[][] = [[], []];
  const frames: DecodedFrame[] = [];
  let main: number[] = [];
  let sampleRate = 0;
  for (let index = 0; at < file.length; index++) {
    const bits = new Bits(file, at * 8);
    if (bits.read(16) !== 0xfffb) throw new Error(`No frame at ${at}.`);
    const bitRate = BIT_RATES[bits.read(4)];
    const rate = bits.read(2);
    sampleRate = RATES[rate];
    const length = Math.floor((144_000 * bitRate) / sampleRate) + bits.read(1);
    bits.read(1);
    if (bits.read(2) !== 1) throw new Error('Not joint stereo.');
    const isMiddle = bits.read(2) === 2;
    bits.read(4);
    const end = at + length;
    if (end > file.length) throw new Error('The last frame is cut off.');
    const back = bits.read(9);
    bits.read(11);
    if (index === 0) {
      at = end;
      continue;
    }
    const sides = Array.from({ length: 4 }, () => readSide(bits));
    if (back > main.length) throw new Error('It points to data from before the file.');
    main = [...main.slice(main.length - back), ...file.subarray(at + 36, end)];
    const data = new Bits(Uint8Array.from(main));
    for (let granule = 0; granule < 2; granule++) {
      const pair = [0, 1].map((c) => readLines(data, sides[granule * 2 + c], rate));
      if (isMiddle) {
        for (let i = 0; i < 576; i++) {
          const [m, s] = [pair[0][i], pair[1][i]];
          pair[0][i] = (m + s) / Math.SQRT2;
          pair[1][i] = (m - s) / Math.SQRT2;
        }
      }
      for (const c of [0, 1]) channels[c].play(pair[c], sides[granule * 2 + c].block, out[c]);
    }
    main = main.slice(Math.ceil(data.at / 8));
    frames.push({ isMiddle, blocks: [sides[0].block, sides[2].block], mainBits: data.at });
    at = end;
  }
  return { sampleRate, channels: out.map((c) => Float64Array.from(c)), frames };
}
