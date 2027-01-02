// From sound to spectrum and back, as `torch.stft` and `torch.istft` do it with `center=True`: the first frame is in the middle of the first sample,
// and before the beginning and after the end the sound is mirrored.

/** The spectrum of one moment, for the left and the right sound: real and imaginary numbers of each tone. */
export interface Frame {
  readonly leftReal: Float64Array;
  readonly leftImaginary: Float64Array;
  readonly rightReal: Float64Array;
  readonly rightImaginary: Float64Array;
}

export class Pictures {
  /** Tones in a frame, from 0 to half the sample rate. */
  readonly tones: number;
  private readonly fade: Float64Array;
  private readonly cosines: Float64Array;
  private readonly sines: Float64Array;
  private readonly order: Uint32Array;
  private readonly real: Float64Array;
  private readonly imaginary: Float64Array;
  private readonly frame: Frame;

  /** `size` is a power of two. Without `fades` all samples of a frame count as much. `scale` is what the spectrum is multiplied with. */
  constructor(private readonly size: number, private readonly hop: number, fades: boolean, private readonly scale = 1) {
    this.tones = size / 2 + 1;
    this.fade = Float64Array.from({ length: size }, (_, i) => (fades ? 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size) : 1));
    this.cosines = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
    this.sines = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / size));
    this.order = new Uint32Array(size);
    for (let i = 1; i < size; i++) this.order[i] = (this.order[i >> 1] >> 1) | (i & 1 ? size >> 1 : 0);
    [this.real, this.imaginary] = [new Float64Array(size), new Float64Array(size)];
    const empty = (): Float64Array => new Float64Array(this.tones);
    this.frame = { leftReal: empty(), leftImaginary: empty(), rightReal: empty(), rightImaginary: empty() };
  }

  framesIn(samples: number): number {
    return Math.floor(samples / this.hop) + 1;
  }

  /** Gives each frame of a sound to `see`, which has to take what it needs: the next frame uses the same lists. */
  draw(left: Float32Array, right: Float32Array, see: (frame: Frame, index: number) => void): void {
    const { size, hop, tones, fade, order, real, imaginary, frame } = this;
    const last = left.length - 1;
    const scale = this.scale / 2;
    for (let f = 0, count = this.framesIn(left.length); f < count; f++) {
      const start = f * hop - size / 2;
      for (let i = 0; i < size; i++) {
        let from = Math.abs(start + i);
        if (from > last) from = 2 * last - from;
        // Two sounds at once: the left one as the real numbers, and the right one as the imaginary ones.
        real[order[i]] = left[from] * fade[i];
        imaginary[order[i]] = right[from] * fade[i];
      }
      this.transform(1);
      for (let k = 0; k < tones; k++) {
        const m = (size - k) % size;
        frame.leftReal[k] = (real[k] + real[m]) * scale;
        frame.leftImaginary[k] = (imaginary[k] - imaginary[m]) * scale;
        frame.rightReal[k] = (imaginary[k] + imaginary[m]) * scale;
        frame.rightImaginary[k] = (real[m] - real[k]) * scale;
      }
      see(frame, f);
    }
  }

  /** The sound of frames that `fill` writes, left and right, with `samples` samples each. */
  sound(samples: number, fill: (frame: Frame, index: number) => void): [Float32Array, Float32Array] {
    const { size, hop, tones, fade, order, real, imaginary, frame } = this;
    const [left, right, weight] = [new Float32Array(samples), new Float32Array(samples), new Float32Array(samples)];
    const scale = 1 / (size * this.scale);
    for (let f = 0, count = this.framesIn(samples); f < count; f++) {
      fill(frame, f);
      for (let k = 0; k < tones; k++) {
        // The lowest and the highest tone have only a real number.
        const isEnd = k === 0 || k === size / 2;
        const [li, ri] = isEnd ? [0, 0] : [frame.leftImaginary[k], frame.rightImaginary[k]];
        real[order[k]] = frame.leftReal[k] - ri;
        imaginary[order[k]] = li + frame.rightReal[k];
        if (!isEnd) {
          real[order[size - k]] = frame.leftReal[k] + ri;
          imaginary[order[size - k]] = frame.rightReal[k] - li;
        }
      }
      this.transform(-1);
      const start = f * hop - size / 2;
      for (let i = Math.max(0, -start), until = Math.min(size, samples - start); i < until; i++) {
        left[start + i] += real[i] * fade[i] * scale;
        right[start + i] += imaginary[i] * fade[i] * scale;
        weight[start + i] += fade[i] * fade[i];
      }
    }
    for (let i = 0; i < samples; i++) {
      if (weight[i] < 1e-8) continue;
      left[i] /= weight[i];
      right[i] /= weight[i];
    }
    return [left, right];
  }

  /** The Fourier transform of `real` and `imaginary`, which are in the turned order already. -1 goes back, without dividing. */
  private transform(direction: 1 | -1): void {
    const { size, real, imaginary, cosines, sines } = this;
    for (let half = 1; half < size; half *= 2) {
      const step = size / 2 / half;
      for (let k = 0; k < half; k++) {
        const c = cosines[k * step];
        const s = -sines[k * step] * direction;
        for (let a = k; a < size; a += 2 * half) {
          const b = a + half;
          const x = real[b] * c - imaginary[b] * s;
          const y = real[b] * s + imaginary[b] * c;
          real[b] = real[a] - x;
          imaginary[b] = imaginary[a] - y;
          real[a] += x;
          imaginary[a] += y;
        }
      }
    }
  }
}
