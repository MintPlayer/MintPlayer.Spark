import type { SparkService } from '@mintplayer/ng-spark/services';
import { describe, expect, it } from 'vitest';
import type { PcbPartsLibraryService } from '../../pcb/pcb-parts-library.service';
import { LibraryFootprints } from './library-footprints';

// The footprints Mercator ships for a component of a design (docs/mercator_multi_board_PRD.md D42).

const ENTRY = { kind: 'component', source: 'kicad', library: 'Device', name: 'R', description: '', keywords: '', hash: 'h' };
const FITTING = [{ index: 4, footprint: 'lib:R_Axial', device: '', label: 'R_Axial', fits: true }];

/** The library of a user whose component is a copy of `upstream`. */
function library(upstream: string | null, footprints: { footprint: string }[] = []): LibraryFootprints {
  const parts = {
    index: async () => ({ entries: [{ ...ENTRY, kind: 'symbol' }, ENTRY] }),
    builtIn: async () => ({ component: { footprints } }),
    fittingVariants: async () => FITTING,
    shipped: async (_row: unknown, variant: number) => ({ variant }),
    drawingsOf: async () => ({ symbol: null, footprint: null }),
  } as unknown as PcbPartsLibraryService;
  return new LibraryFootprints(parts, { get: async () => ({ attributes: [{ name: 'Upstream', value: upstream }] }) } as unknown as SparkService);
}

describe('what is shipped for a component of a design', () => {
  it('is what its origin names, or what fits its pins when that names none', async () => {
    const own = await library('kicad/Device:R', [{ footprint: 'lib:R_0805' }, { footprint: 'lib:R_1206' }]).of('pcbcomponents/1');
    expect(own!.row).toMatchObject({ kind: 'component', name: 'R' });
    expect(own!.variants.map(({ index, label }) => [index, label])).toEqual([[0, 'R_0805'], [1, 'R_1206']]);
    expect((await library('kicad/Device:R').of('pcbcomponents/1'))!.variants).toBe(FITTING);
  });

  it('is nothing for a component that was not copied, or whose origin is no longer there', async () => {
    expect(await library('kicad/Device:R').of('')).toBeNull();
    expect(await library(null).of('pcbcomponents/1')).toBeNull();
    expect(await library('kicad/Device:Gone').of('pcbcomponents/1')).toBeNull();
  });

  it('has no picture without a drawing', async () => {
    const shipped = (await library('kicad/Device:R').of('pcbcomponents/1'))!;
    expect(await library(null).picture(shipped, FITTING[0])).toBeNull();
  });
});
