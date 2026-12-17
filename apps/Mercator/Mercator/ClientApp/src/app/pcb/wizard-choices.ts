import type { Params, UrlTree } from '@angular/router';
import { chipPreset, headerPreset, sodPreset, WizardFamily, wizardPreset, type WizardInput } from '@mintplayer/mercator-pcb';
import { sparkLanguageParams } from '@mintplayer/ng-spark/routes';

// What "New component" asks of the footprint wizard (docs/mercator_pcb_PRD.md §5.4 L7, D7): a family, and what that family needs to
// make its package (a chip's kind and size, a diode's case, a pin count, a pitch, rows). A pitch of 0 is the family's own.

/** A wizard family as the dialog lists it: its value, its text key (`app.pcbFamily<name>`) and what it asks. */
export interface FamilyChoice {
  readonly value: number;
  readonly name: string;
  /** The pin counts it offers, or null for any count from `minPins`; a single count is fixed. */
  readonly pins: readonly number[] | null;
  readonly minPins: number;
  readonly defaultPins: number;
  /** Whether a pitch other than the family's own can be given. */
  readonly pitch: boolean;
}

export const FAMILIES: readonly FamilyChoice[] = [
  { value: WizardFamily.Chip, name: 'Chip', pins: [2], minPins: 2, defaultPins: 2, pitch: false },
  { value: WizardFamily.Sod, name: 'Sod', pins: [2], minPins: 2, defaultPins: 2, pitch: false },
  { value: WizardFamily.Sot23, name: 'Sot23', pins: [3, 5, 6], minPins: 3, defaultPins: 3, pitch: false },
  { value: WizardFamily.Sot223, name: 'Sot223', pins: [4], minPins: 4, defaultPins: 4, pitch: false },
  { value: WizardFamily.Soic, name: 'Soic', pins: null, minPins: 4, defaultPins: 8, pitch: true },
  { value: WizardFamily.Ssop, name: 'Ssop', pins: null, minPins: 8, defaultPins: 20, pitch: true },
  { value: WizardFamily.Tssop, name: 'Tssop', pins: null, minPins: 8, defaultPins: 14, pitch: true },
  { value: WizardFamily.Qfp, name: 'Qfp', pins: null, minPins: 16, defaultPins: 32, pitch: true },
  { value: WizardFamily.Qfn, name: 'Qfn', pins: null, minPins: 8, defaultPins: 16, pitch: true },
  { value: WizardFamily.Dip, name: 'Dip', pins: null, minPins: 4, defaultPins: 8, pitch: false },
  { value: WizardFamily.Sip, name: 'Sip', pins: null, minPins: 2, defaultPins: 4, pitch: true },
  { value: WizardFamily.PinHeader, name: 'PinHeader', pins: null, minPins: 1, defaultPins: 4, pitch: true },
  { value: WizardFamily.To92, name: 'To92', pins: [3], minPins: 3, defaultPins: 3, pitch: false },
  { value: WizardFamily.To220, name: 'To220', pins: [3], minPins: 3, defaultPins: 3, pitch: false },
  { value: WizardFamily.Led, name: 'Led', pins: [2], minPins: 2, defaultPins: 2, pitch: false },
  { value: WizardFamily.ScrewTerminal, name: 'ScrewTerminal', pins: null, minPins: 2, defaultPins: 2, pitch: true },
];

/** A chip's sizes, by their imperial code (D19 names the metric one beside it). */
export const CHIP_SIZES: readonly string[] = ['0201', '0402', '0603', '0805', '1206', '1210', '2010', '2512'];

/** A diode case: SOD-123 or SOD-323, by the code `sodPreset` takes. */
export const SOD_CODES: readonly string[] = ['123', '323'];

/** What the dialog asks of the package. */
export interface PackageChoice {
  readonly family: number;
  readonly chipKind: number;
  readonly chipSize: string;
  readonly sodCode: string;
  /** Pins in all; a pin header's per row. */
  readonly pins: number;
  /** A pin header's rows: 1 or 2. */
  readonly rows: number;
  /** In mm; 0 for the family's own. */
  readonly pitch: number;
  readonly density: number;
}

export const familyOf = (value: number): FamilyChoice => FAMILIES.find((family) => family.value === value) ?? FAMILIES[0];

/** The pin count the family takes: one it offers, or at least its least, and even for a package with two rows of pins. */
export function pinsFor(family: FamilyChoice, pins: number): number {
  if (family.pins !== null) return family.pins.includes(pins) ? pins : family.defaultPins;
  const whole = Number.isFinite(pins) ? Math.max(family.minPins, Math.round(pins)) : family.defaultPins;
  const paired = family.value === WizardFamily.Soic || family.value === WizardFamily.Ssop || family.value === WizardFamily.Tssop || family.value === WizardFamily.Dip;
  const fourSided = family.value === WizardFamily.Qfp || family.value === WizardFamily.Qfn;
  if (fourSided) return Math.ceil(whole / 4) * 4;
  return paired ? Math.ceil(whole / 2) * 2 : whole;
}

/** The wizard's input for the choice. */
export function wizardInputOf(choice: PackageChoice): WizardInput {
  const family = familyOf(choice.family);
  const pitch = family.pitch && choice.pitch > 0 ? choice.pitch : 0;
  let input: WizardInput;
  if (family.value === WizardFamily.Chip) input = chipPreset(choice.chipKind, choice.chipSize);
  else if (family.value === WizardFamily.Sod) input = sodPreset(choice.sodCode);
  else if (family.value === WizardFamily.PinHeader) input = headerPreset(choice.rows === 2 ? 2 : 1, pinsFor(family, choice.pins), pitch > 0 ? pitch : 2.54);
  else input = wizardPreset(family.value, pinsFor(family, choice.pins), pitch);
  input.density = choice.density;
  return input;
}

/**
 * Where "New component" goes once it made the component: the page the server named (`href`), with the language of the page it was
 * made on (`?lang` survives every URL the app builds). The list's own `#fragment` names a section of the list, so it is not taken along.
 */
export function newComponentUrl(target: UrlTree, here: { readonly queryParams: Params }): UrlTree {
  target.queryParams = { ...target.queryParams, ...sparkLanguageParams(here.queryParams) };
  return target;
}
