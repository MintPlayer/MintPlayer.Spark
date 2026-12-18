import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import type { PackComponent, PackFile, PackFootprint, PackLibrary, PackSymbol } from '@mintplayer/mercator-pcb';
import type { EntityType, PersistentObject } from '@mintplayer/ng-spark/models';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingUploadService, type PartOrigin } from '../import/drawing-upload.service';
import { builtInRow, type MyCopies, type PartRow, type PcbUsage } from './parts-library';
import { MODEL_PATIENCE } from './pcb-model-fetch';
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
  'kicad/Resistor_SMD.json.gz': { source: 'kicad', licence: 'CC-BY-SA-4.0', version: '10.0.9', name: 'Resistor_SMD', symbols: [], footprints: [footprint('R_Array_2'), footprint('R_Array_3')], components: [] } as PackLibrary,
};
const stamp = (letter: string): string => letter.repeat(32);
const listed = (kind: string, library: string, name: string, hash: string) => ({
  kind,
  source: 'kicad',
  library,
  name,
  description: '',
  keywords: '',
  hash,
  packageKey: '',
  landKind: '',
  variant: '',
});
// The pack's version of each part (#903, D28): what a copy records.
const index: PackIndexData = {
  files: [file('kicad', 'Device'), file('kicad', 'Resistor_SMD')],
  entries: [
    listed('symbol', 'Device', 'C', stamp('c')),
    listed('symbol', 'Device', 'R_Net', stamp('a')),
    listed('footprint', 'Resistor_SMD', 'R_Array_2', stamp('f')),
    listed('component', 'Device', 'R_Network02', stamp('b')),
  ],
};

const R0603 = `(footprint "R_0603" (version 20240108) (generator "pcbnew") (layer "F.Cu") (descr "Resistor SMD 0603")
  (pad "1" smd roundrect (at -0.8 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25))
  (pad "2" smd roundrect (at 0.8 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25))
)`;

