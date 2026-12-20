import { describe, expect, it } from 'vitest';
import { isSharedList, mergedList, overtake, rebasedLists, type Operation, type RecordObject } from './index';

// Two tabs at work on one drawing add to the same tables and dictionaries, and each writes the whole list
// (docs/mercator_multi_board_PRD.md §8.2 item 4).

/** A table of these entries, each a handle and its name. */
const table = (...entries: [handle: string, name: string][]): RecordObject => ({
  $t: 'Table',
  items: entries.map(([handle]) => ({ $h: handle })),
  byName: { $m: entries.map(([, name], at) => [name.toUpperCase(), at]) as never },
});
const dictionary = (...entries: [name: string, handle: string][]): RecordObject => ({
  $t: 'CadDictionary',
  ...(entries.length === 0 ? {} : { byName: { $m: entries.map(([name, handle]) => [name, { $h: handle }]) as never } }),
});
type RecordOperation = Exclude<Operation, { op: 'header' }>;
const put = (handle: string, record: RecordObject): RecordOperation => ({ op: 'put', handle, record });
const remove = (handle: string): RecordOperation => ({ op: 'remove', handle });
const named = (name: string, more: object = {}): RecordObject => ({ $t: 'Layer', name, ...more });

const LAYERS = '3';
const before = table(['10', '0'], ['11', 'Walls']);
const served = (handle: string): RecordObject | undefined => (handle === LAYERS ? before : undefined);
const recordOf = (operations: readonly Operation[], handle: string): RecordObject | undefined => {
  const last = operations.filter((operation) => operation.op !== 'header' && operation.handle === handle).at(-1);
  return last?.op === 'put' ? last.record : undefined;
};

describe('a list that two tabs changed', () => {
  it('is a table or a dictionary, and nothing else', () => {
    expect([table(), dictionary(), { $t: 'CadDictionaryWithDefault' }].every(isSharedList)).toBe(true);
    expect(isSharedList(named('Walls'))).toBe(false);
  });

  it('holds what both added, in the order the other left it', () => {
    const theirs = table(['10', '0'], ['11', 'Walls'], ['20', 'Doors']);
    const mine = table(['10', '0'], ['11', 'Walls'], ['30', 'Windows']);
    expect(mergedList(theirs, before, mine)).toEqual(table(['10', '0'], ['11', 'Walls'], ['20', 'Doors'], ['30', 'Windows']));
  });

  it('loses what either of them took out', () => {
    const more = table(['10', '0'], ['11', 'Walls'], ['12', 'Roads']);
    expect(mergedList(table(['10', '0'], ['12', 'Roads']), more, table(['10', '0'], ['11', 'Walls']))).toEqual(table(['10', '0']));
  });

  it('lists an entry again that the other took out while this tab changed it', () => {
    const merged = mergedList(table(['10', '0']), before, before, (handle) => handle === '11');
    expect(merged).toEqual(before);
  });

  it('keeps a new name from either side, and this tab\'s own where both gave one', () => {
    const theirs = table(['10', '0'], ['11', 'Outer walls']);
    expect(mergedList(theirs, before, before)).toEqual(theirs);
    const mine = table(['10', '0'], ['11', 'Inner walls']);
    expect(mergedList(before, before, mine)).toEqual(mine);
    expect(mergedList(theirs, before, mine)).toEqual(mine);
  });

  it('joins a dictionary by its names, and leaves an empty one without an index', () => {
    const was = dictionary(['A', '40'], ['B', '41']);
    const merged = mergedList(dictionary(['A', '40'], ['C', '42']), was, dictionary(['A', '40'], ['B', '41'], ['D', '43']));
    expect(merged).toEqual(dictionary(['A', '40'], ['C', '42'], ['D', '43']));
    expect(mergedList(dictionary(['B', '41']), was, dictionary(['A', '40']))).toEqual(dictionary());
  });
});

