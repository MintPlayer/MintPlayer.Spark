import { describe, expect, it } from 'vitest';
import { dimStyleFromCad } from './cad-adapter';

// The obsolete codes DIMUNIT (270) and DIMFIT (287) are read only when the newer DIMLUNIT and DIMATFIT are absent (annotation PRD D4, M10).
describe('dimStyleFromCad: the obsolete codes', () => {
  it('reads DIMUNIT and DIMFIT of an old file, where the newer ones were never written', () => {
    const old = dimStyleFromCad({ name: 'Old', dimensionUnit: 4, dimensionFit: 1 });
    expect(old.dimlunit).toBe(4);
    expect(old.dimatfit).toBe(1);
  });

  it('prefers the newer ones when they are there', () => {
    const style = dimStyleFromCad({ name: 'New', linearUnitFormat: 6, dimensionUnit: 4, dimensionTextArrowFit: 1, dimensionFit: 2 });
    expect(style.dimlunit).toBe(6);
    expect(style.dimatfit).toBe(1);
  });

  it('keeps the default when neither is set, and gives a DIMFIT beyond DIMATFIT its largest value', () => {
    const none = dimStyleFromCad({ name: 'None' });
    expect(none.dimlunit).toBe(2);
    expect(none.dimatfit).toBe(3);
    expect(dimStyleFromCad({ name: 'Five', dimensionFit: 5 }).dimatfit).toBe(3);
  });
});
