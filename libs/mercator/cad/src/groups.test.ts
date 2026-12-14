import { describe, expect, it } from 'vitest';
import {
  applyOperations,
  BlockRecord,
  blockModelSpaceName,
  CadDictionary,
  CadDocument,
  dropMembers,
  editGroupCommand,
  firstGroupCommand,
  Group,
  groupCommand,
  groupDictionary,
  groupsOf,
  Layer,
  Line,
  PartialDocument,
  reorderCommand,
  reorderSorters,
  hasDrawOrder,
  drawKeyOf,
  toRecords,
  ungroupCommand,
  uniqueGroupName,
  XYZ,
  type Command,
  type RecordObject,
} from './index';

// Model space with three lines (20, 21, 22), a root dictionary holding the group dictionary ACAD_GROUP (51), and one
// group, ONE (52), over the first two lines, with a description.
function drawing(withGroups = true): CadDocument {
  const document = new CadDocument();
  const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
  tables.forEach((table, i) => (table.handle = 1 + i));
  const layer0 = new Layer('0');
  layer0.handle = 0x10;
  document.layers.add(layer0);
  const model = new BlockRecord(blockModelSpaceName);
  model.handle = 0x11;
  document.blockRecords.add(model);
  for (let i = 0; i < 3; i++) {
    const line = new Line();
    line.handle = 0x20 + i;
    line.startPoint = new XYZ(i * 100, 0, 0);
    line.endPoint = new XYZ(i * 100 + 50, 10, 0);
    line.layer = layer0;
    line.owner = model;
    model.entities.push(line);
  }
  const root = new CadDictionary();
  root.handle = 0x50;
  document.rootDictionary = root;
  if (withGroups) {
    const groups = new CadDictionary();
    groups.handle = 0x51;
    root.add('ACAD_GROUP', groups);
    const one = new Group();
    one.handle = 0x52;
    one.description = 'first two';
    one.entities.push(model.entities[0], model.entities[1]);
    groups.add('ONE', one);
  }
  document.header.handleSeed = 0x100;
  return document;
}

const recordsOf = (document: CadDocument): [string, RecordObject][] => [...toRecords(document).records.entries()];
const opened = (document: CadDocument) => PartialDocument.open(toRecords(document));
const members = (group: Group) => group.entities.map((entity) => entity.handle.toString(16).toUpperCase());

/** The records after a command's operations, then its inverses, as a document of records would hold them. */
function after(records: [string, RecordObject][], command: Command, inverses = false): Map<string, RecordObject> {
  const map = new Map(records);
  for (const operation of inverses ? command.inverses : command.operations) {
    if (operation.op === 'put') map.set(operation.handle, operation.record);
    else if (operation.op === 'remove') map.delete(operation.handle);
  }
  return map;
}

