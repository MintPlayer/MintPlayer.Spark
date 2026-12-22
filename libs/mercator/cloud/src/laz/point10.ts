import { viewOf, type PointColumns } from '../file';
import { Colors, Medians, Numbers, RangeDecoder, Symbols } from './range';

// A chunk of LAZ in the point formats 0 to 3: the values of a point stand one after the other, so all of them are read, also those we don't
// keep. Ported to TypeScript from laz-perf (Apache License 2.0, licenses/laz-perf.txt). Changed: what comes out are lists of values.

/** By the number of returns and which one it is, both 0 to 7: the context for the differences in x and y. */
// prettier-ignore
const CONTEXTS = Uint8Array.of(
  15, 14, 13, 12, 11, 10,  9,  8,
  14,  0,  1,  3,  6, 10, 10,  9,
  13,  1,  2,  4,  7, 11, 11, 10,
  12,  3,  4,  5,  8, 12, 12, 11,
  11,  6,  7,  8,  9, 13, 13, 12,
  10, 10, 11, 12, 13, 14, 14, 13,
   9, 10, 11, 12, 13, 14, 15, 14,
   8,  9, 10, 11, 12, 13, 14, 15,
);

export interface Layout10 {
  readonly time: boolean;
  readonly colors: boolean;
  /** Bytes that a program added to each point. */
  readonly extra: number;
}

/** Writes the points of a chunk into the lists; the colours as the file has them, in 16 bits. */
export function readChunk10(bytes: Uint8Array, count: number, layout: Layout10, out: PointColumns, colors: Uint16Array | null): boolean {
  const view = viewOf(bytes);
  const colorsAt = 20 + (layout.time ? 8 : 0);
  const extraAt = colorsAt + (layout.colors ? 6 : 0);
  const from = new RangeDecoder(bytes, extraAt + layout.extra);

  let x = view.getInt32(0, true);
  let y = view.getInt32(4, true);
  let z = view.getInt32(8, true);
  let brightness = view.getUint16(12, true);
  let flags = bytes[14];
  let kind = bytes[15];
  let user = bytes[17];
  let source = view.getUint16(18, true);
  const color = layout.colors ? Uint16Array.of(view.getUint16(colorsAt, true), view.getUint16(colorsAt + 2, true), view.getUint16(colorsAt + 4, true)) : null;

  const changedModel = new Symbols(64);
  const flagModels: (Symbols | undefined)[] = [];
  const kindModels: (Symbols | undefined)[] = [];
  const angleModels: (Symbols | undefined)[] = [];
  const userModels: (Symbols | undefined)[] = [];
  const [brightnessNumbers, sourceNumbers, xNumbers, yNumbers, zNumbers] = [new Numbers(16), new Numbers(16), new Numbers(32), new Numbers(32), new Numbers(32)];
  const [xMedians, yMedians] = [new Medians(16), new Medians(16)];
  const lastBrightness = new Uint16Array(16);
  const lastHeight = new Int32Array(8);
  const time = layout.time ? new Times(view.getUint32(20, true), view.getInt32(24, true)) : null;
  const colorCoder = color === null ? null : new Colors();
  const extraModels = Array.from({ length: layout.extra }, () => new Symbols(256));

  const keep = (i: number): void => {
    out.x[i] = x;
    out.y[i] = y;
    out.z[i] = z;
    if (out.brightness !== null) out.brightness[i] = brightness;
    if (out.kind !== null) out.kind[i] = kind & 31;
    if (color !== null) colors?.set(color, 3 * i);
  };
  if (count > 0) keep(0);
  brightness = 0;
  for (let i = 1; i < count; i++) {
    const changed = from.symbol(changedModel);
    if ((changed & 32) !== 0) flags = from.symbol((flagModels[flags] ??= new Symbols(256)));
    const returns = (flags >> 3) & 7;
    const which = flags & 7;
    const context = CONTEXTS[8 * returns + which];
    if (changed !== 0) {
      if ((changed & 16) !== 0) lastBrightness[context] = brightnessNumbers.read(from, lastBrightness[context], Math.min(context, 3));
      brightness = lastBrightness[context];
      if ((changed & 8) !== 0) kind = from.symbol((kindModels[kind] ??= new Symbols(256)));
      if ((changed & 4) !== 0) from.symbol((angleModels[(flags >> 6) & 1] ??= new Symbols(256)));
      if ((changed & 2) !== 0) user = from.symbol((userModels[user] ??= new Symbols(256)));
      if ((changed & 1) !== 0) source = sourceNumbers.read(from, source, 0);
    }
    const only = returns === 1 ? 1 : 0;
    const dx = xNumbers.read(from, xMedians.get(context), only);
    x = (x + dx) | 0;
    xMedians.add(context, dx);
    const dy = yNumbers.read(from, yMedians.get(context), only + (Math.min(xNumbers.size, 20) & ~1));
    y = (y + dy) | 0;
    yMedians.add(context, dy);
    const level = Math.abs(returns - which);
    z = zNumbers.read(from, lastHeight[level], only + (Math.min((xNumbers.size + yNumbers.size) >> 1, 18) & ~1));
    lastHeight[level] = z;
    time?.skip(from);
    if (color !== null) colorCoder!.read(from, color);
    for (const model of extraModels) from.symbol(model);
    keep(i);
  }
  return !from.ranOut;
}

