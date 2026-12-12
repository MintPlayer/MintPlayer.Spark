import { describe, expect, it } from 'vitest';
import {
  BlockRecord,
  CadDocument,
  Circle,
  Hatch,
  Layer,
  Line,
  LineType,
  LineTypeShapeFlags,
  STYLE_APP,
  TextStyle,
  XYZ,
  blockCreateCommand,
  fromRecords,
  lineTypeCreateCommand,
  lineTypeElementsOf,
  parseLin,
  readDwg,
  readDxf,
  readKeyValues,
  toRecords,
  writeDwg,
  writeDxf,
  type Command,
  type RecordObject,
} from './index';

// styles PRD D24, D25: the records a style item becomes in a drawing that uses it. A line style is a NEW linetype made from
// its elements (the paste's lineTypeAddCommand only copies one), and a symbol is a NEW block made from the item's shapes and
// its hotspot as base point. Each carries MERCATOR_STYLE data naming its source.

function drawing(): CadDocument {
  const document = new CadDocument();
  document.header.handleSeed = 0x100;
  const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
  tables.forEach((table, i) => (table.handle = 1 + i));
  // The linetype table is 7 and the block table 2, as the tests below name them.
  document.lineTypes.handle = 7;
  document.ucss.handle = 4;
  const zero = new Layer('0');
  zero.handle = 0x10;
  document.layers.add(zero);
  const standard = new TextStyle('Standard');
  standard.handle = 0x11;
  document.textStyles.add(standard);
  for (const [i, name] of ['ByBlock', 'ByLayer', 'Continuous'].entries()) {
    const lineType = new LineType(name);
    lineType.handle = 0x12 + i;
    document.lineTypes.add(lineType);
  }
  return document;
}

const table = (document: CadDocument, handle: string): [string, RecordObject] => [handle, toRecords(document).records.get(handle)!];

function applied(document: CadDocument, command: Command): CadDocument {
  const stored = toRecords(document);
  for (const operation of command.operations) {
    if (operation.op === 'put') stored.records.set(operation.handle, operation.record);
    else if (operation.op === 'remove') stored.records.delete(operation.handle);
  }
  return fromRecords(stored);
}

let seed = 0x400;
const take = () => seed++;

describe('lineTypeCreateCommand', () => {
  const source = { source: 'abc', layer: '1F', version: 3, kind: 'lineStyle', size: 'world', display: 'printed' };

  it('makes a linetype from dashes: positive draws, negative skips, 0 is a dot', () => {
    const document = drawing();
    const command = lineTypeCreateCommand('Line style', table(document, '7'), { name: 'DASHDOT', description: 'dash dot', elements: [{ kind: 'dash', length: 12 }, { kind: 'dash', length: -3 }, { kind: 'dash', length: 0 }, { kind: 'dash', length: -3 }] }, take(), new Map(), source);
    expect('refused' in command).toBe(false);
    const lineType = applied(document, command as Command).lineTypes.get('DASHDOT')!;
    expect(lineType.description).toBe('dash dot');
    expect(lineType.segments.map((segment) => segment.length)).toEqual([12, -3, 0, -3]);
    expect(lineType.patternLength).toBe(18);
  });

  it('carries the item\'s source as MERCATOR_STYLE data, not a copy of a record', () => {
    const document = drawing();
    const command = lineTypeCreateCommand('Line style', table(document, '7'), { name: 'FENCE', description: '', elements: [{ kind: 'dash', length: 5 }, { kind: 'dash', length: -5 }] }, take(), new Map(), source) as Command;
    const lineType = applied(document, command).lineTypes.get('FENCE')!;
    const style = readKeyValues(lineType, STYLE_APP);
    expect(style.get('source')).toBe('abc');
    expect(style.get('layer')).toBe('1F');
    expect(style.get('version')).toBe(3);
    expect(style.get('kind')).toBe('lineStyle');
  });

  it('attaches a complex element to the dash before it, as an LTYPE does, with its text style, scale, rotation and offset in radians', () => {
    const document = drawing();
    const { types } = parseLin('*CROSSES,x\nA,10,-5,["x",Standard,S=2,A=90,X=1,Y=-1],-5\n');
    const command = lineTypeCreateCommand('Line style', table(document, '7'), types[0], take(), new Map([['STANDARD', '11']]), {}) as Command;
    const lineType = applied(document, command).lineTypes.get('CROSSES')!;
    expect(lineType.segments).toHaveLength(3);
    const text = lineType.segments[1];
    expect(text.length).toBe(-5);
    expect(text.flags).toBe(LineTypeShapeFlags.Text | LineTypeShapeFlags.RotationIsAbsolute);
    expect(text.text).toBe('x');
    expect(text.style?.name).toBe('Standard');
    expect(text.scale).toBe(2);
    expect(text.rotation).toBeCloseTo(Math.PI / 2, 12);
    expect([text.offset.x, text.offset.y]).toEqual([1, -1]);
    expect(lineType.patternLength).toBe(20);
  });

  it('drops a shape element, which needs a compiled .shx, and says how many', () => {
    const document = drawing();
    const { types } = parseLin('*MARK,m\nA,10,-5,[BOX,marks.shx,S=1],-5\n');
    const command = lineTypeCreateCommand('Line style', table(document, '7'), types[0], take(), new Map(), {}) as Command & { dropped?: number };
    expect(command.dropped).toBe(1);
    expect(applied(document, command).lineTypes.get('MARK')!.segments.map((segment) => segment.flags)).toEqual([0, 0, 0]);
  });

  it('refuses a name that is empty, invalid or a linetype\'s already', () => {
    const table7 = table(drawing(), '7');
    const spec = (name: string) => ({ name, description: '', elements: [{ kind: 'dash' as const, length: 1 }] });
    expect(lineTypeCreateCommand('Line style', table7, spec(''), take(), new Map(), {})).toEqual({ refused: 'empty' });
    expect(lineTypeCreateCommand('Line style', table7, spec('a/b'), take(), new Map(), {})).toEqual({ refused: 'invalid' });
    expect(lineTypeCreateCommand('Line style', table7, spec('continuous'), take(), new Map(), {})).toEqual({ refused: 'duplicate' });
  });

  it('undoes: the inverses remove the record and put the old table back', () => {
    const document = drawing();
    const before = toRecords(document).records;
    const command = lineTypeCreateCommand('Line style', table(document, '7'), { name: 'X', description: '', elements: [{ kind: 'dash', length: 1 }] }, 0x777, new Map(), {}) as Command;
    const after = new Map(before);
    for (const list of [command.operations, command.inverses]) {
      for (const operation of list) {
        if (operation.op === 'put') after.set(operation.handle, operation.record);
        else if (operation.op === 'remove') after.delete(operation.handle);
      }
    }
    expect(Object.fromEntries(after)).toEqual(Object.fromEntries(before));
  });
});

