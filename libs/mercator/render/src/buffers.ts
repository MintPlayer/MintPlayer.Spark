/** A Float32Array that grows by doubling, for building vertex data without number[] garbage. */
export class FloatBuilder {
  private data: Float32Array;
  length = 0;

  constructor(capacity = 256) {
    this.data = new Float32Array(capacity);
  }

  push(...values: number[]): void {
    this.reserve(values.length);
    for (const v of values) this.data[this.length++] = v;
  }

  reserve(n: number): void {
    if (this.length + n <= this.data.length) return;
    let capacity = this.data.length * 2;
    while (capacity < this.length + n) capacity *= 2;
    const next = new Float32Array(capacity);
    next.set(this.data.subarray(0, this.length));
    this.data = next;
  }

  finish(): Float32Array {
    return this.data.slice(0, this.length);
  }
}

/** The same for bytes (colours, flags). */
export class ByteBuilder {
  private data: Uint8Array;
  length = 0;

  constructor(capacity = 256) {
    this.data = new Uint8Array(capacity);
  }

  push4(a: number, b: number, c: number, d: number): void {
    if (this.length + 4 > this.data.length) {
      const next = new Uint8Array(Math.max(this.data.length * 2, this.length + 4));
      next.set(this.data.subarray(0, this.length));
      this.data = next;
    }
    this.data[this.length++] = a;
    this.data[this.length++] = b;
    this.data[this.length++] = c;
    this.data[this.length++] = d;
  }

  finish(): Uint8Array {
    return this.data.slice(0, this.length);
  }
}

/** The same for 32-bit indices. */
export class IndexBuilder {
  private data: Uint32Array;
  length = 0;

  constructor(capacity = 256) {
    this.data = new Uint32Array(capacity);
  }

  push(value: number): void {
    if (this.length === this.data.length) {
      const next = new Uint32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = value;
  }

  finish(): Uint32Array {
    return this.data.slice(0, this.length);
  }
}
