import { describe, expect, it } from 'vitest';
import { CadDocument, Layer, PartialDocument, applyOperations, layerAddCommand, layerNameFrom, toRecords, type Command, type RecordObject } from './index';

// A layer added to the head (D13): the command, its refusals, and the document that sees the layer table it replaces.

function drawing(): CadDocument {
  const document = new CadDocument();
  const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
  tables.forEach((table, i) => (table.handle = 1 + i));
  const zero = new Layer('0');
  zero.handle = 0x10;
  zero.flags = 1 | 4 | 64;
  zero.isOn = false;
  document.layers.add(zero);
  document.header.handleSeed = 0x100;
  return document;
}

const added = (records: Map<string, RecordObject>, name: string): Command | { refused: string } =>
  layerAddCommand('-LAYER', name, ['3', records.get('3')!], records.get('10')!, 0x80);

describe('the command that adds a layer (D13)', () => {
  it('makes a layer from layer 0, owned by the table, on and neither frozen nor locked', () => {
    const records = toRecords(drawing()).records;
    const command = added(records, 'Survey') as Command;
    const layer = command.operations.find((operation) => operation.op === 'put' && operation.handle === '80');
    expect(layer).toMatchObject({ record: { $t: 'Layer', name: 'Survey', owner: { $h: '3' }, isOn: true, flags: 64 } });
    expect(JSON.stringify(command.operations)).toContain('"SURVEY"');
  });

  it('takes a name from elsewhere as far as a layer can have it', () => {
    const records = toRecords(drawing()).records;
    expect(layerNameFrom(' TOPO/wall: 1 ')).toBe('TOPO_wall_ 1');
    expect(added(records, layerNameFrom(`${'x'.repeat(300)}*`))).not.toHaveProperty('refused');
  });

  it('is refused for an empty name, an invalid one and a duplicate', () => {
    const records = toRecords(drawing()).records;
    expect(added(records, '   ')).toEqual({ refused: 'empty' });
    expect(added(records, '')).toEqual({ refused: 'empty' });
    for (const bad of ['a<b', 'a>b', 'a/b', 'a\\b', 'a"b', 'a:b', 'a;b', 'a?b', 'a*b', 'a|b', 'a,b', 'a=b', 'a`b', 'x'.repeat(256)]) {
      expect(added(records, bad)).toEqual({ refused: 'invalid' });
    }
    expect(added(records, 'x'.repeat(255))).not.toHaveProperty('refused');
    expect(added(records, '0')).toEqual({ refused: 'duplicate' });
    expect(added(records, 'Layer')).not.toHaveProperty('refused');
  });

  it('is refused for a name that differs from a layer\'s in case only', () => {
    const records = toRecords(drawing()).records;
    const command = added(records, 'Survey') as Command;
    const put = new Map(records);
    for (const operation of command.operations) if (operation.op === 'put') put.set(operation.handle, operation.record);
    expect(layerAddCommand('-LAYER', 'SURVEY', ['3', put.get('3')!], records.get('10')!, 0x81)).toEqual({ refused: 'duplicate' });
  });
});

describe('a partial document whose layer table is put again', () => {
  it('finds the new layer, and loses it again on the inverses', () => {
    const source = toRecords(drawing());
    const partial = PartialDocument.open(source);
    const before = partial.document.layers;
    const command = added(source.records, 'Survey') as Command;
    applyOperations(partial, command.operations);
    expect(partial.document.layers).not.toBe(before);
    const layer = partial.document.layers.get('survey');
    expect(layer).toBeInstanceOf(Layer);
    expect(layer!.owner).toBe(partial.document.layers);
    expect(partial.document.layers.at(0).owner).toBe(partial.document.layers);
    expect(partial.document.layers.entries().map((entry) => entry.name)).toEqual(['0', 'Survey']);
    applyOperations(partial, command.inverses);
    expect(partial.document.layers.get('Survey')).toBeNull();
    expect(partial.document.layers.entries().map((entry) => entry.name)).toEqual(['0']);
  });
});
