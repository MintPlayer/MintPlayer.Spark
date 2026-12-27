// The curves that the models read, made as `plaits/resources/lookup_tables.py` makes them (Emilie Gillet, MIT).

const range = (count: number, make: (i: number) => number): Float64Array => Float64Array.from({ length: count }, (_, i) => make(i));

/** Semitones between the two waves of FM: a slider passes slowly where they are in tune. 0 to 128. */
export const FM_INTERVALS = ((): Float64Array => {
  const { sqrt, PI } = Math;
  const slightly = 2 ** (16 / 1200);
  const ratios = [
    0.5, 0.5 * slightly, sqrt(2) / 2, PI / 4, 1, slightly, sqrt(2), PI / 2, 7 / 4, 2, 2 * slightly, 9 / 4, 11 / 4, 2 * sqrt(2), 3, PI, sqrt(3) * 2, 4, sqrt(2) * 3, (PI * 3) / 2, 5,
    sqrt(2) * 4, 8,
  ];
  const scale = ratios.flatMap((r) => Array<number>(3).fill(12 * Math.log2(r)));
  while (scale.length < 128) {
    let widest = 0;
    for (let i = 1; i < scale.length - 1; i++) if (scale[i + 1] - scale[i] > scale[widest + 1] - scale[widest] + 1e-9) widest = i;
    scale.splice(widest + 1, 0, (scale[widest] + scale[widest + 1]) / 2);
  }
  return Float64Array.from([...scale, scale[127]]);
})();

/** Five shapes that bend a slope into another wave, from -1 (0) over the middle (128) to 1 (256). */
export const BENDS: readonly Float64Array[] = ((): Float64Array[] => {
  const { acos, atan, cos, sin, tan, PI } = Math;
  const steepest = atan(8);
  const halves: ((x: number) => number)[] = [
    (x) => acos(Math.max(-1, Math.min(1, tan(steepest * (1 - 2 * x)) / 8))) / PI,
    (x) => acos(1 - 2 * x) / PI,
    (x) => x,
    (x) => ((1 - cos(PI * x * 1.5)) * (1 - cos(PI * Math.min(1, 4 - 4 * x)))) / 4.5,
    (x) => sin(PI * x * 1.5),
  ];
  return halves.map((half) => range(257, (i) => (i < 128 ? -half((128 - i) / 128) : half((i - 128) / 128))));
})();

/** A wave that folds back when it is pushed over its edges. 0 to 514. */
export const FOLD = ((): Float64Array => {
  const table = range(516, (i) => {
    const x = Math.min(i, 514) / 256 - 1;
    const window = Math.exp(-x * x * 4) ** 2;
    return Math.sin(8 * Math.PI * x) * window + Math.atan(3 * x) * (1 - window);
  });
  const highest = table.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  return table.map((v) => v / highest);
})();

/** How much the partials of a string, a bar or a bell are out of tune. 0 to 64. */
export const STIFFNESS = range(65, (i) => {
  const g = i / 64;
  if (i >= 63) return 2;
  if (g < 0.25) return (g - 0.25) * 0.25;
  if (g < 0.3) return 0;
  if (g < 0.9) return 0.01 * 10 ** (((g - 0.3) / 0.6) * 2.005) - 0.01;
  return 1.5 - Math.cos((((g - 0.9) / 0.1) ** 2) * Math.PI) / 2;
});
