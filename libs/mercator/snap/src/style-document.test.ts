import { BlockRecord, blockModelSpaceName, CadDictionary, Circle, CadDocument, Hatch, Layer, Line, LineWeightType, readCadFile, readKeyValues, STYLE_APP, writeDxf } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import type { StyleItemSeed } from './style-files';
import { addStyleItems, replaceStyleItems, seedsByGroup, styleReplacement } from './style-document';
import { styleDrawingData } from './style-drawing-data';
import { styleItems } from './styles-library';

// A Pythagoras library uploaded on My drawings (styles PRD D48): the items of one group added to a template document,
// written as DXF and read back as the Styles panel reads a style drawing.

function template(): CadDocument {
  const document = new CadDocument();
  document.header.handleSeed = 0x1000;
  for (const [i, table] of [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports].entries()) table.handle = 1 + i;
  const root = new CadDictionary();
  root.handle = 0x50;
  document.rootDictionary = root;
  const zero = new Layer('0');
  zero.handle = 0x10;
  document.layers.add(zero);
  const model = new BlockRecord(blockModelSpaceName);
  model.handle = 0x11;
  document.blockRecords.add(model);
  return document;
}

const hotspot = (x: number, y: number) => ({ draft: { kind: 'point', at: [x, y] }, role: 'hotspot' }) as const;

const FLAG: StyleItemSeed = {
  name: 'Flag',
  group: 'Signs',
  kind: 'symbol',
  size: 'print',
  display: 'printed',
  rotatable: true,
  north: false,
  shapes: [hotspot(0, 0), { draft: { kind: 'line', from: [0, 0], to: [0, 2] }, role: null }, { draft: { kind: 'fill', rings: [[[0, 2], [1, 1.5], [0, 1]]] }, role: null, color: 0xff0000 }],
};

const FENCE: StyleItemSeed = {
  name: 'Fence',
  group: 'Lines',
  kind: 'lineStyle',
  size: 'world',
  display: 'printed',
  rotatable: false,
  north: false,
  shapes: [hotspot(0, 0), hotspot(2, 0), { draft: { kind: 'line', from: [0, 0], to: [1, 0] }, role: null }],
};

