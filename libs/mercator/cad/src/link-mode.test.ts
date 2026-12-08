import { describe, expect, it } from 'vitest';
import { AppId, CadDictionary, CadDocument, appIdCommand, linkModeCommand, linkModeOf, toRecords, XRecord, type Command, type RecordObject } from './index';

// The drawing's LINK mode as a record of the head (D11, §5.42): an XRecord MERCATOR in the root (named object)
// dictionary, and the application id MERCATOR in the APPID table.

function drawing(mode: boolean | null, registered = false): CadDocument {
  const document = new CadDocument();
  const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
  tables.forEach((table, i) => (table.handle = 1 + i));
  const acad = new AppId('ACAD');
  acad.handle = 0x10;
  document.appIds.add(acad);
  if (registered) {
    const ours = new AppId('MERCATOR');
    ours.handle = 0x11;
    document.appIds.add(ours);
  }
  const root = new CadDictionary();
  root.handle = 0x50;
  document.rootDictionary = root;
  if (mode !== null) {
    const record = new XRecord();
    record.handle = 0x51;
    record.createEntry(290, { tag: 'XRecordBool', value: mode });
    root.add('MERCATOR', record);
  }
  document.header.handleSeed = 0x100;
  return document;
}

const recordsOf = (document: CadDocument): Map<string, RecordObject> => toRecords(document).records;

function after(records: Map<string, RecordObject>, command: Command, inverses = false): Map<string, RecordObject> {
  const map = new Map(records);
  for (const operation of inverses ? command.inverses : command.operations) {
    if (operation.op === 'put') map.set(operation.handle, operation.record);
    else if (operation.op === 'remove') map.delete(operation.handle);
  }
  return map;
}

describe('the LINK mode in the head (§5.42)', () => {
  it('reads the mode the XRecord holds, and null when the drawing has none', () => {
    expect(linkModeOf(recordsOf(drawing(true)), '50')).toBe(true);
    expect(linkModeOf(recordsOf(drawing(false)), '50')).toBe(false);
    expect(linkModeOf(recordsOf(drawing(null)), '50')).toBeNull();
  });

  it('makes the XRecord and its dictionary entry, and the inverses take them away again', () => {
    const records = recordsOf(drawing(null));
    const command = linkModeCommand('link', ['50', records.get('50')!], null, 0x60, false);
    const changed = after(records, command);
    expect(linkModeOf(changed, '50')).toBe(false);
    expect(changed.get('60')).toMatchObject({ $t: 'XRecord', name: 'MERCATOR', owner: { $h: '50' } });
    const undone = after(changed, command, true);
    expect(linkModeOf(undone, '50')).toBeNull();
    expect(undone.has('60')).toBe(false);
    expect(undone.get('50')).toEqual(records.get('50'));
  });

  it('changes the mode in the XRecord that is there, and puts the old record back on undo', () => {
    const records = recordsOf(drawing(true));
    const command = linkModeCommand('link', ['50', records.get('50')!], ['51', records.get('51')!], 0x60, false);
    expect(command.operations).toHaveLength(1);
    const changed = after(records, command);
    expect(linkModeOf(changed, '50')).toBe(false);
    expect(linkModeOf(after(changed, command, true), '50')).toBe(true);
  });

  it('reads null from a root dictionary that is not there', () => {
    expect(linkModeOf(recordsOf(drawing(true)), '99')).toBeNull();
  });
});

describe('the application id MERCATOR in the head (§5.42)', () => {
  it('is registered by a command that puts the id and the table, and undone by the inverses', () => {
    const records = recordsOf(drawing(null));
    const command = appIdCommand('link', ['1', records.get('1')!], 0x70)!;
    const changed = after(records, command);
    expect(changed.get('70')).toMatchObject({ $t: 'AppId', name: 'MERCATOR', owner: { $h: '1' } });
    expect(JSON.stringify(changed.get('1'))).toContain('MERCATOR');
    // The head reads it back as a table entry.
    const undone = after(changed, command, true);
    expect(undone.has('70')).toBe(false);
    expect(undone.get('1')).toEqual(records.get('1'));
  });

  it('is no command when the id is registered already', () => {
    const records = recordsOf(drawing(null, true));
    expect(appIdCommand('link', ['1', records.get('1')!], 0x70)).toBeNull();
  });
});
