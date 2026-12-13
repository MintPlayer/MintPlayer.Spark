import { BlockRecord, blockModelSpaceName, CadDictionary, CadDocument, Hatch, Layer, Line, LineWeightType, readCadFile, readKeyValues, STYLE_APP, writeDxf } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import type { StyleItemSeed } from './style-files';
import { addStyleItems, seedsByGroup } from './style-document';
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

  it('groups seeds by their group, in order, those without one under the fallback', () => {
    const groups = seedsByGroup([FLAG, FENCE, { ...FENCE, name: 'Wall', group: undefined }, { ...FLAG, name: 'Pole' }], 'Library');
    expect([...groups].map(([group, seeds]) => [group, seeds.map((s) => s.name)])).toEqual([
      ['Signs', ['Flag', 'Pole']],
      ['Lines', ['Fence']],
      ['Library', ['Wall']],
    ]);
  });
});
