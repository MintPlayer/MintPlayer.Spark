// The range coder of LAZ, with models that learn as they go. Ported to TypeScript from laz-perf (https://github.com/hobuinc/laz-perf), which is
// under the Apache License 2.0 (licenses/laz-perf.txt), after LASzip by Martin Isenburg. Changed: only decoding is here, a model is made when it
// is first used, and numbers are kept as JavaScript has them.

/** How often each of a number of symbols comes, and from that where each begins in a range of 15 bits. */
export class Symbols {
  readonly counts: Uint32Array;
  readonly starts: Uint32Array;
  /** Where to begin looking for a symbol, for models with many. */
  readonly hints: Uint16Array | null;
  readonly shift: number;
  /** After so many symbols it learns again. */
  left: number;
  private total = 0;
  private cycle: number;

  constructor(readonly count: number) {
    this.counts = new Uint32Array(count).fill(1);
    this.starts = new Uint32Array(count);
    let bits = 3;
    while (count > 1 << (bits + 2)) bits++;
    this.hints = count > 16 ? new Uint16Array((1 << bits) + 2) : null;
    this.shift = 15 - bits;
    this.cycle = count;
    this.left = 0;
    this.learn();
    this.left = this.cycle = (count + 6) >> 1;
  }

  learn(): void {
    const { count, counts, starts, hints, shift } = this;
    let total = this.total + this.cycle;
    if (total > 0x8000) {
      total = 0;
      for (let i = 0; i < count; i++) total += counts[i] = (counts[i] + 1) >> 1;
    }
    this.total = total;
    const scale = Math.floor(0x80000000 / total);
    let sum = 0;
    let hint = 0;
    for (let i = 0; i < count; i++) {
      starts[i] = (scale * sum) >>> 16;
      sum += counts[i];
      if (hints !== null) for (const at = starts[i] >>> shift; hint < at; ) hints[++hint] = i - 1;
    }
    if (hints !== null) {
      hints[0] = 0;
      while (hint < hints.length - 1) hints[++hint] = count - 1;
    }
    this.left = this.cycle = Math.min((5 * this.cycle) >> 2, (count + 6) << 3);
  }
}

class Bit {
  zeros = 1;
  chance = 0x1000;
  left = 4;
  private all = 2;
  private cycle = 4;

  learn(): void {
    this.all += this.cycle;
    if (this.all > 0x2000) {
      this.all = (this.all + 1) >> 1;
      this.zeros = (this.zeros + 1) >> 1;
      if (this.zeros === this.all) this.all++;
    }
    this.chance = (this.zeros * Math.floor(0x80000000 / this.all)) >>> 18;
    this.left = this.cycle = Math.min((5 * this.cycle) >> 2, 64);
  }
}

const FEW = 0x1000000;

export class RangeDecoder {
  private value: number;
  private length = 0xffffffff;
  private at: number;

  constructor(
    private readonly bytes: Uint8Array,
    at: number,
  ) {
    this.value = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
    this.at = at + 4;
  }

  /** Has it read past its bytes? Then they were damaged, and so is what came out. */
  get ranOut(): boolean {
    // The coder may ask for a few bytes that the writer left out, because they were 0.
    return this.at > this.bytes.length + 4;
  }

  symbol(model: Symbols): number {
    const { starts, hints } = model;
    const value = this.value;
    let end = this.length;
    const unit = end >>> 15;
    const at = Math.floor(value / unit);
    let low = 0;
    let high = model.count;
    if (hints !== null) {
      const hint = at >>> model.shift;
      low = hints[hint];
      high = hints[hint + 1] + 1;
    }
    while (high > low + 1) {
      const middle = (low + high) >> 1;
      if (starts[middle] > at) high = middle;
      else low = middle;
    }
    const start = starts[low] * unit;
    if (low !== model.count - 1) end = starts[low + 1] * unit;
    this.keep(value - start, end - start);
    model.counts[low]++;
    if (--model.left === 0) model.learn();
    return low;
  }

  bit(model: Bit): number {
    const zero = model.chance * (this.length >>> 13);
    const bit = this.value >= zero ? 1 : 0;
    if (bit === 1) this.keep(this.value - zero, this.length - zero);
    else {
      this.keep(this.value, zero);
      model.zeros++;
    }
    if (--model.left === 0) model.learn();
    return bit;
  }

  /** A number of so many bits, as it was written: 32 at most. */
  bits(count: number): number {
    if (count > 19) {
      const low = this.bits(16);
      return this.bits(count - 16) * 0x10000 + low;
    }
    const unit = this.length >>> count;
    const read = Math.floor(this.value / unit);
    this.keep(this.value - unit * read, unit);
    return read;
  }