const MOST = 500;
const LEAST = -10;
const SAME = MOST - LEAST + 1;
const NEW = SAME + 1;

/** The times of the points. Nobody asks for them, but they stand between the values that we keep, and how they are read depends on them. */
class Times {
  private readonly low = new Uint32Array(4);
  private readonly high = new Int32Array(4);
  private readonly steps = new Int32Array(4);
  private readonly extremes = new Uint8Array(4);
  private readonly afterNone = new Symbols(6);
  private readonly afterStep = new Symbols(NEW + 4);
  private readonly numbers = new Numbers(32);
  private last = 0;
  private newest = 0;

  constructor(low: number, high: number) {
    this.low[0] = low;
    this.high[0] = high;
  }

  skip(from: RangeDecoder): void {
    // It changes at most a few times to another of the four series before there is a time.
    for (;;) {
      const { last, steps } = this;
      if (steps[last] === 0) {
        const how = from.symbol(this.afterNone);
        if (how > 2) {
          this.last = (last + how - 2) & 3;
          continue;
        }
        if (how === 2) this.start(from);
        else if (how === 1) {
          steps[last] = this.numbers.read(from, 0, 0);
          this.move(steps[last]);
          this.extremes[last] = 0;
        }
        return;
      }
      const how = from.symbol(this.afterStep);
      if (how > NEW) {
        this.last = (last + how - NEW) & 3;
        continue;
      }
      if (how === NEW) this.start(from);
      else if (how === 1) {
        this.move(this.numbers.read(from, steps[last], 1));
        this.extremes[last] = 0;
      } else if (how < SAME) this.multiple(from, how);
      return;
    }
  }

  private multiple(from: RangeDecoder, how: number): void {
    const { last, steps } = this;
    const expected = (times: number): number => Math.imul(times, steps[last]);
    let step: number;
    if (how === 0) step = this.numbers.read(from, 0, 7);
    else if (how < MOST) step = this.numbers.read(from, expected(how), how < 10 ? 2 : 3);
    else if (how === MOST) step = this.numbers.read(from, expected(MOST), 4);
    else if (MOST - how > LEAST) step = this.numbers.read(from, expected(MOST - how), 5);
    else step = this.numbers.read(from, expected(LEAST), 6);
    // The fourth time that the step was far off, it is the new one.
    if ((how === 0 || how === MOST || MOST - how <= LEAST) && ++this.extremes[last] > 3) {
      steps[last] = step;
      this.extremes[last] = 0;
    }
    this.move(step);
  }

  private move(by: number): void {
    const { last, low, high } = this;
    const sum = low[last] + by;
    if (sum < 0) high[last]--;
    else if (sum > 0xffffffff) high[last]++;
    low[last] = sum;
  }

  private start(from: RangeDecoder): void {
    this.newest = (this.newest + 1) & 3;
    this.high[this.newest] = this.numbers.read(from, this.high[this.last], 8);
    this.low[this.newest] = from.bits(32);
    this.last = this.newest;
    this.steps[this.last] = 0;
    this.extremes[this.last] = 0;
  }
}
