import { amount } from './amounts';
import type { Measure } from './simulation.protocol';

// What a run's numbers are in words (docs/mercator_simulation_PRD.md D4, D11, D33).

/** What a click on the sheet measured: the value, and of something that swings its RMS and frequency. */
export function markText(measured: Measure, unit: string, language: string): string {
  if (measured.hertz <= 0) return amount(measured.now, unit, 4, language);
  return `${amount(measured.rms, unit, 4, language)} RMS, ${amount(measured.hertz, 'Hz', 4, language)}`;
}

/** What a multimeter reads by its function: DC is the mean, AC the RMS of what is left without it (D4). */
export function meterText(measured: Measure, meter: string, language: string): string {
  const unit = meter.startsWith('ampere') ? 'A' : 'V';
  return amount(meter.endsWith('Ac') ? measured.ripple : measured.mean, unit, 4, language);
}

/** A text with its {0}, {1} filled in; an argument that is a key itself is looked up first. */
export function filled(text: (key: string) => string, key: string, args: readonly (string | number)[]): string {
  return args.reduce<string>((line, arg, i) => line.replaceAll(`{${i}}`, () => (typeof arg === 'string' && arg.startsWith('app.') ? text(arg) : String(arg))), text(key));
}
