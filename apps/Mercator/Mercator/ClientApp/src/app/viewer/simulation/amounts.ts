// Amounts as a meter shows them (docs/mercator_simulation_PRD.md D21): four digits and a prefix that keeps the number between 1 and 1000.

const PREFIXES: readonly (readonly [factor: number, prefix: string])[] = [
  [1e9, 'G'],
  [1e6, 'M'],
  [1e3, 'k'],
  [1, ''],
  [1e-3, 'm'],
  [1e-6, 'µ'],
  [1e-9, 'n'],
  [1e-12, 'p'],
];
/** Less than this is the engine's own rounding, and shows as nothing. */
const LEAST = 1e-12;

/** `digits` counts all digits of the number, those before the point too. */
export function amount(value: number, unit: string, digits = 4, language = 'en'): string {
  if (!Number.isFinite(value)) return `— ${unit}`;
  const size = Math.abs(value);
  if (size < LEAST) return `${(0).toLocaleString(language, { minimumFractionDigits: digits - 1, maximumFractionDigits: digits - 1 })} ${unit}`;
  // Rounded first, so 999.96 m becomes 1.000 and not 1000 m.
  const rounded = Number(size.toPrecision(digits));
  const [factor, prefix] = PREFIXES.find(([at]) => rounded >= at) ?? PREFIXES[PREFIXES.length - 1];
  const scaled = rounded / factor;
  const whole = scaled >= 100 ? 3 : scaled >= 10 ? 2 : 1;
  const fraction = Math.max(0, digits - whole);
  const text = scaled.toLocaleString(language, { minimumFractionDigits: fraction, maximumFractionDigits: fraction, useGrouping: false });
  return `${value < 0 ? '−' : ''}${text} ${prefix}${unit}`;
}

/** The steps a scope's knob has: 1, 2, 5 and so on. As a setting is written: "200us", "5mV". */
export function knobSteps(from: number, to: number, unit: string): string[] {
  const steps: string[] = [];
  for (let decade = Math.floor(Math.log10(from) + 1e-9); decade <= Math.log10(to) + 1e-9; decade++) {
    for (const digit of [1, 2, 5]) {
      const value = digit * 10 ** decade;
      if (value < from * 0.999 || value > to * 1.001) continue;
      const group = Math.floor(decade / 3);
      const prefix = { [-4]: 'p', [-3]: 'n', [-2]: 'u', [-1]: 'm', 0: '', 1: 'k', 2: 'M' }[group] ?? '';
      steps.push(`${digit * 10 ** (decade - group * 3)}${prefix}${unit}`);
    }
  }
  return steps;
}
