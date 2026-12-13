import { describe, expect, it } from 'vitest';
import { blocksInCreationOrder, buildClipboardPayload, headTargetsOf, missingHeads, shapeRemapper, skipUnsupported, withoutPlacement, type ClipboardShape, type HeadTargets } from './clipboard';
import type { Command, Operation } from './edits';
import type { RecordObject } from './records';
import { layerCopyCommand, lineTypeAddCommand, textStyleAddCommand } from './table-add';

// The shape clipboard's payload and the table-add commands, over plain records (no drawing): no generated code is needed.

const heads = new Map<string, RecordObject>([
  ['10', { $t: 'Layer', name: 'Survey', color: { $o: { index: 3 } }, lineWeight: 50, lineType: { $h: '20' }, material: { $h: '99' }, flags: 1 | 4 | 16, owner: { $h: '3' } }],
  ['11', { $t: 'Layer', name: '0', owner: { $h: '3' } }],
  ['20', { $t: 'LineType', name: 'Dashed', segments: [{ $t: 'LineTypeSegment', style: { $h: '30' } }], owner: { $h: '4' } }],
  ['30', { $t: 'TextStyle', name: 'Standard', filename: 'txt.shx', owner: { $h: '5' } }],
  ['40', { $t: 'BlockRecord', name: 'Tree' }],
  ['41', { $t: 'BlockRecord', name: '*Model_Space' }],
  ['50', { $t: 'DimensionStyle', name: 'ISO-25' }],
]);

const line: ClipboardShape = [['A0', { $t: 'Line', $k: 7, $d: [1, 'B0'], layer: { $h: '10' }, lineType: { $h: '20' }, owner: { $h: '41' }, start: { x: 1, y: 2 } }]];
const text: ClipboardShape = [
  ['A1', { $t: 'TextEntity', layer: { $h: '11' }, style: { $h: '30' }, owner: { $h: '41' } }],
  ['A2', { $t: 'XRecord', owner: { $h: 'A1' } }],
];
const insert: ClipboardShape = [['A3', { $t: 'Insert', layer: { $h: '11' }, block: { $h: '40' }, owner: { $h: '41' } }]];
const image: ClipboardShape = [['A4', { $t: 'RasterImage', layer: { $h: '11' } }]];
const underlay: ClipboardShape = [['A5', { $t: 'PdfUnderlay', layer: { $h: '11' } }]];
const dimension: ClipboardShape = [['A6', { $t: 'DimensionLinear', layer: { $h: '11' }, style: { $h: '50' } }]];

const payload = () => buildClipboardPayload('c1', { drawingKey: 'd1', crs: 'EPSG:31370' }, { min: [0, 0], max: [5, 5] }, [line, text, insert, image, underlay, dimension], heads);

