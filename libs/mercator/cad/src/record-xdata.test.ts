import { describe, expect, it } from 'vitest';
import {
  CadDocument,
  Layer,
  LAYER_APP,
  STYLE_APP,
  fromRecords,
  readKeyValues,
  recordKeyValues,
  toRecords,
  withRecordKeyValues,
  writeKeyValues,
  type CadRecords,
  type RecordObject,
} from './index';

// Mercator's xdata (mercator-xdata.ts) on a stored record, for the commands that edit records without decoding them.

const layerRecords = (build: (layer: Layer) => void): CadRecords => {
  const document = new CadDocument();
  const layer = new Layer('A');
  layer.handle = 5;
  build(layer);
  document.layers.add(layer);
  document.layers.handle = 4;
  return toRecords(document);
};

const layerRecord = (build: (layer: Layer) => void): RecordObject => layerRecords(build).records.get('5')!;

describe('Mercator xdata on a record', () => {
  it('reads the pairs the decoded object would hold', () => {
    const record = layerRecord((layer) => writeKeyValues(layer, LAYER_APP, { noSnap: true, n: 2.5, s: 'x' }));
    expect([...recordKeyValues(record, LAYER_APP)]).toEqual([
      ['noSnap', true],
      ['n', 2.5],
      ['s', 'x'],
    ]);
  });

  it('reads nothing from a record without the group', () => {
    expect(recordKeyValues(layerRecord(() => {}), LAYER_APP).size).toBe(0);
  });

  it('reads a group whose application id is a reference, through the table of names', () => {
    const record: RecordObject = {
      $t: 'Layer',
      extendedData: [{ $t: 'ExtendedData', appId: { $h: '9' }, records: [{ $o: { tag: 'ExtendedDataString', value: 'kind' } }, { $o: { tag: 'ExtendedDataString', value: 'symbol' } }] }],
    };
    expect(recordKeyValues(record, STYLE_APP).size).toBe(0);
    expect([...recordKeyValues(record, STYLE_APP, new Map([['9', STYLE_APP]]))]).toEqual([['kind', 'symbol']]);
  });

  it('writes a group that decodes to the same pairs, and keeps other applications\' groups', () => {
    const stored = layerRecords((layer) => writeKeyValues(layer, STYLE_APP, { kind: 'pattern' }));
    stored.records.set('5', withRecordKeyValues(stored.records.get('5')!, LAYER_APP, { noSnap: true }));
    const layer = fromRecords(stored).layers.get('A')!;
    expect([...readKeyValues(layer, LAYER_APP)]).toEqual([['noSnap', true]]);
    expect([...readKeyValues(layer, STYLE_APP)]).toEqual([['kind', 'pattern']]);
  });

  it('does not change the record it is given, and takes the group away with no pairs', () => {
    const record = layerRecord((layer) => writeKeyValues(layer, LAYER_APP, { noSnap: true }));
    const before = JSON.stringify(record);
    const cleared = withRecordKeyValues(record, LAYER_APP, {});
    expect(JSON.stringify(record)).toBe(before);
    expect(cleared['extendedData']).toBeUndefined();
  });
});