describe('groups in records (§5.41)', () => {
  it('reads the groups from the head: handle, name, description, selectable and the members', () => {
    const groups = groupsOf(recordsOf(drawing()));
    expect(groups).toEqual([{ handle: '52', name: 'ONE', description: 'first two', selectable: true, members: ['20', '21'] }]);
  });

  it('reads none from a drawing without them, and finds no dictionary', () => {
    expect(groupsOf(recordsOf(drawing(false)))).toEqual([]);
    expect(groupDictionary(recordsOf(drawing(false)))).toBeNull();
    expect(groupDictionary(recordsOf(drawing()))?.[0]).toBe('51');
  });

  it('names an unnamed group *A1, *A2, taking the first free', () => {
    expect(uniqueGroupName([])).toBe('*A1');
    expect(uniqueGroupName(['ONE', '*A1', '*a2'])).toBe('*A3');
  });

  it('creates a group: its record and the dictionary entry, undoable, and a document loads it with its members', () => {
    const records = recordsOf(drawing());
    const dictionary = groupDictionary(records)!;
    const command = groupCommand('group', dictionary, 0x100, { name: 'TWO', description: 'd', selectable: false, members: [{ handle: '22', className: 'Line' }] });
    expect(command.operations.map((o) => [o.op, o.handle])).toEqual([['put', '100'], ['put', '51']]);
    const changed = after(records, command);
    expect(groupsOf(changed)).toEqual([
      { handle: '52', name: 'ONE', description: 'first two', selectable: true, members: ['20', '21'] },
      { handle: '100', name: 'TWO', description: 'd', selectable: false, members: ['22'] },
    ]);
    expect(groupsOf(after([...changed], command, true))).toEqual(groupsOf(records));

    const partial = opened(drawing());
    applyOperations(partial, command.operations);
    const made = partial.object('100') as Group;
    expect(made).toBeInstanceOf(Group);
    expect(made.name).toBe('TWO');
    expect(made.selectable).toBe(false);
    expect(members(made)).toEqual(['22']);
    applyOperations(partial, command.inverses);
    expect(partial.object('100')).toBeUndefined();
  });

  it('dissolves groups: their records go, and the dictionary loses them', () => {
    const records = recordsOf(drawing());
    const command = ungroupCommand('ungroup', groupDictionary(records)!, [records.find(([handle]) => handle === '52')!]);
    expect(command.operations.map((o) => [o.op, o.handle])).toEqual([['remove', '52'], ['put', '51']]);
    expect(command.inverses.map((o) => [o.op, o.handle])).toEqual([['put', '52'], ['put', '51']]);
    expect(groupsOf(after(records, command))).toEqual([]);
    expect(groupsOf(after([...after(records, command)], command, true))).toEqual(groupsOf(records));
  });

  it('adds members and removes them, keeping a member once', () => {
    const records = recordsOf(drawing());
    const group = records.find(([handle]) => handle === '52')!;
    const added = editGroupCommand('groupedit', groupDictionary(records)!, group, {
      add: [{ handle: '22', className: 'Line' }, { handle: '21', className: 'Line' }],
    });
    expect(groupsOf(after(records, added))[0].members).toEqual(['20', '21', '22']);
    const removed = editGroupCommand('groupedit', groupDictionary(records)!, group, { remove: ['20'] });
    expect(groupsOf(after(records, removed))[0].members).toEqual(['21']);
    expect(groupsOf(after([...after(records, removed)], removed, true))).toEqual(groupsOf(records));
  });

  it('renames a group in its record and its dictionary key, and describes it and makes it selectable or not', () => {
    const records = recordsOf(drawing());
    const group = records.find(([handle]) => handle === '52')!;
    const dictionary = groupDictionary(records)!;
    const renamed = editGroupCommand('groupedit', dictionary, group, { name: 'Boundary' });
    expect(renamed.operations.map((o) => o.handle)).toEqual(['52', '51']);
    const changed = after(records, renamed);
    expect(groupsOf(changed)[0].name).toBe('Boundary');
    const partial = opened(drawing());
    applyOperations(partial, renamed.operations);
    expect((partial.object('51') as CadDictionary).get('Boundary')).toBeInstanceOf(Group);
    expect((partial.object('51') as CadDictionary).get('ONE')).toBeNull();

    const described = editGroupCommand('groupedit', dictionary, group, { description: 'x', selectable: false });
    expect(described.operations.map((o) => o.handle)).toEqual(['52']);
    expect(groupsOf(after(records, described))[0]).toMatchObject({ description: 'x', selectable: false });
  });
});

describe('the group dictionary and erased members (§5.41, §5.45)', () => {
  it('makes the dictionary a drawing lacks, owned by the root, in one command that one undo takes back', () => {
    const records = recordsOf(drawing(false));
    expect(groupDictionary(records)).toBeNull();
    const root = records.find(([handle]) => handle === '50')!;
    const command = firstGroupCommand('group', root, 0x100, 0x101, { name: 'ONE', description: '', selectable: true, members: [{ handle: '20', className: 'Line' }] });
    // The dictionary is put once, with the group's entry already in it.
    expect(command.operations.map((o) => [o.op, o.handle])).toEqual([['put', '101'], ['put', '100'], ['put', '50']]);
    const changed = after(records, command);
    expect(groupDictionary(changed)?.[0]).toBe('100');
    expect(changed.get('100')).toMatchObject({ $t: 'CadDictionary', name: 'ACAD_GROUP', owner: { $h: '50' } });
    expect(groupsOf(changed)).toEqual([{ handle: '101', name: 'ONE', description: '', selectable: true, members: ['20'] }]);
    const undone = after([...changed], command, true);
    expect(groupDictionary(undone)).toBeNull();
    expect(groupsOf(undone)).toEqual([]);
    expect(undone.get('50')).toEqual(root[1]);

    // A document loads it as the root's ACAD_GROUP, holding the group; undo takes both away.
    const partial = opened(drawing(false));
    applyOperations(partial, command.operations);
    const dictionary = (partial.object('50') as CadDictionary).get('ACAD_GROUP') as CadDictionary;
    expect(dictionary).toBeInstanceOf(CadDictionary);
    expect(dictionary.get('ONE')).toBeInstanceOf(Group);
    applyOperations(partial, command.inverses);
    expect((partial.object('50') as CadDictionary).get('ACAD_GROUP')).toBeNull();
    expect(partial.object('101')).toBeUndefined();
  });

  it('drops erased entities from the groups that hold them, and the inverses put the groups back', () => {
    const records = recordsOf(drawing());
    const dropped = dropMembers(records, new Set(['21', '22']));
    expect(dropped.operations.map((o) => [o.op, o.handle])).toEqual([['put', '52']]);
    expect(groupsOf(after(records, { name: '', ...dropped }))[0].members).toEqual(['20']);
    expect(groupsOf(after([...after(records, { name: '', ...dropped })], { name: '', ...dropped }, true))[0].members).toEqual(['20', '21']);
    expect(dropMembers(records, new Set(['22']))).toEqual({ operations: [], inverses: [] });
    // A group left with none keeps its record.
    const all = after(records, { name: '', ...dropMembers(records, new Set(['20', '21'])) });
    expect(groupsOf(all)).toEqual([{ handle: '52', name: 'ONE', description: 'first two', selectable: true, members: [] }]);
  });
});

