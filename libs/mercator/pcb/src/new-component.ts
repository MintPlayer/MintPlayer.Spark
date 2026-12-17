import { type PackFootprint, type PackSymbol } from './generated/pack';
import { makeBoxSymbol, parsePinTable } from './generated/boxsymbol';
import { makeFootprint, WizardChipKind, WizardFamily, type WizardInput } from './generated/wizard';
import { checkMap, mapByNumber, padNumbers, type PinPadRow } from './component-map';

// What the "New component" dialog takes from the wizard (docs/mercator_pcb_PRD.md §5.4 L7): the reference prefix of a package, a
// pin table to start from, and the symbol, footprint and pin-to-pad map made from a package and a pasted pin table.

/** The reference designator prefix of a package: R, C, L, D, Q, U or J. */
export function prefixFor(input: WizardInput): string {
  switch (input.family) {
    case WizardFamily.Chip:
      if (input.chipKind === WizardChipKind.Resistor) return 'R';
      if (input.chipKind === WizardChipKind.Capacitor) return 'C';
      if (input.chipKind === WizardChipKind.Inductor) return 'L';
      return 'D';
    case WizardFamily.Sod:
      return 'D';
    case WizardFamily.Sot23:
    case WizardFamily.Sot223:
    case WizardFamily.To92:
    case WizardFamily.To220:
      return 'Q';
    case WizardFamily.PinHeader:
    case WizardFamily.ScrewTerminal:
      return 'J';
    default:
      return 'U';
  }
}

/**
 * A pin table (tab separated: number, name, type) with one line per pad of the package, the numbers as the footprint numbers them.
 * Passives get `~` names; an LED or a diode follows KiCad: pad 1 is the cathode (K), pad 2 the anode (A), which is also the pad
 * the footprint's silkscreen marks. A header or a terminal names its pins Pin_n; anything else is left unspecified for the user.
 */
export function defaultPinTable(input: WizardInput): string {
  const pads = padNumbers(makeFootprint(input));
  const diode = input.family === WizardFamily.Sod || (input.family === WizardFamily.Chip && input.chipKind === WizardChipKind.Led);
  const passive = input.family === WizardFamily.Chip && !diode;
  const connector = input.family === WizardFamily.PinHeader || input.family === WizardFamily.ScrewTerminal;
  return pads
    .map((pad) => {
      if (diode) return `${pad}\t${pad === '1' ? 'K' : pad === '2' ? 'A' : '~'}\tpassive`;
      if (passive) return `${pad}\t~\tpassive`;
      if (connector) return `${pad}\tPin_${pad}\tpassive`;
      return `${pad}\t~\tunspecified`;
    })
    .join('\n');
}

/**
 * The parts of a new component: the package's footprint, the box symbol of the pin table, and the pin-to-pad map by number.
 * `errors` holds the table's own errors, then a line for each pin with no pad of its number and each pad with no pin.
 */
export function newComponentParts(name: string, input: WizardInput, pinTable: string): { symbol: PackSymbol; footprint: PackFootprint; rows: PinPadRow[]; errors: string[] } {
  const table = parsePinTable(pinTable);
  const symbol = makeBoxSymbol(name, table.rows);
  const footprint = makeFootprint(input);
  const pads = padNumbers(footprint);
  const gates = [{ gate: '', pins: symbol.pins }];
  const rows = mapByNumber(gates, pads, []);
  const check = checkMap(gates, pads, rows);
  const errors = [
    ...table.errors,
    ...check.unmappedPins.map((p) => `Pin ${p.pin} has no pad of that number.`),
    ...check.unusedPads.map((p) => `Pad ${p} has no pin.`),
  ];
  return { symbol, footprint, rows, errors };
}
