/** The Fourier transform in place, of as many numbers as a power of two. */
export function transform(real: Float64Array, imaginary: Float64Array): void {
  const count = real.length;
  for (let i = 1, j = 0; i < count; i++) {
    let bit = count >> 1;
    for (; (j & bit) !== 0; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imaginary[i], imaginary[j]] = [imaginary[j], imaginary[i]];
    }
  }
  for (let size = 2; size <= count; size *= 2) {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const angle = (-2 * Math.PI * k) / size;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      for (let a = k; a < count; a += size) {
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

/**
 * The power at each frequency, from 0 to half the sample rate, in pieces of `size` samples (a power of two) under a Hann window. At most `most` pieces,
 * spread over the whole sound, each a whole number of `step` samples from the start.
 */
export function spectra(sound: Float32Array, size: number, step: number, most: number): Float64Array[] {
  const count = Math.max(1, Math.ceil((sound.length - size) / step) + 1);
  const every = Math.max(1, count / most);
  const hann = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const pieces: Float64Array[] = [];
  for (let p = 0; p < count; p += every) {
    const from = Math.floor(p) * step;
    const real = new Float64Array(size);
    for (let i = 0; i < size && from + i < sound.length; i++) real[i] = sound[from + i] * hann[i];
    const imaginary = new Float64Array(size);
    transform(real, imaginary);
    pieces.push(Float64Array.from({ length: size / 2 + 1 }, (_, i) => real[i] ** 2 + imaginary[i] ** 2));
  }
  return pieces;
}
