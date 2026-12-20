import { describe, expect, it } from 'vitest';
import { CadDocument, EditHistory, PartialDocument, XYZ, applyOperations, headerChange, headerCommand, headerWith, toRecords, type Command, type Operation, type RecordObject } from './index';

// styles PRD D37: the active coordinate system and the drawing's scale live in the header, which a command edits through
// a header operation, as it edits a record through a put.

describe('what another tab changed in the header', () => {
  const header: RecordObject = { $t: 'CadHeader', handleSeed: 100, ucsName: 'OLD', currentLayerName: 'WALLS' };

  it('is the members that differ, and the ones that are gone', () => {
    expect(headerChange(header, { $t: 'CadHeader', handleSeed: 100, ucsName: 'NEW' })).toEqual({ op: 'header', set: { ucsName: 'NEW' }, unset: ['currentLayerName'] });
    expect(headerChange(undefined, { $t: 'CadHeader', ucsName: 'NEW' })).toEqual({ op: 'header', set: { ucsName: 'NEW' }, unset: [] });
  });

  it('is nothing when only the handle seed moved, as it does with every new shape', () => {
    expect(headerChange(header, { ...header, handleSeed: 140 })).toBeNull();
    expect(headerChange(undefined, undefined)).toBeNull();
  });
});

describe('the history under another tab\'s changes', () => {
  const put = (handle: string): Command => ({ name: `PUT ${handle}`, operations: [{ op: 'put', handle, record: { $t: 'Line' } }], inverses: [{ op: 'remove', handle }] });

  it('keeps its steps when the other tab changed other records', () => {
    const history = new EditHistory();
    history.record(put('A'));
    expect(history.forgetOver([{ op: 'remove', handle: 'B' }, { op: 'header', set: { ucsName: 'NEW' }, unset: [] }])).toBe(false);
    expect(history.depth).toBe(1);
  });

  it('forgets the one it changed and those that come after it in an undo or a redo, and keeps those that come before it', () => {
    const changed: Operation[] = [{ op: 'put', handle: 'B', record: { $t: 'Line' } }];
    const history = new EditHistory();
    for (const handle of ['A', 'B', 'C']) history.record(put(handle));
    expect(history.forgetOver(changed)).toBe(true);
    expect([history.last?.name, history.depth]).toEqual(['PUT C', 1]);
    expect(history.forgetOver(changed)).toBe(false);

    const back = new EditHistory();
    for (const handle of ['A', 'B', 'C', 'D']) back.record(put(handle));
    for (let i = 0; i < 3; i++) back.undo();
    // B is the first that a redo does, and D the last.
    expect(back.forgetOver([{ op: 'put', handle: 'C', record: { $t: 'Line' } }])).toBe(true);
    expect([back.last?.name, back.next?.name]).toEqual(['PUT A', 'PUT B']);
    back.redo();
    expect(back.canRedo).toBe(false);
  });

  it('forgets them when both changed the same member of the header', () => {
    const history = new EditHistory();
    history.record(headerCommand('UCS', undefined, { ucsName: 'MINE' }, []));
    expect(history.forgetOver([{ op: 'header', set: { currentLayerName: 'WALLS' }, unset: [] }])).toBe(false);
    expect(history.forgetOver([{ op: 'header', set: {}, unset: ['ucsName'] }])).toBe(true);
  });
});

const opened = (document: CadDocument) => {
  const records = toRecords(document);
  return { records, partial: PartialDocument.open(records) };
};

describe('a header edit', () => {
  it('sets members of the document\'s header, and unsets the ones that go back to their default', () => {
    const document = new CadDocument();
    document.header.ucsName = 'OLD';
    document.header.modelSpaceOrigin = new XYZ(1, 2, 0);
    const { records, partial } = opened(document);
    const header = records.document['header'] as RecordObject;
    const command = headerCommand('UCS', header, { ucsName: 'NEW', modelSpaceXAxis: { $t: 'XYZ', x: 0, y: 1, z: 0 } }, ['modelSpaceOrigin']);
    applyOperations(partial, command.operations);
    expect(partial.document.header.ucsName).toBe('NEW');
    expect(partial.document.header.modelSpaceXAxis).toEqual(new XYZ(0, 1, 0));
    expect(partial.document.header.modelSpaceOrigin).toEqual(new XYZ(0, 0, 0));
  });

  it('undoes: its inverses put the old values back, and unset what was not there', () => {
    const document = new CadDocument();
    document.header.ucsName = 'OLD';
    document.header.modelSpaceOrigin = new XYZ(1, 2, 0);
    const { records, partial } = opened(document);
    const header = records.document['header'] as RecordObject;
    const command = headerCommand('UCS', header, { ucsName: 'NEW', modelSpaceXAxis: { $t: 'XYZ', x: 0, y: 1, z: 0 } }, ['modelSpaceOrigin']);
    applyOperations(partial, command.operations);
    applyOperations(partial, command.inverses);
    expect(partial.document.header.ucsName).toBe('OLD');
    expect(partial.document.header.modelSpaceOrigin).toEqual(new XYZ(1, 2, 0));
    expect(partial.document.header.modelSpaceXAxis).toEqual(new XYZ(1, 0, 0));
  });

  it('gives the head record the same header, for the next save', () => {
    const document = new CadDocument();
    document.header.ucsName = 'OLD';
    const { records } = opened(document);
    const header = records.document['header'] as RecordObject;
    const command = headerCommand('UCS', header, { ucsName: 'NEW' }, []);
    const op = command.operations[0];
    const changed = headerWith(records.document, op as Extract<typeof op, { op: 'header' }>);
    expect((changed['header'] as RecordObject)['ucsName']).toBe('NEW');
    expect((records.document['header'] as RecordObject)['ucsName']).toBe('OLD');
    const back = headerWith(changed, command.inverses[0] as Extract<typeof op, { op: 'header' }>);
    expect((back['header'] as RecordObject)['ucsName']).toBe('OLD');
  });
});