  private keep(value: number, length: number): void {
    while (length < FEW) {
      value = value * 256 + (this.bytes[this.at++] ?? 0);
      length *= 256;
    }
    this.value = value;
    this.length = length;
  }
}

/** Whole numbers, each as its difference from what was expected: first how many bits that has, then the bits. */
export class Numbers {
  /** Of the last one: how many bits its difference had. */
  size = 0;
  private readonly sizes: (Symbols | undefined)[] = [];
  private readonly high: (Symbols | undefined)[] = [];
  private readonly one = new Bit();

  constructor(private readonly bitCount: 16 | 32) {}

  read(from: RangeDecoder, expected: number, context: number): number {
    const size = (this.size = from.symbol((this.sizes[context] ??= new Symbols(this.bitCount + 1))));
    let difference: number;
    if (size === 0) difference = from.bit(this.one);
    else if (size === 32) difference = -0x80000000;
    else {
      const model = (this.high[size] ??= new Symbols(1 << Math.min(size, 8)));
      let bits = from.symbol(model);
      if (size > 8) bits = bits * 2 ** (size - 8) + from.bits(size - 8);
      difference = bits >= 2 ** (size - 1) ? bits + 1 : bits - (2 ** size - 1);
    }
    return this.bitCount === 32 ? (expected + difference) | 0 : (expected + difference) & 0xffff;
  }
}

/** For each of a number of contexts, the middle one of the last five differences, as LASzip keeps it. */
export class Medians {
  private readonly values: Int32Array;
  private readonly high: Uint8Array;

  constructor(contexts: number) {
    this.values = new Int32Array(5 * contexts);
    this.high = new Uint8Array(contexts).fill(1);
  }

  get(context: number): number {
    return this.values[5 * context + 2];
  }

  add(context: number, value: number): void {
    const { values: v, high } = this;
    const a = 5 * context;
    if (high[context] === 1) {
      if (value < v[a + 2]) {
        v[a + 4] = v[a + 3];
        v[a + 3] = v[a + 2];
        if (value < v[a]) {
          v[a + 2] = v[a + 1];
          v[a + 1] = v[a];
          v[a] = value;
        } else if (value < v[a + 1]) {
          v[a + 2] = v[a + 1];
          v[a + 1] = value;
        } else v[a + 2] = value;
      } else {
        if (value < v[a + 3]) {
          v[a + 4] = v[a + 3];
          v[a + 3] = value;
        } else v[a + 4] = value;
        high[context] = 0;
      }
    } else if (v[a + 2] < value) {
      v[a] = v[a + 1];
      v[a + 1] = v[a + 2];
      if (v[a + 4] < value) {
        v[a + 2] = v[a + 3];
        v[a + 3] = v[a + 4];
        v[a + 4] = value;
      } else if (v[a + 3] < value) {
        v[a + 2] = v[a + 3];
        v[a + 3] = value;
      } else v[a + 2] = value;
    } else {
      if (v[a + 1] < value) {
        v[a] = v[a + 1];
        v[a + 1] = value;
      } else v[a] = value;
      high[context] = 1;
    }
  }
}

const clamped = (value: number): number => (value < 0 ? 0 : value > 255 ? 255 : value);

/** Colours of 3 × 16 bits, each from the one before. */
export class Colors {
  private readonly used = new Symbols(128);
  private readonly bytes = Array.from({ length: 6 }, () => new Symbols(256));

  /** Changes `last` (red, green, blue) into the next one. */
  read(from: RangeDecoder, last: Uint16Array): void {
    const [r0, g0, b0] = last;
    const used = from.symbol(this.used);
    const part = (which: number, expected: number): number => (from.symbol(this.bytes[which]) + expected) & 255;
    let r = (used & 1) !== 0 ? part(0, r0 & 255) : r0 & 255;
    r |= (used & 2) !== 0 ? part(1, r0 >> 8) << 8 : r0 & 0xff00;
    let [g, b] = [r, r];
    if ((used & 64) !== 0) {
      let change = (r & 255) - (r0 & 255);
      g = (used & 4) !== 0 ? part(2, clamped(change + (g0 & 255))) : g0 & 255;
      b = b0 & 255;
      if ((used & 16) !== 0) {
        change = Math.trunc((change + g - (g0 & 255)) / 2);
        b = part(4, clamped(change + (b0 & 255)));
      }
      change = (r >> 8) - (r0 >> 8);
      g |= (used & 8) !== 0 ? part(3, clamped(change + (g0 >> 8))) << 8 : g0 & 0xff00;
      if ((used & 32) !== 0) {
        change = Math.trunc((change + (g >> 8) - (g0 >> 8)) / 2);
        b |= part(5, clamped(change + (b0 >> 8))) << 8;
      } else b |= b0 & 0xff00;
    }
    last[0] = r;
    last[1] = g;
    last[2] = b;
  }
}