/** An EAGLE library of our own: a resistor's symbol, its 0603 package, and the device set that joins them. */
const EAGLE_LBR = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE eagle SYSTEM "eagle.dtd">
<eagle version="9.6.2">
<drawing>
<layers>
<layer number="1" name="Top" color="4" fill="1" visible="yes" active="yes"/>
<layer number="94" name="Symbols" color="4" fill="1" visible="yes" active="yes"/>
</layers>
<library>
<packages>
<package name="R0603">
<smd name="1" x="-0.8" y="0" dx="0.9" dy="0.95" layer="1"/>
<smd name="2" x="0.8" y="0" dx="0.9" dy="0.95" layer="1"/>
</package>
</packages>
<symbols>
<symbol name="R">
<wire x1="-2.54" y1="-0.889" x2="2.54" y2="-0.889" width="0.254" layer="94"/>
<wire x1="2.54" y1="0.889" x2="-2.54" y2="0.889" width="0.254" layer="94"/>
<pin name="1" x="-5.08" y="0" visible="off" length="short" direction="pas" swaplevel="1"/>
<pin name="2" x="5.08" y="0" visible="off" length="short" direction="pas" swaplevel="1" rot="R180"/>
</symbol>
</symbols>
<devicesets>
<deviceset name="R" prefix="R" uservalue="yes">
<gates><gate name="G$1" symbol="R" x="0" y="0"/></gates>
<devices><device name="0603" package="R0603"><connects><connect gate="G$1" pin="1" pad="1"/><connect gate="G$1" pin="2" pad="2"/></connects><technologies><technology name=""/></technologies></device></devices>
</deviceset>
</devicesets>
</library>
</drawing>
</eagle>
`;

/** EasyEDA Standard's source, written by hand from its published format (no file of EasyEDA's is in the repository): 10 mil units, y down. */
const easyeda = (docType: string, shape: string[], para: Record<string, string> = {}) =>
  JSON.stringify({ editorVersion: '6.5.0', docType, head: { docType, c_para: para, x: 4000, y: 3000 }, canvas: 'CA~1000~1000~#FFFFFF~yes~#CCCCCC~10~1000~1000~line~10~pixel~5~400~300', shape });

/** A footprint of two pads, its package R0603. */
const EASYEDA_FOOTPRINT = easyeda('4', ['PAD~RECT~3990~3000~10~12~1~~1~0~~0~gge1~0~~Y~0', 'PAD~RECT~4010~3000~10~12~1~~2~0~~0~gge2~0~~Y~0'], { package: 'R0603', pre: 'R?' });

describe('PcbPartsLibraryService', () => {
  let usage: PcbUsage;
  let made: { name: string; kind: string; origin: PartOrigin }[];
  let uploads: { makePcbPart: ReturnType<typeof vi.fn>; discard: ReturnType<typeof vi.fn> };
  let spark: { getEntityTypes: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn>; get: ReturnType<typeof vi.fn> };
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
          attributes: ['Name', 'Upstream', 'UpstreamVersion'].map((name, order) => ({ id: name, name, dataType: 'string', isArray: false, isRequired: false, isReadOnly: false, order, rules: [] })),
        } as unknown as EntityType,
      ]),
      create: vi.fn(async () => ({ id: 'pcbcomponents/1', href: '/po/pcbcomponent/pcbcomponents%2F1' })),
      get: vi.fn(),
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

  const row = (kind: string, library: string, name: string) =>
    builtInRow({ kind, source: 'kicad', library, name, description: '', keywords: '', hash: '', packageKey: '', landKind: '', variant: '' });

  it("copies a symbol with where it comes from, and answers the user's copy instead of a second", async () => {
    const outcome = await service.copy(row('symbol', 'Device', 'C'), none);

    expect(outcome).toEqual({ id: 'k1', made: true });
    expect(made).toEqual([{ name: 'C', kind: 'PcbSymbol', origin: { source: 'kicad', licence: 'CC-BY-SA-4.0', upstream: 'kicad/Device:C', library: 'Device', upstreamVersion: stamp('c') } }]);

    const again = await service.copy(row('symbol', 'Device', 'C'), { ...none, symbols: new Map([['kicad/Device:C', 'k1']]) });
    expect(again).toEqual({ id: 'k1', made: false });
    expect(made).toHaveLength(1);
  });

  it("reads the versions the user's copied components stand at from Mercator, as the components' query sends none (#903)", async () => {
    const get = TestBed.inject(HttpClient).get as unknown as ReturnType<typeof vi.fn>;
    get.mockReturnValue(of({ versions: [{ id: 'pcbcomponents/1', version: stamp('c') }] }));

    expect(await service.componentVersions()).toEqual(new Map([['pcbcomponents/1', stamp('c')]]));
    expect(get).toHaveBeenCalledWith('/api/mercator/library/component-versions');
  });

  it('copies a component with each part it names once, reusing the copies the user has, and names the part it copies', async () => {
    const outcome = await service.copy(row('component', 'Device', 'R_Network02'), { ...none, symbols: new Map([['kicad/Device:R_Net', 'mine']]) });

    expect(outcome).toEqual({ id: 'pcbcomponents/1', made: true, href: '/po/pcbcomponent/pcbcomponents%2F1' });
    // Two gates of one symbol the user has a copy of: only the footprint is new.
    expect(made).toEqual([{ name: 'R_Array_2', kind: 'PcbFootprint', origin: { source: 'kicad', licence: 'CC-BY-SA-4.0', upstream: 'kicad/Resistor_SMD:R_Array_2', library: 'Resistor_SMD', upstreamVersion: stamp('f') } }]);
    const [typeId, po] = spark.create.mock.calls[0] as [string, PersistentObject];
    expect(typeId).toBe('component');
    expect(Object.fromEntries(po.attributes.map((a) => [a.name, a.value]))).toEqual({
      Name: 'R_Network02',
      Upstream: 'kicad/Device:R_Network02',
      // The component's own version, not its parts' (#903, D28).
      UpstreamVersion: stamp('b'),
    });
  });

  it("copies the one variant the user chose, not every footprint choice of the component, in one batch (D14)", async () => {
    libraries['kicad/Device.json.gz'].components.push({
      ...network,
      name: 'R_Multi',
      footprints: [
        { footprint: 'Resistor_SMD:R_Array_2', device: 'Two', pinPads: [] },
        { footprint: 'Resistor_SMD:R_Array_3', device: 'Three', pinPads: [] },
      ],
    } as PackComponent);

    await service.copy(row('component', 'Device', 'R_Multi'), none, 1);

    // The symbol (two gates of one: made once) and the chosen footprint; the first choice's footprint is not copied.
    expect(made.map((part) => part.name).sort()).toEqual(['R_Array_3', 'R_Net']);
    // Both were asked for before either was awaited.
    expect(uploads.makePcbPart).toHaveBeenCalledTimes(2);
  });

  describe('a part placed from the Parts window (command UI PRD D44)', () => {
    const mineRow = (over: Partial<PartRow>): PartRow => ({ ...row('component', 'Mine', 'R_Network02'), source: 'mine', id: 'pcbcomponents/1', upstream: 'kicad/Device:R_Network02', ...over });
    /** The user's footprint as the list names it: by its drawing's key. */
    const ownFootprint = (key: string, name: string): PartRow => mineRow({ kind: 'footprint', id: key, name, upstream: `kicad/Resistor_SMD:${name}` });
    /** The user's component as the server gives it, its first package the footprint `id`. */
    const stored = (id: string) => ({ attributes: [{ name: 'Footprints', dataType: 'AsDetail', isArray: true, objects: [{ attributes: [{ name: 'Footprint', dataType: 'Reference', value: id }] }] }] });

    it('is the user\'s own copy, made once', async () => {
      const shipped = await service.shipped(row('component', 'Device', 'R_Network02'));
      expect(shipped.component.footprints.map((choice) => choice.footprint)).toEqual(['Resistor_SMD:R_Array_2']);
      expect(await service.ownComponent(shipped, [])).toMatchObject({ id: 'pcbcomponents/1', made: true });
      expect(made.map(({ name }) => name)).toEqual(['R_Net', 'R_Array_2']);

      spark.get.mockResolvedValue(stored('Drawings/fp-2'));
      const again = await service.ownComponent(shipped, [mineRow({}), ownFootprint('fp-2', 'R_Array_2')]);
      expect(again).toEqual({ id: 'pcbcomponents/1', made: false });
      expect(spark.create).toHaveBeenCalledTimes(1);
    });

    it('is a second copy, with the footprint in its name, when the user\'s copy has another footprint', async () => {
      const shipped = await service.shipped(row('component', 'Device', 'R_Network02'));
      spark.get.mockResolvedValue(stored('drawings/fp-3'));
      expect(await service.ownComponent(shipped, [mineRow({}), ownFootprint('fp-3', 'R_Array_3')])).toMatchObject({ made: true });
      expect(JSON.stringify(spark.create.mock.calls[0][1])).toContain('R_Network02 (R_Array_2)');
    });

    it('needs nothing but the one file for a Basic', async () => {
      const data = {
        parts: [],
        symbols: [{ library: 'Basic', licence: 'CC-BY-SA-4.0', hash: stamp('1'), part: symbol('X') }],
        footprints: [{ library: 'Basic', licence: 'CC-BY-SA-4.0', hash: stamp('2'), part: footprint('FP') }],
      };
      const packed = await new Response(new Response(JSON.stringify(data)).body!.pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
      vi.stubGlobal('fetch', vi.fn(async () => new Response(packed, { status: 200 })));
      try {
        await service.basics();
        const component = { ...network, name: 'X', gates: [{ name: 'A', symbol: 'Basic:X' }], footprints: [{ footprint: 'Basic:FP', pinPads: [] }] } as unknown as PackComponent;
        await service.ownComponent({ source: 'kicad', library: 'Basic', component, version: stamp('3') }, []);
        expect(made.map(({ name, origin }) => [name, origin.upstream, origin.upstreamVersion])).toEqual([
          ['X', 'kicad/Basic:X', stamp('1')],
          ['FP', 'kicad/Basic:FP', stamp('2')],
        ]);
        expect(service.index).not.toHaveBeenCalled();
        expect(service.library).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    });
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

  describe("a footprint's 3D model (#876)", () => {
    const model = { source: 'librepcb', path: 'pkg/p/m.step', sha256: 'a'.repeat(64), offsetX: 0.5, offsetY: 0, offsetZ: 0.1, rotateX: 0, rotateY: 0, rotateZ: 90, scale: 1 };

    beforeEach(() => {
      libraries['kicad/Resistor_SMD.json.gz'].footprints.push({ ...footprint('R_3D'), model } as unknown as PackFootprint);
    });

    afterEach(() => {
      libraries['kicad/Resistor_SMD.json.gz'].footprints = libraries['kicad/Resistor_SMD.json.gz'].footprints.filter((part) => part.name !== 'R_3D');
      vi.unstubAllGlobals();
    });

    it('is fetched from the mirror and handed to the copy, which stores it as a file of the new footprint', async () => {
      const fetcher = vi.fn(async () => new Response(new Blob(['ISO-10303-21;']), { status: 200 }));
      vi.stubGlobal('fetch', fetcher);

      const outcome = await service.copy(row('footprint', 'Resistor_SMD', 'R_3D'), none);

      expect(fetcher).toHaveBeenCalledWith(`/api/mercator/models/${'a'.repeat(64)}`, undefined);
      expect(outcome).toEqual({ id: 'k1', made: true });
      const passed = uploads.makePcbPart.mock.calls[0][4] as { file: Blob; model: unknown };
      expect(passed.file.size).toBeGreaterThan(0);
      expect(passed.model).toBe(model);
    });

    it('is waited for: a model that is still downloading after a while refuses the copy, and nothing is made', async () => {
      vi.useFakeTimers();
      try {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('{"state":"downloading"}', { status: 202 })));

        const refused = expect(service.copy(row('footprint', 'Resistor_SMD', 'R_3D'), none)).rejects.toThrow('app.pcbModelDownloading');
        await vi.advanceTimersByTimeAsync(MODEL_PATIENCE + 1_000);
        await refused;
        expect(made).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('is left out when the mirror cannot get it: the copy has the generated body and says so', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('{"state":"unavailable"}', { status: 503 })));

      const outcome = await service.copy(row('footprint', 'Resistor_SMD', 'R_3D'), none);

      expect(outcome).toEqual({ id: 'k1', made: true, notice: 'app.pcbModelUnavailable' });
      expect(uploads.makePcbPart.mock.calls[0][4]).toBeNull();
    });
  });

  describe('a component that names no footprint (D15, #901)', () => {
    const numbered = (count: number) => Array.from({ length: count }, (_, i) => ({ number: String(i + 1) }));
    const dip = (name: string, pads: number) => ({ ...footprint(name), pads: numbered(pads) }) as unknown as PackFootprint;
    const opto = { ...network, name: 'Opto', gates: [{ name: '', symbol: 'Device:Opto' }], footprints: [], fpFilters: 'DIP*W7.62mm* SMDIP*', parameters: [] } as unknown as PackComponent;

    /** The packs with the component's symbol at `pins` pins, and a DIP library beside the others. */
    const packs = (pins: number) => {
      const device = { ...libraries['kicad/Device.json.gz'], symbols: [{ ...symbol('Opto'), pins: numbered(pins) }], components: [opto] } as unknown as PackLibrary;
      const dips = { source: 'kicad', licence: 'CC-BY-SA-4.0', version: '10.0.9', name: 'Package_DIP', symbols: [], components: [], footprints: [dip('DIP-4_W7.62mm', 4), dip('DIP-6_W7.62mm', 6), dip('SOIC-4', 4)] } as unknown as PackLibrary;
      vi.spyOn(service, 'index').mockResolvedValue({
        files: [file('kicad', 'Device'), file('kicad', 'Package_DIP'), file('kicad', 'Resistor_SMD')],
        entries: [
          listed('symbol', 'Device', 'Opto', stamp('o')),
          listed('component', 'Device', 'Opto', stamp('p')),
          listed('footprint', 'Package_DIP', 'DIP-4_W7.62mm', stamp('d')),
          listed('footprint', 'Package_DIP', 'DIP-6_W7.62mm', stamp('e')),
          listed('footprint', 'Package_DIP', 'SOIC-4', stamp('s')),
          listed('footprint', 'Resistor_SMD', 'R_Array_2', stamp('f')),
        ],
      } as PackIndexData);
      const read = vi.spyOn(service, 'library').mockImplementation(async (f: PackFile) => ({ 'kicad/Device.json.gz': device, 'kicad/Package_DIP.json.gz': dips })[f.path] ?? libraries[f.path]);
      return read;
    };

    it('offers the footprints its filters match with its pin count, and the copy brings the one picked, each pin on its pad', async () => {
      const read = packs(4);

      const offered = await service.fittingVariants(row('component', 'Device', 'Opto'));

      expect(offered.map((variant) => [variant.footprint, variant.fits])).toEqual([['Package_DIP:DIP-4_W7.62mm', true]]);
      // Only the libraries a filter names by name are read.
      expect(read.mock.calls.map(([f]) => f.path)).not.toContain('kicad/Resistor_SMD.json.gz');

      await service.copy(row('component', 'Device', 'Opto'), none, 0);
      expect(made.map((part) => part.name).sort()).toEqual(['DIP-4_W7.62mm', 'Opto']);
    });

    it('offers the name matches, marked, when none has the pin count; the copy brings none unless one is picked', async () => {
      packs(3);

      const offered = await service.fittingVariants(row('component', 'Device', 'Opto'));

      expect(offered.map((variant) => [variant.footprint, variant.fits])).toEqual([
        ['Package_DIP:DIP-4_W7.62mm', false],
        ['Package_DIP:DIP-6_W7.62mm', false],
      ]);
      await service.copy(row('component', 'Device', 'Opto'), none, -1);
      expect(made.map((part) => part.name)).toEqual(['Opto']);
    });

    it('offers nothing for a component that names a footprint', async () => {
      expect(await service.fittingVariants(row('component', 'Device', 'R_Network02'))).toEqual([]);
    });
  });

  it('refuses a part the packs do not have, whole', async () => {
    const broken = { ...network, gates: [{ name: 'A', symbol: 'Device:Gone' }] } as PackComponent;
    libraries['kicad/Device.json.gz'].components.push({ ...broken, name: 'Broken' });

    await expect(service.copy(row('component', 'Device', 'Broken'), none)).rejects.toThrow('app.pcbPartsMissing');
    await expect(service.copy(row('symbol', 'Nowhere', 'R'), none)).rejects.toThrow('app.pcbPartsMissing');
    expect(made).toEqual([]);
  });

  it("imports KiCad's footprints as the user's own, and names a file it cannot read", async () => {
    const outcome = await service.importParts([new File([R0603], 'R_0603.kicad_mod'), new File(['hello'], 'notes.txt')]);

    expect(outcome).toEqual({ made: 1, kind: 'footprint', libraries: [''], skipped: ['app.pcbPartsNotKicad'] });
    expect(made).toEqual([{ name: 'R_0603', kind: 'PcbFootprint', origin: { library: null } }]);
  });

  it("imports an EAGLE library's symbols and packages as the user's own, under the file's name (§5.11 I6)", async () => {
    const outcome = await service.importParts([new File([EAGLE_LBR], 'passives.lbr')]);

    expect(outcome).toEqual({ made: 2, kind: 'symbol', libraries: ['passives'], skipped: [] });
    expect(made).toEqual([
      { name: 'R', kind: 'PcbSymbol', origin: { library: 'passives' } },
      { name: 'R0603', kind: 'PcbFootprint', origin: { library: 'passives' } },
    ]);
  });

  it('names an EAGLE file that is not a library, and makes nothing of it', async () => {
    const outcome = await service.importParts([new File(['\u0010\u0080\u0000\u0000binary'], 'old.lbr')]);

    expect(outcome.made).toBe(0);
    expect(outcome.skipped).toHaveLength(1);
    expect(outcome.skipped[0]).toContain('old.lbr');
    expect(made).toEqual([]);
  });

  it("imports an EasyEDA footprint as the user's own, under the file's name, and sends a design's file to the design import (§5.11 I4)", async () => {
    const board = easyeda('3', ['TRACK~1~10~~4000 3000 4100 3000 4100 3100 4000 3100 4000 3000~g1~0']);
    const outcome = await service.importParts([new File([EASYEDA_FOOTPRINT], 'passives.json'), new File([board], 'Divider.json')]);

    expect(outcome.made).toBe(1);
    expect(outcome.kind).toBe('footprint');
    expect(outcome.libraries).toEqual(['passives']);
    expect(outcome.skipped).toContain('app.pcbPartsEasyedaDesign');
    expect(made).toEqual([{ name: 'R0603', kind: 'PcbFootprint', origin: { library: 'passives' } }]);
  });

  it('names a JSON file that is not EasyEDA\'s as not read', async () => {
    const outcome = await service.importParts([new File(['{"a":1}'], 'package.json')]);

    expect(outcome).toEqual({ made: 0, kind: null, libraries: [], skipped: ['app.pcbPartsNotKicad'] });
  });
});
