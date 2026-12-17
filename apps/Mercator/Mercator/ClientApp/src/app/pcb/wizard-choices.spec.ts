import { DefaultUrlSerializer } from '@angular/router';
import { makeFootprint, padNumbers, WizardChipKind, WizardDensity, WizardFamily } from '@mintplayer/mercator-pcb';
import { describe, expect, it } from 'vitest';
import { familyOf, FAMILIES, newComponentUrl, pinsFor, wizardInputOf, type PackageChoice } from './wizard-choices';

// What "New component" asks of the wizard (docs/mercator_pcb_PRD.md §5.4 L7, D7).

const choice = (overrides: Partial<PackageChoice>): PackageChoice => ({
  family: WizardFamily.Chip,
  chipKind: WizardChipKind.Resistor,
  chipSize: '0603',
  sodCode: '123',
  pins: 2,
  rows: 1,
  pitch: 0,
  density: WizardDensity.Nominal,
  ...overrides,
});

describe('the wizard as New component asks it', () => {
  it('lists every family once', () => {
    expect(new Set(FAMILIES.map((family) => family.value)).size).toBe(Object.keys(WizardFamily).length);
  });

  it('takes a pin count the family can have', () => {
    expect(pinsFor(familyOf(WizardFamily.Sot23), 5)).toBe(5);
    expect(pinsFor(familyOf(WizardFamily.Sot23), 4)).toBe(3);
    expect(pinsFor(familyOf(WizardFamily.Soic), 7)).toBe(8);
    expect(pinsFor(familyOf(WizardFamily.Qfn), 17)).toBe(20);
    expect(pinsFor(familyOf(WizardFamily.Sip), 1)).toBe(2);
    expect(pinsFor(familyOf(WizardFamily.PinHeader), Number.NaN)).toBe(4);
  });

  it('makes the package the choice names', () => {
    const resistor = makeFootprint(wizardInputOf(choice({})));
    expect(resistor.name).toContain('0603');
    expect(padNumbers(resistor)).toEqual(['1', '2']);

    const soic = makeFootprint(wizardInputOf(choice({ family: WizardFamily.Soic, pins: 14 })));
    expect(padNumbers(soic)).toHaveLength(14);

    const header = makeFootprint(wizardInputOf(choice({ family: WizardFamily.PinHeader, pins: 5, rows: 2 })));
    expect(padNumbers(header)).toHaveLength(10);

    const dense = wizardInputOf(choice({ density: WizardDensity.Least }));
    expect(dense.density).toBe(WizardDensity.Least);
  });

  it('opens the new component in the language of the page it was made on, and leaves the list’s fragment behind', () => {
    const urls = new DefaultUrlSerializer();
    const target = newComponentUrl(urls.parse('/po/pcbcomponent/pcbcomponents%2Fa1/lm358'), urls.parse('/query/my-pcb-components?lang=nl#rows'));
    expect(urls.serialize(target)).toBe('/po/pcbcomponent/pcbcomponents%2Fa1/lm358?lang=nl');

    const plain = newComponentUrl(urls.parse('/po/pcbcomponent/pcbcomponents%2Fa1/lm358'), urls.parse('/query/my-pcb-components'));
    expect(urls.serialize(plain)).toBe('/po/pcbcomponent/pcbcomponents%2Fa1/lm358');
  });
});
