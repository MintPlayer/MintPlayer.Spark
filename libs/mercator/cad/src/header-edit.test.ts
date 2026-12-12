import { describe, expect, it } from 'vitest';
import { CadDocument, PartialDocument, XYZ, applyOperations, headerCommand, headerWith, toRecords, type RecordObject } from './index';

// styles PRD D37: the active coordinate system and the drawing's scale live in the header, which a command edits through
// a header operation, as it edits a record through a put.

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
