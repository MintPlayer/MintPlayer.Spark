import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  CadDocument,
  PartialDocument,
  UCS,
  XYZ,
  WORLD_UCS,
  activeUcsOf,
  applyOperations,
  fromRecords,
  mercatorDxfConfiguration,
  namedUcsList,
  readDwg,
  readDxf,
  toRecords,
  ucsActivateCommand,
  ucsAddCommand,
  ucsDeleteCommand,
  ucsRenameCommand,
  writeDwg,
  writeDxf,
  type Command,
  type RecordObject,
} from './index';

// styles PRD D8, D37: the named coordinate systems are the UCS table's records; the active one is the header's $UCSNAME,
// $UCSORG, $UCSXDIR and $UCSYDIR (modelSpaceOrigin, modelSpaceXAxis, modelSpaceYAxis in the model).

function drawing(): CadDocument {
  const document = new CadDocument();
  document.ucss.handle = 4;
  const south = new UCS('SOUTH');
  south.handle = 5;
  south.origin = new XYZ(10, 20, 0);
  south.xAxis = new XYZ(0, -1, 0);
  south.yAxis = new XYZ(1, 0, 0);
  document.ucss.add(south);
  const plan = new UCS('PLAN');
  plan.handle = 6;
  document.ucss.add(plan);
  document.header.handleSeed = 0x100;
  return document;
}

const tableOf = (document: CadDocument): [string, RecordObject] => ['4', toRecords(document).records.get('4')!];

/** The records after a command: what the worker's store would hold. */
function after(records: Map<string, RecordObject>, command: Command): Map<string, RecordObject> {
  const result = new Map(records);
  for (const operation of command.operations) {
    if (operation.op === 'put') result.set(operation.handle, operation.record);
    else if (operation.op === 'remove') result.delete(operation.handle);
  }
  return result;
}

describe('named coordinate systems', () => {
  it('lists the UCS table by its records: name, origin, and the X axis\' angle', () => {
    const list = namedUcsList(toRecords(drawing()).records);
    expect(list.map((ucs) => ucs.name)).toEqual(['SOUTH', 'PLAN']);
    expect(list[0].origin).toEqual([10, 20]);
    expect(list[0].angle).toBeCloseTo(-Math.PI / 2, 12);
    expect(list[1].origin).toEqual([0, 0]);
    expect(list[1].angle).toBe(0);
  });

  it('adds one from a name, an origin and an angle: both axes written, in the plane', () => {
    const document = drawing();
    const command = ucsAddCommand('UCS', tableOf(document), { name: 'EAST', origin: [5, 6], angle: Math.PI / 2 }, 0x77);
    expect('refused' in command).toBe(false);
    const records = after(toRecords(document).records, command as Command);
    const added = namedUcsList(records).find((ucs) => ucs.name === 'EAST')!;
    expect(added.origin).toEqual([5, 6]);
    expect(added.angle).toBeCloseTo(Math.PI / 2, 12);
    const record = records.get('77')!;
    const y = record['yAxis'] as { x: number; y: number };
    expect(y.x).toBeCloseTo(-1, 12);
    expect(y.y).toBeCloseTo(0, 12);
    // It is a document's UCS record, in the table.
    const back = fromRecords({ ...toRecords(document), records });
    expect(back.ucss.get('EAST')!.origin).toEqual(new XYZ(5, 6, 0));
  });

  it('refuses a name that is empty, invalid or taken, case-insensitively', () => {
    const table = tableOf(drawing());
    expect(ucsAddCommand('UCS', table, { name: '', origin: [0, 0], angle: 0 }, 9)).toEqual({ refused: 'empty' });
    expect(ucsAddCommand('UCS', table, { name: 'a:b', origin: [0, 0], angle: 0 }, 9)).toEqual({ refused: 'invalid' });
    expect(ucsAddCommand('UCS', table, { name: 'south', origin: [0, 0], angle: 0 }, 9)).toEqual({ refused: 'duplicate' });
  });

  it('renames: the record and the table\'s entry', () => {
    const document = drawing();
    const records = toRecords(document).records;
    const command = ucsRenameCommand('UCS', ['4', records.get('4')!], '5', records.get('5')!, 'NORTH') as Command;
    const changed = after(records, command);
    expect(namedUcsList(changed).map((ucs) => ucs.name)).toEqual(['NORTH', 'PLAN']);
    const back = fromRecords({ ...toRecords(document), records: changed });
    expect(back.ucss.get('NORTH')!.handle).toBe(5);
    expect(back.ucss.get('SOUTH')).toBeNull();
  });

  it('refuses a rename to a name another system has, but not to its own name in another case', () => {
    const records = toRecords(drawing()).records;
    expect(ucsRenameCommand('UCS', ['4', records.get('4')!], '5', records.get('5')!, 'plan')).toEqual({ refused: 'duplicate' });
    expect('refused' in (ucsRenameCommand('UCS', ['4', records.get('4')!], '5', records.get('5')!, 'South') as object)).toBe(false);
  });

  it('deletes: the record leaves, and the table keeps the others at the right entries', () => {
    const document = drawing();
    const records = toRecords(document).records;
    const command = ucsDeleteCommand('UCS', ['4', records.get('4')!], '5', records.get('5')!);
    const changed = after(records, command);
    expect(changed.has('5')).toBe(false);
    expect(namedUcsList(changed).map((ucs) => ucs.name)).toEqual(['PLAN']);
    const back = fromRecords({ ...toRecords(document), records: changed });
    expect(back.ucss.get('PLAN')!.handle).toBe(6);
  });

  it('undoes an add, a rename and a delete: the inverses put the records back', () => {
    const records = toRecords(drawing()).records;
    const table: [string, RecordObject] = ['4', records.get('4')!];
    const commands = [
      ucsAddCommand('UCS', table, { name: 'EAST', origin: [0, 0], angle: 0 }, 0x77) as Command,
      ucsRenameCommand('UCS', table, '5', records.get('5')!, 'NORTH') as Command,
      ucsDeleteCommand('UCS', table, '5', records.get('5')!),
    ];
    for (const command of commands) {
      const done = after(records, command);
      for (const operation of command.inverses) {
        if (operation.op === 'put') done.set(operation.handle, operation.record);
        else if (operation.op === 'remove') done.delete(operation.handle);
      }
      expect(Object.fromEntries(done), command.name).toEqual(Object.fromEntries(records));
    }
  });
});

