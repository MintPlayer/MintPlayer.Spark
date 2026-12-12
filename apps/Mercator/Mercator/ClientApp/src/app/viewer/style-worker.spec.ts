import { appIdNamesOf, withRecordKeyValues, STYLE_APP, type RecordObject } from '@mintplayer/mercator-cad';
import { styleItems, type StyleDrawingData } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { appIdHandlesOf, settingsOf, styleLayersOf, styleRowOf } from './style-worker';

/** Styles PRD D23, M3: the worker's pure side of a style drawing. */
const TABLE: RecordObject = { $t: 'AppIdTable', byName: { $m: [['ACAD', 0], [STYLE_APP, 1]] }, items: [{ $h: '2A' }, { $h: '64' }] };
const APP_IDS = new Map([['64', STYLE_APP]]);

const layer = (name: string, pairs: Record<string, string | boolean>): RecordObject => withRecordKeyValues({ $t: 'Layer', name }, STYLE_APP, pairs, APP_IDS);

describe('appIdHandlesOf', () => {
  it('names each handle of the table by its entry', () => {
    expect(appIdHandlesOf(TABLE)).toEqual(new Map([['2A', 'ACAD'], ['64', STYLE_APP]]));
    expect(appIdHandlesOf(undefined).size).toBe(0);
  });
});

describe('a layer record as an item', () => {
  const appIds = appIdHandlesOf(TABLE);

  it('reads its settings, with the defaults for what it leaves out', () => {
    expect(settingsOf(layer('Tree', { kind: 'symbol', size: 'print', display: 'fixed', rotatable: true, north: false }), appIds)).toEqual({
      kind: 'symbol',
      size: 'print',
      display: 'fixed',
      rotatable: true,
      north: false,
    });
    expect(settingsOf(layer('Wall', { kind: 'lineStyle' }), appIds)).toMatchObject({ size: 'world', display: 'printed' });
  });

  it('is no item without a known kind', () => {
    expect(settingsOf(layer('Scratch', {}), appIds)).toBeNull();
    expect(settingsOf(layer('Odd', { kind: 'bogus' }), appIds)).toBeNull();
  });

  it('lists the head layers with their pairs', () => {
    const layers = styleLayersOf(new Map([['27', { $t: 'Layer', name: '0' }], ['30', layer('Tree', { kind: 'symbol' })], ['1', { $t: 'LayerTable' }]]), appIds);
    expect(layers.map((l) => [l.handle, l.name, l.settings.get('kind') ?? null])).toEqual([['27', '0', null], ['30', 'Tree', 'symbol']]);
  });
});

describe('the Styles panel rows', () => {
  const data: StyleDrawingData = {
    id: 'd',
    name: 'Survey',
    version: 'v1',
    layers: [{ handle: '30', name: 'Tree', settings: new Map([['kind', 'symbol']]) }],
    shapes: [
      { handle: '5', layer: '30', draft: { kind: 'circle', center: [2, 2], radius: 1 }, role: null, byLayer: { color: true, lineType: true, lineWeight: true } },
    ],
  };

  it('gives an item without a hotspot its reason, translated by key, and its extent', () => {
    const row = styleRowOf(styleItems(data)[0]);
    expect(row).toMatchObject({ key: 'Survey$Tree', invalid: 'styleItem.reason.noHotspot', shapes: 1, hotspots: 0, box: [1, 1, 3, 3] });
  });

  it('is valid with one hotspot', () => {
    const withHotspot: StyleDrawingData = {
      ...data,
      shapes: [...data.shapes, { handle: '6', layer: '30', draft: { kind: 'point', at: [2, 2] }, role: 'hotspot', byLayer: { color: true, lineType: true, lineWeight: true } }],
    };
    expect(styleRowOf(styleItems(withHotspot)[0]).invalid).toBeNull();
  });
});
