/** The tones of the filters: three for each key, and more above them. */
export const TONES = 309;
export const KERNEL = 256;
export const PER_OCTAVE = 36;
export const RATE = 22_050;
/** The lowest tone of the highest octave, in Hz: the filters are made for that octave. */
const FILTERS_FROM = 27.5 * 2 ** ((TONES - PER_OCTAVE) / PER_OCTAVE);

/**
 * The tone filters of Basic Pitch (`assets/filters.bin`) for a recording that is `cents` away from concert pitch: each filter is moved along, so that
 * the keys are where the recording has them. The other numbers stay as they are.
 */
export function tuned(filters: Float32Array, cents: number): Float32Array {
  const out = filters.slice();
  if (cents === 0) return out;
  const imaginary = KERNEL * PER_OCTAVE;
  for (let c = 0; c < PER_OCTAVE; c++) {
    const hz = FILTERS_FROM * 2 ** (c / PER_OCTAVE);
    const turn = (2 * Math.PI * hz * (2 ** (cents / 1200) - 1)) / RATE;
    // The imaginary part of these filters turns one way or the other; it has to turn further the same way.
    let way = 0;
    for (let i = c; i + PER_OCTAVE < imaginary; i += PER_OCTAVE) way += filters[i] * filters[imaginary + i + PER_OCTAVE] - filters[i + PER_OCTAVE] * filters[imaginary + i];
    for (let i = 0; i < KERNEL; i++) {
      const angle = Math.sign(way) * turn * (i - KERNEL / 2);
      const at = i * PER_OCTAVE + c;
      const [a, b] = [filters[at], filters[imaginary + at]];
      out[at] = a * Math.cos(angle) - b * Math.sin(angle);
      out[imaginary + at] = a * Math.sin(angle) + b * Math.cos(angle);
    }
  }
  return out;
}
