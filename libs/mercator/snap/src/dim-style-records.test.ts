import { defaultDimStyle, dimStyleFromCad, type DimStyle, type DimStyleNames } from '@mintplayer/mercator-annotate';
import { BlockRecord, blockModelSpaceName, CadDocument, fromRecords, TextStyle, toRecords, type Command, type RecordObject } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { currentDimStyleCommand, dimStyleChangeCommand, dimStyleCreateCommand, dimStyleRemovePlan, dimStyleRenameCommand } from './dim-style-records';

// A style written as a record and read back through the CAD library's own class: every variable must come back as it went in.

const TABLE = '6';

function drawing() {
  const document = new CadDocument();
  [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports].forEach((table, i) => (table.handle = 1 + i));
  const standard = new TextStyle('Standard');
  standard.handle = 0x31;
  const plan = new TextStyle('Plan Text');
  plan.handle = 0x32;
  document.textStyles.add(standard);
  document.textStyles.add(plan);
  for (const [name, handle] of [[blockModelSpaceName, 0x1f], ['_ARCHTICK', 0x33], ['_DOT', 0x34]] as const) {
    const block = new BlockRecord(name);
    block.handle = handle;
    document.blockRecords.add(block);
  }
  return toRecords(document);
}

const names: DimStyleNames = {
  textStyle: (name) => ({ standard: '31', 'plan text': '32' })[name.toLowerCase()] ?? null,
  block: (name) => ({ _archtick: '33', _dot: '34' })[name.toLowerCase()] ?? null,
};

/** The document after the command, and the style of this name as the CAD library's class reads it. */
function readBack(command: Command, name: string): DimStyle | null {
  const base = drawing();
  const map = new Map(base.records);
  for (const operation of command.operations) {
    if (operation.op === 'put') map.set(operation.handle, operation.record);
    else if (operation.op === 'remove') map.delete(operation.handle);
  }
  const document = fromRecords({ ...base, records: map });
  const found = document.dimensionStyles.get(name);
  return found === null ? null : dimStyleFromCad(found as unknown as Parameters<typeof dimStyleFromCad>[0]);
}

const table = (): [string, RecordObject] => [TABLE, drawing().records.get(TABLE) as RecordObject];

const rich: DimStyle = {
  ...defaultDimStyle,
  name: 'Plan',
  dimpost: '<> m',
  dimapost: '[<>]',
  dimscale: 500,
  dimasz: 1.25,
  dimexo: 0.5,
  dimdli: 3.5,
  dimexe: 1.75,
  dimrnd: 0.01,
  dimtp: 0.2,
  dimtm: 0.1,
  dimtxt: 1.5,
  dimcen: 2,
  dimlfac: 0.001,
  dimtvp: 0.3,
  dimtfac: 0.8,
  dimgap: 0.4,
  dimaltrnd: 0.05,
  dimtol: true,
  dimlim: true,
  dimtih: false,
  dimtoh: false,
  dimse1: true,
  dimsd2: true,
  dimalt: true,
  dimtofl: true,
  dimfxlon: true,
  dimfxl: 2.5,
  dimtad: 1,
  dimzin: 8,
  dimazin: 2,
  dimaltd: 4,
  dimadec: 2,
  dimdec: 3,
  dimtdec: 5,
  dimaltu: 5,
  dimalttd: 1,
  dimaunit: 1,
  dimfrac: 2,
  dimlunit: 4,
  dimtmove: 1,
  dimjust: 2,
  dimtolj: 0,
  dimtzin: 4,
  dimaltz: 4,
  dimalttz: 8,
  dimatfit: 1,
  dimtfill: 1,
  dimlwd: 25,
  dimlwe: 18,
  dimarcsym: 1,
  dimclrd: 3,
  dimclre: 5,
  dimclrt: 7,
  dimdsep: ',',
  dimtxsty: 'Plan Text',
  dimblk: '_ARCHTICK',
  dimblk1: '_DOT',
  dimblk2: '_DOT',
  dimldrblk: '_DOT',
};

describe('a dimension style as a record', () => {
  it('writes every variable and reads it back through the CAD library\'s class', () => {
    const command = dimStyleCreateCommand('Style', table(), 'Plan', null, null, rich, 0x60, names);
    expect('refused' in command).toBe(false);
    expect(readBack(command as Command, 'Plan')).toEqual(rich);
  });

  it('writes only what changed, and the other members of the record stay', () => {
    const made = dimStyleCreateCommand('Style', table(), 'Plan', null, null, rich, 0x60, names) as Command;
    const record = made.operations.find((operation) => operation.handle === '60')!;
    if (record.op !== 'put') throw new Error('not a put');
    const after = { ...rich, dimtxt: 2.5, dimblk: '' };
    const changed = dimStyleChangeCommand('Style', ['60', record.record], rich, after, names);
    const put = changed.operations[0];
    if (put.op !== 'put') throw new Error('not a put');
    expect(put.record['textHeight']).toBe(2.5);
    expect(put.record['arrowBlock']).toBeUndefined();
    expect(put.record['arrowSize']).toBe(1.25);
    expect(changed.inverses[0]).toMatchObject({ op: 'put', handle: '60', record: record.record });
  });

  it('renames, refuses Standard, and removes only a style nothing uses, which is not the current one', () => {
    const made = dimStyleCreateCommand('Style', table(), 'Plan', null, null, rich, 0x60, names) as Command;
    const [tablePut, recordPut] = made.operations;
    if (tablePut.op !== 'put' || recordPut.op !== 'put') throw new Error('not puts');
    const withPlan: [string, RecordObject] = [TABLE, tablePut.record];
    const entry: [string, RecordObject] = ['60', recordPut.record];
    const renamed = dimStyleRenameCommand('Style', withPlan, entry, 'Parcel');
    expect('refused' in renamed).toBe(false);
    expect(dimStyleRenameCommand('Style', withPlan, ['61', { $t: 'DimensionStyle', name: 'Standard' }], 'Other')).toEqual({ refused: 'standard' });
    expect(dimStyleRemovePlan('Style', withPlan, entry, 'Standard', 2)).toEqual({ refused: 'inUse' });
    expect(dimStyleRemovePlan('Style', withPlan, entry, 'plan', 0)).toEqual({ refused: 'current' });
    expect('refused' in dimStyleRemovePlan('Style', withPlan, entry, 'Standard', 0)).toBe(false);
  });

  it('sets the current style as a member of the header', () => {
    const command = currentDimStyleCommand('Style', undefined, 'Plan');
    expect(command.operations[0]).toMatchObject({ op: 'header', set: { currentDimensionStyleName: 'Plan' } });
  });
});