describe('the clipboard payload', () => {
  it('holds the shapes and the head rows they refer to, by name, with the rows those refer to', () => {
    const p = payload();
    expect(p).toMatchObject({ version: 2, id: 'c1', count: 6, source: { drawingKey: 'd1', crs: 'EPSG:31370' }, extents: { min: [0, 0], max: [5, 5] } });
    expect(p.heads.layers.map((row) => row.name).sort()).toEqual(['0', 'Survey']);
    expect(p.heads.lineTypes.map((row) => row.name)).toEqual(['Dashed']);
    expect(p.heads.textStyles.map((row) => row.name)).toEqual(['Standard']);
    expect(p.heads.dimStyles.map((row) => row.name)).toEqual(['ISO-25']);
    expect(p.heads.blocks).toEqual([{ handle: '40', name: 'Tree', base: [0, 0], entities: null }]);
    expect(p.heads.layers.find((row) => row.name === 'Survey')!.record).toBe(heads.get('10'));
  });

  it('survives a JSON round trip unchanged, and keeps the place and sorter as stored', () => {
    const p = payload();
    expect(JSON.parse(JSON.stringify(p))).toEqual(p);
    expect(p.shapes[0][0][1]['$k']).toBe(7);
    const bare = withoutPlacement(p.shapes[0]);
    expect(bare[0][1]).not.toHaveProperty('$k');
    expect(bare[0][1]).not.toHaveProperty('$d');
    expect(p.shapes[0][0][1]['$d']).toEqual([1, 'B0']);
  });

  it('lists what the target lacks, ignoring case', () => {
    const missing = missingHeads(payload().heads, { layers: ['0', 'SURVEY'], lineTypes: [], textStyles: ['standard'], dimStyles: ['iso-25'], blocks: ['tree'], appIds: [] });
    expect(missing.layers).toEqual([]);
    expect(missing.lineTypes.map((row) => row.name)).toEqual(['Dashed']);
    expect(missing.textStyles).toEqual([]);
    expect(missing.dimStyles).toEqual([]);
    expect(missing.blocks).toEqual([]);
    const none = missingHeads(payload().heads, { layers: ['0'], lineTypes: [], textStyles: [], dimStyles: [], blocks: [], appIds: [] });
    expect(none.layers.map((row) => row.name)).toEqual(['Survey']);
    expect(none.blocks).toEqual([{ handle: '40', name: 'Tree', base: [0, 0], entities: null }]);
  });

  it('carries the application id an extended data group names, which a file refers to by handle (S7)', () => {
    // The corpus DWG's import failed with "Record 1B45A is referred to, but missing": its xdata named the file's APPID record.
    const withApp = new Map<string, RecordObject>([...heads, ['60', { $t: 'AppId', name: 'Survey_App', owner: { $h: '6' } }]]);
    const tagged: ClipboardShape = [['A7', { $t: 'Line', layer: { $h: '11' }, owner: { $h: '41' }, extendedData: [{ $t: 'ExtendedData', appId: { $h: '60' }, records: [] }] }]];
    const p = buildClipboardPayload('c3', { drawingKey: 'd1', crs: '' }, null, [tagged], withApp);
    expect(p.heads.appIds.map((row) => [row.handle, row.name])).toEqual([['60', 'Survey_App']]);
    expect(missingHeads(p.heads, { layers: ['0'], lineTypes: [], textStyles: [], dimStyles: [], blocks: [], appIds: ['ACAD'] }).appIds.map((row) => row.name)).toEqual(['Survey_App']);
    expect(missingHeads(p.heads, { layers: ['0'], lineTypes: [], textStyles: [], dimStyles: [], blocks: [], appIds: ['SURVEY_APP'] }).appIds).toEqual([]);
    const value = remapped(tagged[0][1], targets({ layers: [['0', '11']], appIds: [['SURVEY_APP', '9A']] }), p.heads);
    expect((value['extendedData'] as RecordObject[])[0]['appId']).toEqual({ $h: '9A' });
  });

  it('drops the reactors that point outside the shape and keeps the ones inside it (S7)', () => {
    // The same DWG's next failure: an insert's reactor named a proxy object of the file, which the copy has no use for.
    const watched: ClipboardShape = [
      ['A8', { $t: 'Insert', layer: { $h: '11' }, block: { $h: '40' }, owner: { $h: '41' }, reactors: [{ $h: 'D5141558' }, { $h: 'A9' }] }],
      ['A9', { $t: 'CadDictionary', owner: { $h: 'A8' }, reactors: [{ $h: 'A8' }] }],
    ];
    const p = buildClipboardPayload('c4', { drawingKey: 'd1', crs: '' }, null, [watched, line], heads);
    expect(p.shapes[0][0][1]['reactors']).toEqual([{ $h: 'A9' }]);
    expect(p.shapes[0][1][1]).toBe(watched[1][1]);
    expect(p.shapes[1][0][1]).toBe(line[0][1]);
    expect(watched[0][1]['reactors']).toHaveLength(2);
  });
});

const targets = (over: Partial<Record<keyof HeadTargets, [string, string][]>> = {}): HeadTargets => ({
  layers: headTargetsOf(over.layers ?? []),
  lineTypes: headTargetsOf(over.lineTypes ?? []),
  textStyles: headTargetsOf(over.textStyles ?? []),
  dimStyles: headTargetsOf(over.dimStyles ?? []),
  blocks: headTargetsOf(over.blocks ?? []),
  appIds: headTargetsOf(over.appIds ?? []),
});

