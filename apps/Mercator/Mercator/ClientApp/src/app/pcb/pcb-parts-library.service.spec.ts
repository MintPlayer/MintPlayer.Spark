import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import type { PackComponent, PackFile, PackFootprint, PackLibrary, PackSymbol } from '@mintplayer/mercator-pcb';
import type { EntityType, PersistentObject } from '@mintplayer/ng-spark/models';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingUploadService, type PartOrigin } from '../import/drawing-upload.service';
import { builtInRow, type MyCopies, type PcbUsage } from './parts-library';
import { PcbPartsLibraryService, type PackIndexData } from './pcb-parts-library.service';

// The parts page's copy and import (docs/mercator_pcb_PRD.md §5.4 L8, D8, D24): what they make, what they reuse, and that nothing
// is left halfway. The component's lists are `componentValues`' (parts-library.spec.ts); here its model has two plain attributes.

const file = (source: string, library: string): PackFile =>
  ({ source, library, licence: source === 'kicad' ? 'CC-BY-SA-4.0' : 'CC0-1.0', version: '10.0.9', path: `${source}/${library}.json.gz`, parts: 1, url: `https://example.org/${source}` }) as PackFile;

const symbol = (name: string): PackSymbol => ({ name, description: '', keywords: '', shapes: [], pins: [] }) as unknown as PackSymbol;
const footprint = (name: string): PackFootprint => ({ name, description: '', keywords: '', shapes: [], pads: [] }) as unknown as PackFootprint;

const network: PackComponent = {
  name: 'R_Network02',
  prefix: 'RN',
  description: '2 resistor network',
  keywords: 'R network',
  datasheet: '',
  gates: [
    { name: 'A', symbol: 'Device:R_Net' },
    { name: 'B', symbol: 'Device:R_Net' },
  ],
  footprints: [
    {
      footprint: 'Resistor_SMD:R_Array_2',
      pinPads: [
        { gate: 'A', pin: '1', pads: ['1'] },
        { gate: 'B', pin: '1', pads: ['2', '3'] },
      ],
    },
  ],
  parameters: [{ name: 'Value', value: 'R_Network02' }],
} as PackComponent;

const libraries: Record<string, PackLibrary> = {
  'kicad/Device.json.gz': { source: 'kicad', licence: 'CC-BY-SA-4.0', version: '10.0.9', name: 'Device', symbols: [symbol('R_Net'), symbol('C')], footprints: [], components: [network] } as PackLibrary,
  'kicad/Resistor_SMD.json.gz': { source: 'kicad', licence: 'CC-BY-SA-4.0', version: '10.0.9', name: 'Resistor_SMD', symbols: [], footprints: [footprint('R_Array_2')], components: [] } as PackLibrary,
};
const index: PackIndexData = { files: [file('kicad', 'Device'), file('kicad', 'Resistor_SMD')], entries: [] };

const R0603 = `(footprint "R_0603" (version 20240108) (generator "pcbnew") (layer "F.Cu") (descr "Resistor SMD 0603")
  (pad "1" smd roundrect (at -0.8 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25))
  (pad "2" smd roundrect (at 0.8 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25))
)`;

