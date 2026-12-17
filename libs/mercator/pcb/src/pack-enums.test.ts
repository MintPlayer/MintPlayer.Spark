import { PcbAssemblyType, PcbLayerRole, PcbPadKind, PcbPadShape, PcbPinType } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { PackAssembly, PackLayerRole, PackPadKind, PackPadShape, PackPinType } from './generated/pack';

// The pack format (Mercator.Pcb/pg/pack.pg) mirrors the CAD library's PCB enums value for value, because Polyglot cannot import
// across the two projects and a part becomes drawing entities by value (docs/mercator_pcb_PRD.md §5.4 L1). A change to either side
// fails here.
describe('the pack format\'s enums', () => {
  const pairs = [
    ['pad kind', PackPadKind, PcbPadKind],
    ['pad shape', PackPadShape, PcbPadShape],
    ['pin type', PackPinType, PcbPinType],
    ['layer role', PackLayerRole, PcbLayerRole],
    ['assembly type', PackAssembly, PcbAssemblyType],
  ] as const;

  it.each(pairs)('the %s has the CAD library\'s names and values', (_, pack, cad) => {
    expect(pack).toEqual(cad);
  });
});