/** One record as the target takes it, on its own. */
const remapped = (record: RecordObject, to: HeadTargets, from = payload().heads): RecordObject => shapeRemapper(from, to, (handle) => `~${handle}`)([['B6', record]])[0][1];

describe('remapping head references by name (D31)', () => {
  it('maps a layer the target has under another case, and keeps $t', () => {
    const record: RecordObject = { ...line[0][1], layer: { $h: '10', $t: 'Layer' } };
    const value = remapped(record, targets({ layers: [['SURVEY', '7F']], lineTypes: [['DASHED', '70']] }));
    expect(value['layer']).toEqual({ $h: '7F', $t: 'Layer' });
    expect(value['lineType']).toEqual({ $h: '70' });
    expect(line[0][1]['layer']).toEqual({ $h: '10' });
  });

  it('removes a reference to a missing layer', () => {
    const value = remapped(line[0][1], targets({ lineTypes: [['Dashed', '70']] }));
    expect(value).not.toHaveProperty('layer');
    expect(value['lineType']).toEqual({ $h: '70' });
  });

  it('maps a linetype inside a layer record and a text style inside a linetype segment', () => {
    const p = payload();
    const t = targets({ lineTypes: [['dashed', '71']], textStyles: [['STANDARD', '72']] });
    const layer = remapped(p.heads.layers.find((row) => row.name === 'Survey')!.record, t);
    expect(layer['lineType']).toEqual({ $h: '71' });
    const lineType = remapped(p.heads.lineTypes[0].record, t) as unknown as { segments: { style: unknown }[] };
    expect(lineType.segments[0].style).toEqual({ $h: '72' });
  });

  it('turns an array item that cannot be mapped into null, and leaves out one that is no head row', () => {
    expect(remapped({ $t: 'X', styles: [{ $h: '30' }, { $h: 'ZZ' }] }, targets())['styles']).toEqual([null]);
  });
});

describe('taking a shape to another drawing (S7, surveying PRD S2)', () => {
  it('drops every reference out of the shape that is no head row, the owner too', () => {
    const record: RecordObject = { $t: 'Leader', layer: { $h: '10' }, owner: { $h: '41' }, annotation: { $h: 'C1', $t: 'MText' }, reactors: [{ $h: 'C2' }, { $h: 'B7' }], dictionary: { $h: 'B7' } };
    const shape: ClipboardShape = [['B6', record], ['B7', { $t: 'CadDictionary', owner: { $h: 'B6' } }]];
    const remap = shapeRemapper(payload().heads, targets({ layers: [['Survey', '7F']] }), (handle) => `~${handle}`);
    expect(remap(shape)).toEqual([
      ['~B6', { $t: 'Leader', layer: { $h: '7F' }, reactors: [{ $h: '~B7' }], dictionary: { $h: '~B7' } }],
      ['~B7', { $t: 'CadDictionary', owner: { $h: '~B6' } }],
    ]);
    expect(record['owner']).toEqual({ $h: '41' });
  });

  it("keeps the two drawings' handles apart: the target's block has the handle of one of the shape's own records", () => {
    // An imported point failed on this: its block reference, led to the target's block 34, found the insert's own SEQEND 34.
    const point: ClipboardShape = [
      ['32', { $t: 'Insert', layer: { $h: '11' }, block: { $h: '40' }, attributes: [{ $h: '33' }], seqend: { $h: '34' } }],
      ['33', { $t: 'AttributeEntity', layer: { $h: '11' }, owner: { $h: '32' } }],
      ['34', { $t: 'Seqend', layer: { $h: '11' }, owner: { $h: '32' } }],
    ];
    const handles = new Map([['32', '9A'], ['33', '9B'], ['34', '9C']]);
    const p = buildClipboardPayload('c5', { drawingKey: 'd1', crs: '' }, null, [point], heads);
    const [[key, insert], [, attribute], [seqend]] = shapeRemapper(p.heads, targets({ layers: [['0', '33']], blocks: [['TREE', '34']] }), (handle) => handles.get(handle)!)(point);
    expect([key, seqend]).toEqual(['9A', '9C']);
    expect(insert).toEqual({ $t: 'Insert', layer: { $h: '33' }, block: { $h: '34' }, attributes: [{ $h: '9B' }], seqend: { $h: '9C' } });
    expect(attribute).toEqual({ $t: 'AttributeEntity', layer: { $h: '33' }, owner: { $h: '9A' } });
  });
});