describe('PcbPartsLibraryService', () => {
  let usage: PcbUsage;
  let made: { name: string; kind: string; origin: PartOrigin }[];
  let uploads: { makePcbPart: ReturnType<typeof vi.fn>; discard: ReturnType<typeof vi.fn> };
  let spark: { getEntityTypes: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> };
  let service: PcbPartsLibraryService;
  const none: MyCopies = { symbols: new Map(), footprints: new Map(), components: new Map() };

  beforeEach(() => {
    TestBed.resetTestingModule();
    usage = { symbols: { count: 0, max: 2000 }, footprints: { count: 0, max: 2000 }, components: { count: 0, max: 2000 } };
    made = [];
    uploads = {
      makePcbPart: vi.fn(async (name: string, part: { kind: string }, _options: unknown, origin: PartOrigin) => {
        made.push({ name, kind: part.kind, origin });
        return { key: `k${made.length}`, name };
      }),
      discard: vi.fn(async () => undefined),
    };
    spark = {
      getEntityTypes: vi.fn(async () => [
        {
          id: 'component',
          name: 'PcbComponent',
          attributes: ['Name', 'Upstream'].map((name, order) => ({ id: name, name, dataType: 'string', isArray: false, isRequired: false, isReadOnly: false, order, rules: [] })),
        } as unknown as EntityType,
      ]),
      create: vi.fn(async () => ({ id: 'pcbcomponents/1', href: '/po/pcbcomponent/pcbcomponents%2F1' })),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: { get: vi.fn(() => of(usage)) } },
        { provide: SparkService, useValue: spark },
        { provide: DrawingUploadService, useValue: uploads },
        { provide: SparkLanguageService, useValue: { t: (key: string) => key } },
      ],
    });
    service = TestBed.inject(PcbPartsLibraryService);
    vi.spyOn(service, 'index').mockResolvedValue(index);
    vi.spyOn(service, 'library').mockImplementation(async (f: PackFile) => libraries[f.path]);
  });

  const row = (kind: string, library: string, name: string) => builtInRow({ kind, source: 'kicad', library, name, description: '', keywords: '' });

  it("copies a symbol with where it comes from, and answers the user's copy instead of a second", async () => {
    const outcome = await service.copy(row('symbol', 'Device', 'C'), none);

    expect(outcome).toEqual({ id: 'k1', made: true });
    expect(made).toEqual([{ name: 'C', kind: 'PcbSymbol', origin: { source: 'kicad', licence: 'CC-BY-SA-4.0', upstream: 'kicad/Device:C', library: 'Device' } }]);

    const again = await service.copy(row('symbol', 'Device', 'C'), { ...none, symbols: new Map([['kicad/Device:C', 'k1']]) });
    expect(again).toEqual({ id: 'k1', made: false });
    expect(made).toHaveLength(1);
  });

  it('copies a component with each part it names once, reusing the copies the user has, and names the part it copies', async () => {
    const outcome = await service.copy(row('component', 'Device', 'R_Network02'), { ...none, symbols: new Map([['kicad/Device:R_Net', 'mine']]) });

    expect(outcome).toEqual({ id: 'pcbcomponents/1', made: true, href: '/po/pcbcomponent/pcbcomponents%2F1' });
    // Two gates of one symbol the user has a copy of: only the footprint is new.
    expect(made).toEqual([{ name: 'R_Array_2', kind: 'PcbFootprint', origin: { source: 'kicad', licence: 'CC-BY-SA-4.0', upstream: 'kicad/Resistor_SMD:R_Array_2', library: 'Resistor_SMD' } }]);
    const [typeId, po] = spark.create.mock.calls[0] as [string, PersistentObject];
    expect(typeId).toBe('component');
    expect(Object.fromEntries(po.attributes.map((a) => [a.name, a.value]))).toEqual({ Name: 'R_Network02', Upstream: 'kicad/Device:R_Network02' });
  });

  it('refuses a component that does not fit before it makes anything, and deletes what it made when the component is refused', async () => {
    usage = { ...usage, footprints: { count: 2000, max: 2000 } };
    await expect(service.copy(row('component', 'Device', 'R_Network02'), none)).rejects.toThrow('app.pcbPartsOverQuota');
    expect(made).toEqual([]);

    usage = { ...usage, footprints: { count: 0, max: 2000 } };
    spark.create.mockRejectedValueOnce(new Error('There is no such built-in component.'));
    await expect(service.copy(row('component', 'Device', 'R_Network02'), none)).rejects.toThrow('There is no such built-in component.');
    expect(made.map((part) => part.kind)).toEqual(['PcbSymbol', 'PcbFootprint']);
    expect(uploads.discard.mock.calls).toEqual([['k1'], ['k2']]);
  });

  it('refuses a part the packs do not have, whole', async () => {
    const broken = { ...network, gates: [{ name: 'A', symbol: 'Device:Gone' }] } as PackComponent;
    libraries['kicad/Device.json.gz'].components.push({ ...broken, name: 'Broken' });

    await expect(service.copy(row('component', 'Device', 'Broken'), none)).rejects.toThrow('app.pcbPartsMissing');
    await expect(service.copy(row('symbol', 'Nowhere', 'R'), none)).rejects.toThrow('app.pcbPartsMissing');
    expect(made).toEqual([]);
  });

  it("imports KiCad's footprints as the user's own, and names a file it cannot read", async () => {
    const outcome = await service.importKicad([new File([R0603], 'R_0603.kicad_mod'), new File(['hello'], 'notes.txt')]);

    expect(outcome).toEqual({ made: 1, kind: 'footprint', libraries: [''], skipped: ['app.pcbPartsNotKicad'] });
    expect(made).toEqual([{ name: 'R_0603', kind: 'PcbFootprint', origin: { library: null } }]);
  });
});
