import { BlockRecord, Hatch, recordKeyValues, appIdNamesOf, STYLE_APP, type RecordObject } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { importStyleFile } from './style-files';
import { styleItemCommand, styleSettingsPairs, type StyleItemHost, type StyleLayerSettings } from './style-item-command';

// A style drawing's item layer as one command (styles PRD D5, M3, M14).

const SETTINGS: StyleLayerSettings = { kind: 'symbol', size: 'print', display: 'printedMin', rotatable: true, north: false };

function host(next = 100): StyleItemHost {
  let n = next;
  return {
    layersTable: ['1', { $t: 'LayerTable', byName: { $m: [['0', 0]] }, items: [{ $h: '27' }] }],
    template: { $t: 'Layer', name: '0', flags: 0, isOn: true },
    appIdTable: ['3', { $t: 'AppIdTable', byName: { $m: [['ACAD', 0]] }, items: [{ $h: '2A' }] }],
    appIds: new Map([['2A', 'ACAD']]),
    take: () => n++,
  };
}

const owner = (): BlockRecord => {
  const record = new BlockRecord('*Model_Space');
  record.handle = 0x17;
  return record;
};

describe('the layer of a style drawing item', () => {
  it('writes the pairs in the starter order, and rotatable and north for a symbol only', () => {
    expect(Object.keys(styleSettingsPairs(SETTINGS))).toEqual(['kind', 'size', 'display', 'rotatable', 'north']);
    expect(styleSettingsPairs({ ...SETTINGS, kind: 'pattern' })).toMatchObject({ rotatable: false, north: false });
  });

  it('is one command: the application id, the layer with its pairs, and the table; undo takes all back', () => {
    const made = styleItemCommand('-LAYER', 'Tree', SETTINGS, host());
    if ('refused' in made) throw new Error('refused');
    const puts = made.operations.filter((o) => o.op === 'put');
    const appId = puts.find((o) => o.op === 'put' && o.record.$t === 'AppId');
    expect(appId).toBeDefined();
    const layer = puts.find((o) => o.op === 'put' && o.handle === made.layerHandle);
    const appIds = appIdNamesOf([[ (appId as { handle: string }).handle, (appId as { record: RecordObject }).record ]]);
    expect(recordKeyValues((layer as { record: RecordObject }).record, STYLE_APP, appIds).get('display')).toBe('printedMin');
    expect(recordKeyValues((layer as { record: RecordObject }).record, STYLE_APP, appIds).get('rotatable')).toBe(true);
    expect(made.inverses.filter((o) => o.op === 'remove').map((o) => o.handle).sort()).toEqual([(appId as { handle: string }).handle, made.layerHandle].sort());
  });

  it('does not register the application id twice', () => {
    const h = host();
    const again: StyleItemHost = { ...h, appIdTable: ['3', { $t: 'AppIdTable', byName: { $m: [['ACAD', 0], [STYLE_APP, 1]] }, items: [] }] };
    const made = styleItemCommand('-LAYER', 'Tree', SETTINGS, again);
    if ('refused' in made) throw new Error('refused');
    expect(made.operations.some((o) => o.op === 'put' && o.record.$t === 'AppId')).toBe(false);
  });

  it('refuses a name a layer has, or none', () => {
    expect(styleItemCommand('-LAYER', '0', SETTINGS, host())).toEqual({ refused: 'duplicate' });
    expect(styleItemCommand('-LAYER', ' ', SETTINGS, host())).toEqual({ refused: 'empty' });
  });

  it('puts an imported item\'s shapes on its layer, the hotspots with their role', () => {
    const seed = importStyleFile('*WALL,Wall\nA,2,-1\n', 'lin').seeds[0];
    const made = styleItemCommand('importLin', seed.name, { kind: 'lineStyle', size: 'world', display: 'printed', rotatable: false, north: false }, host(), seed.shapes, owner());
    if ('refused' in made) throw new Error('refused');
    const entities = made.operations.filter((o) => o.op === 'put' && o.record.$t !== 'Layer' && o.record.$t !== 'AppId' && o.handle !== '1' && o.handle !== '3');
    expect(entities).toHaveLength(seed.shapes.length);
    const appIds = new Map([['2A', 'ACAD'], ['64', STYLE_APP]]);
    const roles = entities.map((o) => recordKeyValues((o as { record: RecordObject }).record, STYLE_APP, appIds).get('role') ?? null);
    expect(roles.filter((r) => r === 'hotspot')).toHaveLength(2);
  });

  it("makes a seed's fill a solid HATCH and gives a shape its own colour (an imported Pythagoras symbol, S11)", () => {
    const shapes = [
      { draft: { kind: 'point', at: [0, 0] }, role: 'hotspot' },
      { draft: { kind: 'fill', rings: [[[0, 0], [1, 0], [1, 1]]] }, role: null, color: 0xff0000 },
      { draft: { kind: 'line', from: [0, 0], to: [1, 1] }, role: null },
    ] as const;
    const made = styleItemCommand('importLib', 'Flag', SETTINGS, host(), shapes, owner());
    if ('refused' in made) throw new Error('refused');
    const [, hatch, line] = made.entities;
    expect(hatch).toBeInstanceOf(Hatch);
    expect(hatch.color.isTrueColor).toBe(true);
    expect([hatch.color.r, hatch.color.g, hatch.color.b]).toEqual([255, 0, 0]);
    expect(line.color.isByLayer).toBe(true);
  });
});