describe('lineTypeElementsOf', () => {
  it('reads a linetype record back into elements: a complex segment is its dash and its complex element', () => {
    const document = drawing();
    const { types } = parseLin('*CROSSES,x\nA,10,-5,["x",Standard,S=2,A=90,X=1,Y=-1],-5\n');
    const command = lineTypeCreateCommand('Line style', table(document, '7'), types[0], take(), new Map([['STANDARD', '11']]), {}) as Command;
    const put = command.operations.find((operation) => operation.op === 'put' && operation.record.$t === 'LineType');
    const record = put?.op === 'put' ? put.record : null;
    expect(record).not.toBeNull();
    expect(lineTypeElementsOf(record!, new Map([['11', 'Standard']]))).toEqual(types[0].elements);
  });
});

describe('blockCreateCommand', () => {
  /** Two shapes as the clipboard holds them: a line, and a hatch that names the line as its boundary. */
  function shapes(): { shapes: [string, RecordObject][][]; ids: string[] } {
    const document = drawing();
    const model = new BlockRecord('*Model_Space');
    model.handle = 0x20;
    document.blockRecords.add(model);
    const line = new Line();
    line.handle = 0x21;
    line.owner = model;
    line.layer = document.layers.get('0');
    line.startPoint = new XYZ(1, 1, 0);
    line.endPoint = new XYZ(4, 1, 0);
    model.entities.push(line);
    const circle = new Circle();
    circle.handle = 0x22;
    circle.owner = model;
    circle.layer = document.layers.get('0');
    circle.radius = 2;
    model.entities.push(circle);
    const records = toRecords(document).records;
    return { shapes: [[['21', records.get('21')!]], [['22', records.get('22')!]]], ids: ['21', '22'] };
  }

  it('makes a block of the shapes at the base point, owned by the block table, its entities in order inside it', () => {
    const document = drawing();
    const { shapes: made } = shapes();
    const command = blockCreateCommand('Symbol', table(document, '2'), { name: 'TREE', base: [1, 1], shapes: made, layer: '10' }, take, {});
    expect('refused' in command).toBe(false);
    const block = applied(document, command as Command).blockRecords.get('TREE')!;
    expect(block.blockEntity.basePoint).toEqual(new XYZ(1, 1, 0));
    expect(block.entities).toHaveLength(2);
    expect(block.entities[0]).toBeInstanceOf(Line);
    expect(block.entities[1]).toBeInstanceOf(Circle);
    expect(block.entities.every((entity) => entity.owner === block)).toBe(true);
    expect(block.entities.every((entity) => entity.layer?.name === '0')).toBe(true);
  });

  it('gives the entities handles of the new drawing, and leaves the source records as they were', () => {
    const document = drawing();
    const { shapes: made } = shapes();
    const before = JSON.stringify(made);
    const command = blockCreateCommand('Symbol', table(document, '2'), { name: 'TREE', base: [0, 0], shapes: made, layer: '10' }, take, {}) as Command;
    expect(JSON.stringify(made)).toBe(before);
    const handles = command.operations.filter((operation) => operation.op === 'put').map((operation) => (operation as { handle: string }).handle);
    expect(new Set(handles).size).toBe(handles.length);
    expect(handles).not.toContain('21');
    expect(handles).not.toContain('22');
  });

  it('turns ByLayer colour, linetype and lineweight into ByBlock, and keeps what a shape names itself', () => {
    const document = drawing();
    const { shapes: made } = shapes();
    // The circle names its own colour.
    (made[1][0][1] as RecordObject)['color'] = { $t: 'Color', value: 3 };
    const command = blockCreateCommand('Symbol', table(document, '2'), { name: 'TREE', base: [0, 0], shapes: made, layer: '10', byBlock: { lineType: '12', byLayerLineTypes: new Set(['13']) } }, take, {}) as Command;
    const block = applied(document, command).blockRecords.get('TREE')!;
    const [line, circle] = block.entities;
    expect(line.color.isByBlock).toBe(true);
    expect(line.lineType?.name).toBe('ByBlock');
    expect(line.lineWeight).toBe(-2);
    expect(circle.color.index).toBe(3);
    expect(circle.lineType?.name).toBe('ByBlock');
  });

  it('keeps a hatch\'s boundary naming the entity it names, now under the entity\'s new handle', () => {
    const document = drawing();
    const model = new BlockRecord('*Model_Space');
    model.handle = 0x20;
    document.blockRecords.add(model);
    const line = new Line();
    line.handle = 0x21;
    line.owner = model;
    model.entities.push(line);
    const hatch = new Hatch();
    hatch.handle = 0x22;
    hatch.owner = model;
    model.entities.push(hatch);
    const records = toRecords(document).records;
    const named = { ...records.get('22')!, paths: [{ $t: 'HatchBoundaryPath', entities: [{ $h: '21', $t: 'Line' }] }] } as RecordObject;
    const command = blockCreateCommand('Symbol', table(document, '2'), { name: 'PLANE', base: [0, 0], shapes: [[['21', records.get('21')!]], [['22', named]]], layer: '10' }, take, {}) as Command;
    const block = applied(document, command).blockRecords.get('PLANE')!;
    const [boundary, plane] = block.entities as [Line, Hatch];
    expect(plane.paths[0].entities[0]).toBe(boundary);
    expect(boundary.handle).not.toBe(0x21);
  });

  it.each(['DWG', 'DXF'])('survives a %s: the block with its base point and shapes, and a linetype with a text element', (format) => {
    const document = drawing();
    const { shapes: made } = shapes();
    const block = blockCreateCommand('Symbol', table(document, '2'), { name: 'TREE', base: [1, 1], shapes: made, layer: '10' }, take, {}) as Command;
    const stored = toRecords(applied(document, block));
    const { types } = parseLin('*CROSSES,x\nA,10,-5,["x",Standard,S=2,A=90,X=1,Y=-1],-5\n');
    const lineType = lineTypeCreateCommand('Line style', ['7', stored.records.get('7')!], types[0], take(), new Map([['STANDARD', '11']]), {}) as Command;
    const both = fromRecords(stored);
    const back = applied(both, lineType);
    back.header.version = 33;
    const reread = format === 'DWG' ? readDwg(writeDwg(back).data).document : readDxf(writeDxf(back).data).document;
    const tree = reread.blockRecords.get('TREE')!;
    expect(tree.blockEntity.basePoint).toEqual(new XYZ(1, 1, 0));
    expect(tree.entities.map((entity) => entity.constructor.name)).toEqual(['Line', 'Circle']);
    expect(reread.lineTypes.get('CROSSES')!.segments[1].text).toBe('x');
  });

  it('refuses a block name that is empty, invalid or taken', () => {
    const document = drawing();
    const t = table(document, '2');
    const spec = (name: string) => ({ name, base: [0, 0] as [number, number], shapes: [], layer: '10' });
    expect(blockCreateCommand('Symbol', t, spec(''), take, {})).toEqual({ refused: 'empty' });
    expect(blockCreateCommand('Symbol', t, spec('a|b'), take, {})).toEqual({ refused: 'invalid' });
  });
});