describe('what a paste leaves out (D32)', () => {
  it('skips images, underlays and inserts of a block the target lacks, counted by type', () => {
    const p = payload();
    const dropped = skipUnsupported(p, ['Model', 'other']);
    expect(dropped.shapes).toEqual([line, text, dimension]);
    expect(dropped.skipped).toEqual([
      { typeName: 'Insert', n: 1 },
      { typeName: 'RasterImage', n: 1 },
      { typeName: 'PdfUnderlay', n: 1 },
    ]);
  });

  it('keeps an insert whose block the target has under another case, and counts repeats', () => {
    const p = buildClipboardPayload('c2', { drawingKey: 'd', crs: '' }, null, [insert, insert, image, image, image], heads);
    const kept = skipUnsupported(p, ['TREE']);
    expect(kept.shapes).toEqual([insert, insert]);
    expect(kept.skipped).toEqual([{ typeName: 'RasterImage', n: 3 }]);
  });

  // A cut erases the shapes the payload kept. The payload's records are copies (a reactor outside the shape leaves), so
  // the worker finds them by their place, not by the records it was given.
  it('says where each kept shape was among the ones given', () => {
    const p = buildClipboardPayload('c3', { drawingKey: 'd', crs: '' }, null, [image, insert, image, insert], heads);
    expect(skipUnsupported(p, ['TREE']).places).toEqual([1, 3]);
    expect(skipUnsupported(p, []).places).toEqual([]);
  });
});

// The table's record as a drawing stores it, and a stand-in for the edit layer: the operations applied to a map of records.
const table = (): [string, RecordObject] => ['3', { $t: 'Table', byName: { $m: [['0', 0]] }, items: [{ $h: '11' }] }];
const apply = (records: Map<string, RecordObject>, operations: readonly Operation[]): void => {
  for (const operation of operations) {
    if (operation.op === 'put') records.set(operation.handle, operation.record);
    else if (operation.op === 'remove') records.delete(operation.handle);
  }
};

describe('block definitions travel (D45)', () => {
  // Tree holds a line on layer Survey and an insert of Branch, which holds a line on layer 0.
  const withBlocks = new Map(heads);
  withBlocks.set('42', { $t: 'BlockRecord', name: 'Branch' });
  const treeLine: ClipboardShape = [['T0', { $t: 'Line', layer: { $h: '10' }, owner: { $h: '40' } }]];
  const treeInsert: ClipboardShape = [['T1', { $t: 'Insert', layer: { $h: '11' }, block: { $h: '42' }, owner: { $h: '40' } }]];
  const branchLine: ClipboardShape = [['B0', { $t: 'Line', layer: { $h: '11' }, owner: { $h: '42' } }]];
  const definitions: Record<string, { base: [number, number]; entities: ClipboardShape[] }> = {
    '40': { base: [1, 2], entities: [treeLine, treeInsert] },
    '42': { base: [0, 0], entities: [branchLine] },
  };
  const build = () => buildClipboardPayload('c2', { drawingKey: 'd1', crs: 'x' }, null, [insert], withBlocks, (handle) => definitions[handle]);

  it('holds the definition, its base point, the nested block, and the rows the definition\'s entities name', () => {
    const p = build();
    const tree = p.heads.blocks.find((block) => block.name === 'Tree')!;
    expect(tree.base).toEqual([1, 2]);
    expect(tree.entities).toEqual([treeLine, treeInsert]);
    expect(p.heads.blocks.map((block) => block.name).sort()).toEqual(['Branch', 'Tree']);
    expect(p.heads.layers.map((row) => row.name).sort()).toEqual(['0', 'Survey']);
    expect(JSON.parse(JSON.stringify(p))).toEqual(p);
  });

  it('keeps an insert of a block the target lacks when the payload holds the definition, and skips it otherwise', () => {
    expect(skipUnsupported(build(), []).shapes).toHaveLength(1);
    expect(skipUnsupported(payload(), []).shapes.map((shape) => shape[0][1].$t)).toEqual(['Line', 'TextEntity', 'DimensionLinear']);
  });

  it('orders the blocks to create with a nested block before the block that inserts it', () => {
    const p = build();
    expect(blocksInCreationOrder(p.heads.blocks).map((block) => block.name)).toEqual(['Branch', 'Tree']);
    expect(blocksInCreationOrder(payload().heads.blocks)).toEqual([]);
  });
});