describe('the active coordinate system', () => {
  it('is World when the header names none', () => {
    expect(activeUcsOf(undefined)).toEqual(WORLD_UCS);
    expect(WORLD_UCS).toEqual({ name: null, origin: [0, 0], angle: 0 });
    expect(activeUcsOf(toRecords(new CadDocument()).document['header'] as RecordObject | undefined)).toEqual(WORLD_UCS);
  });

  it('is set in the header: $UCSNAME, $UCSORG, $UCSXDIR, $UCSYDIR', () => {
    const document = new CadDocument();
    const stored = toRecords(document);
    const command = ucsActivateCommand('UCS', stored.document['header'] as RecordObject | undefined, { name: 'EAST', origin: [5, 6], angle: Math.PI / 2 });
    const partial = PartialDocument.open(stored);
    applyOperations(partial, command.operations);
    const header = partial.document.header;
    expect(header.ucsName).toBe('EAST');
    expect(header.modelSpaceOrigin).toEqual(new XYZ(5, 6, 0));
    expect(header.modelSpaceXAxis.x).toBeCloseTo(0, 12);
    expect(header.modelSpaceXAxis.y).toBeCloseTo(1, 12);
    expect(header.modelSpaceYAxis.x).toBeCloseTo(-1, 12);
    expect(header.modelSpaceYAxis.y).toBeCloseTo(0, 12);
  });

  it('reads back what it set', () => {
    const stored = toRecords(new CadDocument());
    const command = ucsActivateCommand('UCS', stored.document['header'] as RecordObject | undefined, { name: 'EAST', origin: [5, 6], angle: 0.5 });
    const op = command.operations[0] as Extract<Command['operations'][number], { op: 'header' }>;
    const read = activeUcsOf({ $t: 'CadHeader', ...op.set } as RecordObject);
    expect(read.name).toBe('EAST');
    expect(read.origin).toEqual([5, 6]);
    expect(read.angle).toBeCloseTo(0.5, 12);
  });

  it('goes back to World by leaving every member at its default, and undoes', () => {
    const document = new CadDocument();
    document.header.ucsName = 'EAST';
    document.header.modelSpaceOrigin = new XYZ(5, 6, 0);
    document.header.modelSpaceXAxis = new XYZ(0, 1, 0);
    document.header.modelSpaceYAxis = new XYZ(-1, 0, 0);
    const stored = toRecords(document);
    const header = stored.document['header'] as RecordObject;
    const command = ucsActivateCommand('UCS', header, WORLD_UCS);
    const partial = PartialDocument.open(stored);
    applyOperations(partial, command.operations);
    expect(partial.document.header.ucsName).toBe('');
    expect(partial.document.header.modelSpaceOrigin).toEqual(new XYZ(0, 0, 0));
    applyOperations(partial, command.inverses);
    expect(partial.document.header.ucsName).toBe('EAST');
    expect(partial.document.header.modelSpaceXAxis).toEqual(new XYZ(0, 1, 0));
  });

  it.each([
    ['DWG', ACadVersion.AC1018],
    ['DWG', ACadVersion.AC1032],
    ['DXF', ACadVersion.AC1018],
    ['DXF', ACadVersion.AC1032],
  ])('survives a %s of version %s, with its named system', (format, version) => {
    const document = drawing();
    document.header.version = version;
    const stored = toRecords(document);
    const added = ucsAddCommand('UCS', ['4', stored.records.get('4')!], { name: 'EAST', origin: [5, 6], angle: 0.5 }, 0x77) as Command;
    for (const operation of added.operations) if (operation.op === 'put') stored.records.set(operation.handle, operation.record);
    const activate = ucsActivateCommand('UCS', stored.document['header'] as RecordObject | undefined, { name: 'EAST', origin: [5, 6], angle: 0.5 });
    const partial = PartialDocument.open(stored);
    applyOperations(partial, activate.operations);
    const opened = partial.document;
    opened.header.version = version;
    const back = format === 'DWG' ? readDwg(writeDwg(opened).data).document : readDxf(writeDxf(opened, false, mercatorDxfConfiguration()).data).document;
    const reread = toRecords(back);
    expect(activeUcsOf(reread.document['header'] as RecordObject | undefined).name).toBe('EAST');
    expect(activeUcsOf(reread.document['header'] as RecordObject | undefined).angle).toBeCloseTo(0.5, 9);
    expect(namedUcsList(reread.records).map((ucs) => ucs.name).sort()).toEqual(['EAST', 'PLAN', 'SOUTH']);
  });
});