describe('the undo of a command on a list that another tab added to since', () => {
  const after = table(['10', '0'], ['11', 'Walls'], ['30', 'Windows']);
  const now = table(['10', '0'], ['11', 'Walls'], ['30', 'Windows'], ['20', 'Doors']);

  it('takes out only what the command put in', () => {
    const [operation] = rebasedLists([put(LAYERS, before)], [put(LAYERS, after)], () => now);
    expect(operation).toEqual(put(LAYERS, table(['10', '0'], ['11', 'Walls'], ['20', 'Doors'])));
  });

  it('is the command\'s own when nobody else changed the list, and for every other record', () => {
    const undo = [put(LAYERS, before), remove('30'), { op: 'header', set: {}, unset: ['scale'] } as Operation];
    expect(rebasedLists(undo, [put(LAYERS, after), put('30', named('Windows'))], () => after)).toEqual(undo);
  });

  it('keeps a dictionary that came with the command once another tab put something in it', () => {
    const made = dictionary(['A', '40']);
    expect(rebasedLists([remove('50')], [put('50', made)], () => made)).toEqual([remove('50')]);
    expect(rebasedLists([remove('50')], [put('50', made)], () => dictionary(['A', '40'], ['B', '41']))).toEqual([put('50', dictionary(['B', '41']))]);
  });
});

describe('another tab\'s save over changes that wait here', () => {
  const waitingFor = (...operations: RecordOperation[]): Map<string, Operation> => new Map(operations.map((operation) => [operation.handle, operation]));

  it('comes in as it is when nothing of it waits here', () => {
    const theirs = [put('20', named('Doors')), remove('11')];
    const taken = overtake(theirs, waitingFor(put('30', named('Windows'))), served);
    expect(taken.operations).toEqual(theirs);
    expect(taken.renamed).toBe(false);
    expect([...taken.waiting.keys()]).toEqual(['30']);
  });

  it('gives the table here the entries of both, and leaves a record that waits here as it is', () => {
    const own = put('11', named('Walls', { color: 5 }));
    const theirs = [put(LAYERS, table(['10', '0'], ['11', 'Walls'], ['20', 'Doors'])), put('20', named('Doors')), put('11', named('Walls', { color: 1 }))];
    const taken = overtake(theirs, waitingFor(put(LAYERS, table(['10', '0'], ['11', 'Walls'], ['30', 'Windows'])), put('30', named('Windows')), own), served);
    const both = table(['10', '0'], ['11', 'Walls'], ['20', 'Doors'], ['30', 'Windows']);
    expect(recordOf(taken.operations, LAYERS)).toEqual(both);
    expect(recordOf(taken.operations, '20')).toEqual(named('Doors'));
    expect(taken.operations.some((operation) => operation.op !== 'header' && operation.handle === '11')).toBe(false);
    expect(taken.waiting.get(LAYERS)).toEqual(put(LAYERS, both));
    expect(taken.waiting.get('11')).toEqual(own);
  });

  it('uses the other\'s layer when both made one of the same name', () => {
    const line: RecordObject = { $t: 'Line', $k: 1, layer: { $h: '30' } };
    const theirs = [put(LAYERS, table(['10', '0'], ['11', 'Walls'], ['20', 'Doors'])), put('20', named('Doors'))];
    const taken = overtake(theirs, waitingFor(put(LAYERS, table(['10', '0'], ['11', 'Walls'], ['30', 'Doors'])), put('30', named('Doors')), put('60', line)), served);
    expect(taken.renamed).toBe(true);
    expect(recordOf(taken.operations, LAYERS)).toEqual(table(['10', '0'], ['11', 'Walls'], ['20', 'Doors']));
    expect(taken.operations).toContainEqual(remove('30'));
    expect(recordOf(taken.operations, '60')).toEqual({ ...line, layer: { $h: '20' } });
    expect([...taken.waiting.keys()].sort()).toEqual([LAYERS, '60'].sort());
  });

  it('gives a block that Mercator numbers itself the next free number', () => {
    const block = (name: string): RecordObject => ({ $t: 'BlockRecord', name });
    const theirs = [put(LAYERS, table(['10', '0'], ['11', 'Walls'], ['20', '*D1'], ['21', '*D2'])), put('20', block('*D1')), put('21', block('*D2'))];
    const taken = overtake(theirs, waitingFor(put(LAYERS, table(['10', '0'], ['11', 'Walls'], ['30', '*D1'])), put('30', block('*D1'))), served);
    expect(recordOf(taken.operations, '30')).toEqual(block('*D3'));
    expect(recordOf(taken.operations, LAYERS)).toEqual(table(['10', '0'], ['11', 'Walls'], ['20', '*D1'], ['21', '*D2'], ['30', '*D3']));
    expect(taken.waiting.get('30')).toEqual(put('30', block('*D3')));
  });
});