describe('the table-add commands', () => {
  const survey = heads.get('10')!;
  const checkUndo = (command: Command, before: Map<string, RecordObject>) => {
    const records = new Map(before);
    apply(records, command.operations);
    expect(records.size).toBe(before.size + 1);
    apply(records, command.inverses);
    expect(records).toEqual(before);
  };

  it('copies a source layer: colour and lineweight kept, linetype by the target\'s handle, not frozen or locked', () => {
    const t = table();
    const command = layerCopyCommand('Paste', t, survey, '71', 0x80) as Command;
    const put = command.operations.find((operation) => operation.op === 'put' && operation.handle === '80');
    expect(put).toMatchObject({ record: { $t: 'Layer', name: 'Survey', color: { $o: { index: 3 } }, lineWeight: 50, lineType: { $h: '71' }, owner: { $h: '3' }, flags: 16 } });
    expect((put as { record: RecordObject }).record).not.toHaveProperty('material');
    expect(command.operations[0]).toMatchObject({ op: 'put', handle: '3', record: { items: [{ $h: '11' }, { $h: '80' }], byName: { $m: [['0', 0], ['SURVEY', 1]] } } });
    checkUndo(command, new Map([t, ['11', heads.get('11')!]]));
  });

  it('drops the linetype of a layer copy when the target has none to give', () => {
    const command = layerCopyCommand('Paste', table(), survey, null, 0x81) as Command;
    expect(command.operations[1]).toMatchObject({ handle: '81' });
    expect((command.operations[1] as { record: RecordObject }).record).not.toHaveProperty('lineType');
  });

  it('refuses a layer copy whose name the table has, in another case', () => {
    expect(layerCopyCommand('Paste', table(), { $t: 'Layer', name: '0' }, null, 0x82)).toEqual({ refused: 'duplicate' });
    const t = table();
    expect(layerCopyCommand('Paste', ['3', { ...t[1], byName: { $m: [['SURVEY', 0]] } }], survey, null, 0x82)).toEqual({ refused: 'duplicate' });
  });

  it('adds a linetype and a text style as one put pair with its inverse pair', () => {
    for (const [add, source] of [[lineTypeAddCommand, heads.get('20')!], [textStyleAddCommand, heads.get('30')!]] as const) {
      const t = table();
      const withForeign = { ...source, xDictionary: { $h: '9' }, reactors: [{ $h: '9' }], extendedData: [] };
      const command = add('Paste', t, withForeign, 0x90) as Command;
      expect(command.operations).toHaveLength(2);
      expect(command.inverses).toEqual([{ op: 'remove', handle: '90' }, { op: 'put', handle: '3', record: t[1] }]);
      const record = (command.operations[1] as { record: RecordObject }).record;
      expect(record).toMatchObject({ name: source['name'], owner: { $h: '3' } });
      expect(record).not.toHaveProperty('xDictionary');
      expect(record).not.toHaveProperty('reactors');
      expect(record).not.toHaveProperty('extendedData');
      checkUndo(command, new Map([t]));
    }
  });

  it('refuses a nameless record', () => {
    expect(textStyleAddCommand('Paste', table(), { $t: 'TextStyle' }, 1)).toEqual({ refused: 'empty' });
  });
});
