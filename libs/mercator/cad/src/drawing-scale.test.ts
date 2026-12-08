import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  CadDictionary,
  CadDocument,
  DEFAULT_DRAWING_SCALE,
  DictionaryVariable,
  Scale,
  drawingScaleCommand,
  drawingScaleOf,
  fromRecords,
  readDwg,
  readDxf,
  scaleNameOf,
  toRecords,
  writeDwg,
  writeDxf,
  type Command,
  type RecordObject,
} from './index';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// styles PRD D29, S3: the drawing's scale is AutoCAD's CANNOSCALE: a DICTIONARYVAR in the root's AcDbVariableDictionary
// holding the scale's name ("1:500"), and a SCALE object of that name in ACAD_SCALELIST.

function bare(): CadDocument {
  const document = new CadDocument();
  document.header.handleSeed = 0x100;
  const root = new CadDictionary();
  root.handle = 0x50;
  document.rootDictionary = root;
  return document;
}

function withScale(name: string, drawingUnits: number): CadDocument {
  const document = bare();
  const root = document.rootDictionary!;
  const variables = new CadDictionary();
  variables.handle = 0x51;
  root.add('AcDbVariableDictionary', variables);
  const variable = new DictionaryVariable();
  variable.handle = 0x52;
  variable.value = name;
  variables.add('CANNOSCALE', variable);
  const list = new CadDictionary();
  list.handle = 0x53;
  root.add('ACAD_SCALELIST', list);
  const scale = new Scale();
  scale.handle = 0x54;
  scale.paperUnits = 1;
  scale.drawingUnits = drawingUnits;
  list.add(name, scale);
  return document;
}

const recordsOf = (document: CadDocument): [string, RecordObject][] => [...toRecords(document).records.entries()];

let next = 0x200;
const take = () => next++;

// The records after a command, as the worker's record store holds them (a put replaces the record, a remove drops it);
// the document they make is what a save, an export or a reopen sees.
function run(document: CadDocument, scale: number): { document: CadDocument; records: Map<string, RecordObject>; command: Command } {
  const stored = toRecords(document);
  const command = drawingScaleCommand('SCALE', stored.records, '50', scale, take)!;
  for (const operation of command.operations) {
    if (operation.op === 'put') stored.records.set(operation.handle, operation.record);
    else if (operation.op === 'remove') stored.records.delete(operation.handle);
  }
  return { document: fromRecords(stored), records: stored.records, command };
}

describe('the drawing scale', () => {
  it('is 1:500 when the drawing keeps none (Pythagoras\' import default)', () => {
    expect(DEFAULT_DRAWING_SCALE).toBe(500);
    expect(drawingScaleOf(recordsOf(bare()), '50')).toBe(500);
  });

  it('reads CANNOSCALE from the variable dictionary', () => {
    expect(drawingScaleOf(recordsOf(withScale('1:250', 250)), '50')).toBe(250);
  });

  it('reads a name that is no 1:n as the default', () => {
    expect(drawingScaleOf(recordsOf(withScale('1/4" = 1\'-0"', 48)), '50')).toBe(500);
  });

  it('names a scale as AutoCAD does', () => {
    expect(scaleNameOf(500)).toBe('1:500');
    expect(scaleNameOf(2.5)).toBe('1:2.5');
  });

  it('refuses a scale that is not a positive number', () => {
    const records = toRecords(bare());
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => drawingScaleCommand('SCALE', records.records, '50', bad, take), String(bad)).toThrow();
    }
  });

  it('changes an existing CANNOSCALE and adds the scale to the list when it is not there', () => {
    const { document, records } = run(withScale('1:500', 500), 100);
    expect(drawingScaleOf(records, '50')).toBe(100);
    expect(document.scales().map((scale) => scale.name).sort()).toEqual(['1:100', '1:500']);
    const added = document.scales().find((scale) => scale.name === '1:100')!;
    expect(added.paperUnits).toBe(1);
    expect(added.drawingUnits).toBe(100);
  });

  it('keeps a scale the list has, and adds nothing', () => {
    const document = withScale('1:500', 500);
    const list = document.rootDictionary!.get('ACAD_SCALELIST') as CadDictionary;
    const other = new Scale();
    other.handle = 0x55;
    other.paperUnits = 1;
    other.drawingUnits = 100;
    list.add('1:100', other);
    const { command } = run(document, 100);
    expect(command.operations.filter((operation) => operation.op === 'put' && operation.record.$t === 'Scale')).toEqual([]);
    expect(command.operations).toHaveLength(1);
  });

  it('makes the dictionaries and the variable a drawing lacks', () => {
    const { document, records } = run(bare(), 1000);
    expect(drawingScaleOf(records, '50')).toBe(1000);
    expect(document.scales().map((scale) => scale.name)).toEqual(['1:1000']);
  });

  it('undoes: the inverses leave the records as they were', () => {
    for (const make of [bare, () => withScale('1:500', 500)]) {
      const before = toRecords(make()).records;
      const after = new Map(before);
      const command = drawingScaleCommand('SCALE', before, '50', 250, take)!;
      for (const list of [command.operations, command.inverses]) {
        for (const operation of list) {
          if (operation.op === 'put') after.set(operation.handle, operation.record);
          else if (operation.op === 'remove') after.delete(operation.handle);
        }
      }
      expect(Object.fromEntries(after)).toEqual(Object.fromEntries(before));
    }
  });

  it('is unchanged when the drawing already has that scale', () => {
    expect(drawingScaleCommand('SCALE', toRecords(withScale('1:500', 500)).records, '50', 500, take)).toBeNull();
  });

  // S3's evidence: our DWG and DXF writers and readers keep the variable and the scale list.
  it.each([
    ['DWG', ACadVersion.AC1018],
    ['DWG', ACadVersion.AC1032],
    ['DXF', ACadVersion.AC1018],
    ['DXF', ACadVersion.AC1032],
  ])('survives a %s of version %s', (format, version) => {
    const { document } = run(withScale('1:500', 500), 250);
    document.header.version = version;
    const back =
      format === 'DWG'
        ? readDwg(writeDwg(document).data).document
        : readDxf(writeDxf(document).data).document;
    const records = toRecords(back);
    const root = back.rootDictionary!.handle.toString(16).toUpperCase();
    expect(drawingScaleOf(records.records, root)).toBe(250);
    expect(back.scales().map((scale) => scale.name).sort()).toEqual(['1:250', '1:500']);
  });

  it('is set on a new drawing (the template has a scale list but no CANNOSCALE): the variable dictionary is made', () => {
    const { document } = readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf'))));
    const stored = toRecords(document);
    const root = document.rootDictionary!.handle.toString(16).toUpperCase();
    expect(drawingScaleOf(stored.records, root)).toBe(500);
    let seed = document.header.handleSeed;
    const command = drawingScaleCommand('SCALE', stored.records, root, 250, () => seed++)!;
    for (const operation of command.operations) if (operation.op === 'put') stored.records.set(operation.handle, operation.record);
    expect(drawingScaleOf(stored.records, root)).toBe(250);
    expect(fromRecords(stored).scales().map((scale) => scale.name)).toContain('1:250');
  });
});