describe('reordering records (§5.41)', () => {
  it('puts an entity at a new place, which the next load draws it at, and the inverse puts it back', () => {
    const document = drawing();
    const records = recordsOf(document);
    const first = records.find(([handle]) => handle === '20')!;
    const command = reorderCommand('draworder', [{ handle: '20', record: first[1], place: 1.5 }]);
    const put = command.operations[0];
    expect(put.op === 'put' && put.record['$k']).toBe(1.5);
    expect(command.inverses).toEqual([{ op: 'put', handle: '20', record: first[1] }]);

    const partial = opened(drawing());
    const model = partial.document.modelSpace()!;
    expect(model.entities.map((e) => e.handle)).toEqual([0x20, 0x21, 0x22]);
    applyOperations(partial, command.operations);
    expect(model.entities.map((e) => e.handle)).toEqual([0x21, 0x20, 0x22]);
    applyOperations(partial, command.inverses);
    expect(model.entities.map((e) => e.handle)).toEqual([0x20, 0x21, 0x22]);
  });
});

describe('DRAWORDER in a block with a draw order (§5.41, annotation PRD D13)', () => {
  const entity = (key: number | null): RecordObject => (key === null ? { $t: 'Line', $k: 1 } : { $t: 'Line', $k: 1, $d: [3, key] });
  it('knows a block that has a SORTENTSTABLE, and the key an entity is drawn by', () => {
    const records: [string, RecordObject][] = [['9', { $t: 'SortEntitiesTable', blockOwner: { $h: '1F' } }]];
    expect(hasDrawOrder(records, '1F')).toBe(true);
    expect(hasDrawOrder(records, '20')).toBe(false);
    expect(drawKeyOf('2A', entity(null))).toBe(0x2a);
    expect(drawKeyOf('2A', entity(77))).toBe(77);
  });
  it('gives the front a fresh key, the back 0, and above or under the reference\'s own key', () => {
    const moving = [{ handle: '10', record: entity(null) }];
    const reference = { handle: '20', record: entity(500) };
    expect(reorderSorters(moving, 'front', null, 9000).get('10')).toEqual([1e9, 9000]);
    expect(reorderSorters(moving, 'back', null, 9000).get('10')).toEqual([1e9, 0]);
    expect(reorderSorters(moving, 'above', reference, 9000).get('10')).toEqual([1e9, 500]);
    expect(reorderSorters(moving, 'under', { handle: '20', record: entity(null) }, 9000).get('10')).toEqual([1e9, 0x20]);
    expect(reorderSorters(moving, 'above', null, 9000).size).toBe(0);
  });
  it('puts the sorter in the new record, and the old record back on undo', () => {
    const record = entity(null);
    const command = reorderCommand('draworder', [{ handle: '10', record, place: 2, sorter: [1e9, 500] }]);
    expect(command.operations[0]).toMatchObject({ op: 'put', record: { $k: 2, $d: [1e9, 500] } });
    expect(command.inverses[0]).toEqual({ op: 'put', handle: '10', record });
  });
});