describe('style items added to a document', () => {
  it('writes them as a style drawing the Styles panel lists, a fill as a red solid hatch', () => {
    const document = template();
    expect(addStyleItems(document, [FLAG, FENCE])).toEqual({ added: 2, unnamed: [], names: ['Flag', 'Fence'] });
    const back = readCadFile(writeDxf(document).data).document;
    const hex = (handle: number) => handle.toString(16).toUpperCase();
    const layers = back.layers.entries().map((layer: Layer) => ({ handle: hex(layer.handle), name: layer.name, settings: readKeyValues(layer, STYLE_APP) }));
    const items = styleItems(styleDrawingData('d', 'Signs', 'v1', layers, back.modelSpace()!.entities));
    expect(items.map((item) => [item.name, item.kind, item.invalid])).toEqual([
      ['Flag', 'symbol', null],
      ['Fence', 'lineStyle', null],
    ]);
    expect(items[0]).toMatchObject({ size: 'print', rotatable: true, hotspots: [[0, 0]] });
    const hatch = back.modelSpace()!.entities.find((entity) => entity instanceof Hatch) as Hatch;
    expect(hatch.isSolid).toBe(true);
    expect([hatch.color.r, hatch.color.g, hatch.color.b]).toEqual([255, 0, 0]);
  });

  it('keeps a shape\'s own line weight through the file; a shape without one leaves it to its layer (styles PRD D56)', () => {
    const document = template();
    const well: StyleItemSeed = {
      ...FLAG,
      name: 'Well',
      shapes: [hotspot(0, 0), { draft: { kind: 'line', from: [0, 0], to: [0, 2] }, role: null, weight: 9 }, { draft: { kind: 'line', from: [0, 0], to: [2, 0] }, role: null }],
    };
    addStyleItems(document, [well]);
    const back = readCadFile(writeDxf(document).data).document;
    const lines = back.modelSpace()!.entities.filter((entity) => entity instanceof Line);
    expect(lines.map((line) => line.lineWeight)).toEqual([LineWeightType.W9, LineWeightType.ByLayer]);
  });

  it('gives a name a layer has a suffix, and registers the application id once', () => {
    const document = template();
    addStyleItems(document, [FLAG]);
    addStyleItems(document, [FLAG]);
    expect(document.layers.entries().map((layer: Layer) => layer.name)).toEqual(['0', 'Flag', 'Flag_2']);
    expect(document.appIds.entries().filter((app) => app.name === STYLE_APP)).toHaveLength(1);
  });

  describe('replaced by a new upload of the library (library update PRD D8)', () => {
    /** The document as the server has it: written, and read again. */
    const stored = (seeds: readonly StyleItemSeed[]): CadDocument => {
      const document = template();
      addStyleItems(document, seeds);
      return readCadFile(writeDxf(document).data).document;
    };
    const layerOf = (document: CadDocument, name: string): Layer => document.layers.get(name)!;
    const onLayer = (document: CadDocument, name: string) => document.modelSpace()!.entities.filter((entity) => entity.layer === layerOf(document, name));
    const circle = (name: string, radius: number): StyleItemSeed => ({
      ...FLAG,
      name,
      size: 'world',
      shapes: [hotspot(0, 0), { draft: { kind: 'circle', center: [0, 0], radius }, role: null }],
    });

    it('renews an item by its name and kind and keeps its layer and handle; the file\'s new items are added', () => {
      const document = stored([FLAG, FENCE]);
      const handle = layerOf(document, 'Flag').handle;
      const before = Math.max(...document.layers.entries().map((layer: Layer) => layer.handle));

      const done = replaceStyleItems(document, [circle('Flag', 3), circle('Pole', 1)], { remove: false });

      expect(done).toMatchObject({ renewed: 1, added: 1, kept: 1, removed: 0, unnamed: [], names: ['Flag', 'Pole'] });
      expect(layerOf(document, 'Flag').handle).toBe(handle);
      expect(readKeyValues(layerOf(document, 'Flag'), STYLE_APP).get('size')).toBe('world');
      const flag = onLayer(document, 'Flag');
      expect(flag).toHaveLength(2);
      expect(flag.filter((entity) => entity instanceof Circle).map((entity) => (entity as Circle).radius)).toEqual([3]);
      expect(onLayer(document, 'Fence')).toHaveLength(3);
      expect(layerOf(document, 'Pole').handle).toBeGreaterThan(before);
      const handles = document.modelSpace()!.entities.map((entity) => entity.handle);
      expect(new Set(handles).size).toBe(handles.length);
    });

    it('lets the items the file does not hold stay, or go with their shapes when asked; layer 0, a layer without a kind and other entities stay', () => {
      const keep = stored([FLAG, FENCE]);
      const scratch = new Layer('Scratch');
      scratch.handle = Number(keep.header.handleSeed);
      keep.header.handleSeed = scratch.handle + 1;
      keep.layers.add(scratch);
      const line = new Line();
      line.handle = Number(keep.header.handleSeed);
      keep.header.handleSeed = line.handle + 1;
      line.layer = scratch;
      line.owner = keep.modelSpace()!;
      keep.modelSpace()!.entities.push(line);
      const copy = readCadFile(writeDxf(keep).data).document;

      expect(replaceStyleItems(keep, [FLAG], { remove: false })).toMatchObject({ renewed: 1, kept: 1, removed: 0 });
      expect(keep.layers.get('Fence')).not.toBeNull();

      const handleOfFence = layerOf(copy, 'Fence').handle;
      expect(replaceStyleItems(copy, [FLAG], { remove: true })).toMatchObject({ renewed: 1, added: 0, kept: 0, removed: 1 });
      expect(copy.layers.entries().map((layer: Layer) => layer.name)).toEqual(['0', 'Flag', 'Scratch']);
      expect(copy.layers.get('Fence')).toBeNull();
      expect(onLayer(copy, 'Scratch')).toHaveLength(1);
      expect(copy.modelSpace()!.entities.some((entity) => entity.layer?.name === 'Fence')).toBe(false);
      // A removed handle is not given again.
      expect(layerOf(copy, 'Flag').handle).not.toBe(handleOfFence);
      replaceStyleItems(copy, [FLAG, FENCE], { remove: false });
      expect(layerOf(copy, 'Fence').handle).not.toBe(handleOfFence);
    });

    it('matches the kind too: an item of another kind with the name is not renewed, and the new one gets a number', () => {
      const document = stored([{ ...FENCE, name: 'Flag' }]);
      const handle = layerOf(document, 'Flag').handle;

      const done = replaceStyleItems(document, [FLAG], { remove: false });

      expect(done).toMatchObject({ renewed: 0, added: 1, kept: 1, names: ['Flag_2'] });
      expect(layerOf(document, 'Flag').handle).toBe(handle);
      expect(readKeyValues(layerOf(document, 'Flag'), STYLE_APP).get('kind')).toBe('lineStyle');
    });

    it('names a name the file holds twice as the first upload did, so the same file matches itself', () => {
      const seeds = [FLAG, { ...FLAG, name: 'Flag_2' }, FLAG];
      const document = stored(seeds);
      expect(document.layers.entries().map((layer: Layer) => layer.name)).toEqual(['0', 'Flag', 'Flag_2', 'Flag_3']);

      expect(replaceStyleItems(document, seeds, { remove: true })).toMatchObject({ renewed: 3, added: 0, kept: 0, removed: 0, unnamed: [], names: ['Flag', 'Flag_2', 'Flag_3'] });
    });

    it('names what cannot be named, and matches the rest the second time too', () => {
      const seeds = Array.from({ length: 100 }, () => ({ ...FLAG, name: 'X', shapes: [hotspot(0, 0)] }));
      const document = stored(seeds);
      expect(document.layers.count).toBe(100);

      expect(replaceStyleItems(document, seeds, { remove: false })).toMatchObject({ renewed: 99, added: 0, unnamed: ['X'] });
    });

    it('says what it would do before it writes anything', () => {
      const document = stored([FLAG, FENCE]);

      const plan = styleReplacement(document, [circle('Flag', 3), circle('Pole', 1)]);

      expect(plan).toEqual({ renewed: ['Flag'], added: ['Pole'], absent: [{ name: 'Fence', kind: 'lineStyle' }], unnamed: [] });
      expect(document.layers.entries().map((layer: Layer) => layer.name)).toEqual(['0', 'Flag', 'Fence']);
    });
  });

  it('groups seeds by their group, in order, those without one under the fallback', () => {
    const groups = seedsByGroup([FLAG, FENCE, { ...FENCE, name: 'Wall', group: undefined }, { ...FLAG, name: 'Pole' }], 'Library');
    expect([...groups].map(([group, seeds]) => [group, seeds.map((s) => s.name)])).toEqual([
      ['Signs', ['Flag', 'Pole']],
      ['Lines', ['Fence']],
      ['Library', ['Wall']],
    ]);
  });
});
