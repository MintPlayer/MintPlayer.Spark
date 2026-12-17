import { describe, expect, it } from 'vitest';
import { WizardChipKind, WizardFamily, chipPreset, headerPreset, sodPreset, wizardPreset } from './generated/wizard';
import { parsePinTable } from './generated/boxsymbol';
import { defaultPinTable, newComponentParts, prefixFor } from './new-component';

// What the "New component" dialog takes from the wizard (docs/mercator_pcb_PRD.md §5.4 L7).

describe('prefixFor', () => {
  it('follows the family and the chip kind', () => {
    expect(prefixFor(chipPreset(WizardChipKind.Resistor, '0603'))).toBe('R');
    expect(prefixFor(chipPreset(WizardChipKind.Capacitor, '0402'))).toBe('C');
    expect(prefixFor(chipPreset(WizardChipKind.Inductor, '0805'))).toBe('L');
    expect(prefixFor(chipPreset(WizardChipKind.Led, '0603'))).toBe('D');
    expect(prefixFor(sodPreset('123'))).toBe('D');
    expect(prefixFor(wizardPreset(WizardFamily.Sot23, 3, 0))).toBe('Q');
    expect(prefixFor(wizardPreset(WizardFamily.To220, 3, 0))).toBe('Q');
    expect(prefixFor(wizardPreset(WizardFamily.Soic, 8, 0))).toBe('U');
    expect(prefixFor(wizardPreset(WizardFamily.Qfn, 16, 0))).toBe('U');
    expect(prefixFor(headerPreset(1, 4, 2.54))).toBe('J');
    expect(prefixFor(wizardPreset(WizardFamily.ScrewTerminal, 2, 0))).toBe('J');
  });
});

describe('defaultPinTable', () => {
  it('names the pins of a passive, a diode, a header and an IC', () => {
    expect(defaultPinTable(chipPreset(WizardChipKind.Resistor, '0603'))).toBe('1\t~\tpassive\n2\t~\tpassive');
    expect(defaultPinTable(chipPreset(WizardChipKind.Led, '0603'))).toBe('1\tK\tpassive\n2\tA\tpassive');
    expect(defaultPinTable(sodPreset('123'))).toBe('1\tK\tpassive\n2\tA\tpassive');
    expect(defaultPinTable(headerPreset(1, 3, 2.54))).toBe('1\tPin_1\tpassive\n2\tPin_2\tpassive\n3\tPin_3\tpassive');
    const soic = defaultPinTable(wizardPreset(WizardFamily.Soic, 8, 0));
    expect(soic.split('\n')).toHaveLength(8);
    expect(soic.split('\n')[7]).toBe('8\t~\tunspecified');
  });

  it('is a table the parser reads without complaint', () => {
    for (const input of [chipPreset(WizardChipKind.Resistor, '0603'), wizardPreset(WizardFamily.Qfn, 16, 0), wizardPreset(WizardFamily.Dip, 8, 0)]) {
      const table = parsePinTable(defaultPinTable(input));
      expect(table.errors).toEqual([]);
      expect(table.rows.length).toBeGreaterThan(1);
    }
  });
});

describe('newComponentParts', () => {
  it('maps a 0603 resistor pin 1 to pad 1 and pin 2 to pad 2', () => {
    const input = chipPreset(WizardChipKind.Resistor, '0603');
    const parts = newComponentParts('R_0603', input, defaultPinTable(input));
    expect(parts.errors).toEqual([]);
    expect(parts.rows).toEqual([{ gate: '', pin: '1', pad: '1' }, { gate: '', pin: '2', pad: '2' }]);
    expect(parts.symbol.name).toBe('R_0603');
    expect(parts.footprint.pads).toHaveLength(2);
  });

  it('maps an SOIC-8 with a pasted table of 8 rows', () => {
    const input = wizardPreset(WizardFamily.Soic, 8, 0);
    const table = ['Pin\tName\tType', '1\tCS\tin', '2\tDO\tout', '3\tWP\tin', '4\tGND\tpwr', '5\tDI\tin', '6\tCLK\tin', '7\tHOLD\tin', '8\tVCC\tpwr'].join('\n');
    const parts = newComponentParts('W25Q', input, table);
    expect(parts.errors).toEqual([]);
    expect(parts.rows).toHaveLength(8);
    expect(parts.symbol.pins).toHaveLength(8);
  });

  it('says which pins and pads do not match, and passes on the table errors', () => {
    const input = chipPreset(WizardChipKind.Resistor, '0603');
    const parts = newComponentParts('X', input, '1\tA\n3\tC\nbad');
    expect(parts.rows).toEqual([{ gate: '', pin: '1', pad: '1' }]);
    expect(parts.errors).toEqual(['Line 3: a pin needs a number and a name.', 'Pin 3 has no pad of that number.', 'Pad 2 has no pin.']);
  });
});
