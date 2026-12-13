import { describe, expect, it } from 'vitest';
import {
  BlockRecord,
  CadDocument,
  Circle,
  Hatch,
  Insert,
  Layer,
  Line,
  LineType,
  LineTypeShapeFlags,
  STYLE_APP,
  TextStyle,
  XYZ,
  blockCreateCommand,
  blockDeleteCommand,
  blockReplaceCommand,
  entryDeleteCommand,
  fromRecords,
  lineTypeReplaceCommand,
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
  type CurrentBlock,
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

// Library update PRD D1, D2, §5 S4: "Update from library" replaces a symbol's block or a linetype in place. The handles and the
// real owner stay (so every INSERT and every name that refers to them keeps working), and one undo restores everything.

const hexOf = (handle: number): string => handle.toString(16).toUpperCase();

/** Applies operations to a copy of a records map, as the session's edit layer does. */
function run(records: ReadonlyMap<string, RecordObject>, operations: Command['operations']): Map<string, RecordObject> {
  const next = new Map(records);
  for (const operation of operations) {
    if (operation.op === 'put') next.set(operation.handle, operation.record);
    else if (operation.op === 'remove') next.delete(operation.handle);
  }
  return next;
}

/** Lines as the clipboard holds them, each one shape: `[x1, y1, x2, y2]`. */
function lineShapes(...lines: [number, number, number, number][]): [string, RecordObject][][] {
  const document = drawing();
  const model = new BlockRecord('*Model_Space');
  model.handle = 0x20;
  document.blockRecords.add(model);
  lines.forEach(([x1, y1, x2, y2], i) => {
    const line = new Line();
    line.handle = 0x21 + i;
    line.owner = model;
    line.layer = document.layers.get('0');
    line.startPoint = new XYZ(x1, y1, 0);
    line.endPoint = new XYZ(x2, y2, 0);
    model.entities.push(line);
  });
  const records = toRecords(document).records;
  return lines.map((_, i) => [[hexOf(0x21 + i), records.get(hexOf(0x21 + i))!]]);
}

/** A drawing with the block TREE (two lines, base point 1,1, source data with an `extra` key), and optionally an INSERT of it. */
function symbolDrawing(withInsert: boolean) {
  const base = drawing();
  const made = blockCreateCommand('Symbol', table(base, '2'), { name: 'TREE', base: [1, 1], shapes: lineShapes([1, 1, 4, 1], [4, 1, 4, 5]), layer: '10' }, take, { source: 'abc', version: 1, extra: 'x' }) as Command;
  const document = applied(base, made);
  const tree = document.blockRecords.get('TREE')!;
  if (withInsert) {
    const model = new BlockRecord('*Model_Space');
    model.handle = 0x20;
    document.blockRecords.add(model);
    const insert = new Insert();
    insert.handle = 0x23;
    insert.owner = model;
    insert.block = tree;
    insert.layer = document.layers.get('0');
    model.entities.push(insert);
  }
  const stored = toRecords(document);
  const records = stored.records;
  const [block, begin, end] = [tree.handle, tree.blockEntity.handle, tree.blockEnd.handle].map(hexOf);
  const current: CurrentBlock = {
    record: [block, records.get(block)!],
    begin: [begin, records.get(begin)!],
    end: [end, records.get(end)!],
    shapes: tree.entities.map((entity): [string, RecordObject][] => [[hexOf(entity.handle), records.get(hexOf(entity.handle))!]]),
  };
  return { stored, records, current, block, begin, end, tree, insert: withInsert ? '23' : null };
}

describe('blockReplaceCommand (library update PRD D1)', () => {
  const source = { source: 'abc', version: 2 };
  const replace = (s: ReturnType<typeof symbolDrawing>, name = 'TREE') =>
    blockReplaceCommand('Update from library', s.current, { name, base: [5, 6], shapes: lineShapes([5, 6, 9, 6], [9, 6, 9, 9], [9, 9, 5, 9]), layer: '10' }, take, source);
  const after = (s: ReturnType<typeof symbolDrawing>, command: Command) => fromRecords({ ...s.stored, records: run(s.records, command.operations) });

  it('keeps the block\'s name, whatever name the spec carries', () => {
    const s = symbolDrawing(false);
    const document = after(s, replace(s, 'OTHER'));
    expect(document.blockRecords.get('TREE')).toBeDefined();
    expect(document.blockRecords.get('OTHER')).toBeNull();
  });

  it('keeps the block record\'s handle, and its BLOCK and ENDBLK\'s', () => {
    const s = symbolDrawing(false);
    const tree = after(s, replace(s)).blockRecords.get('TREE')!;
    expect(hexOf(tree.handle)).toBe(s.block);
    expect(hexOf(tree.blockEntity.handle)).toBe(s.begin);
    expect(hexOf(tree.blockEnd.handle)).toBe(s.end);
  });

  it('keeps the real block table as the owner, never a stand-in', () => {
    const s = symbolDrawing(false);
    const command = replace(s);
    const document = after(s, command);
    expect(document.blockRecords.get('TREE')!.owner).toBe(document.blockRecords);
    expect(run(s.records, command.operations).get(s.block)!['owner']).toEqual({ $h: '2' });
    // The ENDBLK's record is not even put again, so it cannot have changed owner.
    expect(command.operations.some((operation) => operation.op === 'put' && operation.handle === s.end)).toBe(false);
    expect(document.blockRecords.get('TREE')!.blockEntity.owner).toBe(document.blockRecords.get('TREE'));
  });

  it('removes the old shapes', () => {
    const s = symbolDrawing(false);
    const oldHandles = s.current.shapes.flat().map(([handle]) => handle);
    expect(oldHandles).toHaveLength(2);
    const next = run(s.records, replace(s).operations);
    for (const handle of oldHandles) expect(next.has(handle)).toBe(false);
  });

  it('puts the new shapes under new handles, in the block, in their order', () => {
    const s = symbolDrawing(false);
    const tree = after(s, replace(s)).blockRecords.get('TREE')!;
    expect(tree.entities).toHaveLength(3);
    expect(tree.entities.every((entity) => entity instanceof Line && entity.owner === tree)).toBe(true);
    expect((tree.entities as Line[]).map((line) => line.endPoint.x)).toEqual([9, 9, 5]);
    const old = new Set(s.current.shapes.flat().map(([handle]) => handle));
    expect(tree.entities.some((entity) => old.has(hexOf(entity.handle)))).toBe(false);
  });

  it('gives the block the new base point', () => {
    const s = symbolDrawing(false);
    expect(after(s, replace(s)).blockRecords.get('TREE')!.blockEntity.basePoint).toEqual(new XYZ(5, 6, 0));
  });

  it('writes the new MERCATOR_STYLE data in place of the old', () => {
    const s = symbolDrawing(false);
    const style = readKeyValues(after(s, replace(s)).blockRecords.get('TREE')!, STYLE_APP);
    expect(style.get('version')).toBe(2);
    expect(style.get('source')).toBe('abc');
    // A key the new source does not have is gone, not merged.
    expect(style.has('extra')).toBe(false);
  });

  it('leaves an INSERT of the block as it is, referring to the block, which now holds the new shapes', () => {
    const s = symbolDrawing(true);
    const command = replace(s);
    expect(command.operations.some((operation) => operation.op !== 'header' && operation.handle === s.insert)).toBe(false);
    const document = after(s, command);
    const insert = document.blockRecords.get('*Model_Space')!.entities[0] as Insert;
    expect(insert).toBeInstanceOf(Insert);
    expect(insert.block).toBe(document.blockRecords.get('TREE'));
    expect(insert.block!.entities).toHaveLength(3);
  });

  it('is undone by its inverses: the records are exactly what they were, an INSERT among them', () => {
    const s = symbolDrawing(true);
    const command = replace(s);
    const changed = run(s.records, command.operations);
    expect(Object.fromEntries(changed)).not.toEqual(Object.fromEntries(s.records));
    expect(Object.fromEntries(run(changed, command.inverses))).toEqual(Object.fromEntries(s.records));
  });

  it('is redone to the same records after an undo', () => {
    const s = symbolDrawing(true);
    const command = replace(s);
    const changed = run(s.records, command.operations);
    expect(Object.fromEntries(run(run(changed, command.inverses), command.operations))).toEqual(Object.fromEntries(changed));
  });

  it.each(['DWG', 'DXF'])('survives a %s: the replaced block with its base point and shapes, and its INSERT', (format) => {
    const s = symbolDrawing(true);
    const document = after(s, replace(s));
    document.header.version = 33;
    const reread = format === 'DWG' ? readDwg(writeDwg(document).data).document : readDxf(writeDxf(document).data).document;
    const tree = reread.blockRecords.get('TREE')!;
    expect(tree.blockEntity.basePoint).toEqual(new XYZ(5, 6, 0));
    expect(tree.entities.map((entity) => entity.constructor.name)).toEqual(['Line', 'Line', 'Line']);
    const insert = reread.blockRecords.get('*Model_Space')!.entities[0] as Insert;
    expect(insert.block?.name).toBe('TREE');
  });
});

describe('lineTypeReplaceCommand (library update PRD D1)', () => {
  /** A drawing with the linetype DASHDOT under handle 600, its description and source data. */
  function dashDot() {
    const base = drawing();
    const made = lineTypeCreateCommand('Line style', table(base, '7'), { name: 'DASHDOT', description: 'dash dot', elements: [{ kind: 'dash', length: 12 }, { kind: 'dash', length: -3 }] }, 0x600, new Map(), { source: 'abc', version: 1, extra: 'x' }) as Command;
    const stored = toRecords(applied(base, made));
    return { stored, records: stored.records, current: ['600', stored.records.get('600')!] as [string, RecordObject] };
  }
  const replace = (current: [string, RecordObject]) => lineTypeReplaceCommand('Update from library', current, [{ kind: 'dash', length: 20 }, { kind: 'dash', length: -5 }, { kind: 'dash', length: 0 }, { kind: 'dash', length: -5 }], { source: 'abc', version: 2 });
  const after = (s: ReturnType<typeof dashDot>, command: Command) => fromRecords({ ...s.stored, records: run(s.records, command.operations) }).lineTypes.get('DASHDOT')!;

  it('keeps the linetype\'s handle and name, and puts only its record', () => {
    const s = dashDot();
    const command = replace(s.current);
    expect(command.operations.map((operation) => operation.op === 'header' ? operation.op : operation.handle)).toEqual(['600']);
    const lineType = after(s, command);
    expect(lineType.handle).toBe(0x600);
    expect(lineType.name).toBe('DASHDOT');
  });

  it('gives it the new elements and their pattern length', () => {
    const s = dashDot();
    const lineType = after(s, replace(s.current));
    expect(lineType.segments.map((segment) => segment.length)).toEqual([20, -5, 0, -5]);
    expect(lineType.patternLength).toBe(30);
  });

  it('writes the new MERCATOR_STYLE data in place of the old', () => {
    const s = dashDot();
    const style = readKeyValues(after(s, replace(s.current)), STYLE_APP);
    expect(style.get('version')).toBe(2);
    expect(style.has('extra')).toBe(false);
  });

  it('keeps the description', () => {
    const s = dashDot();
    expect(after(s, replace(s.current)).description).toBe('dash dot');
  });

  it('is undone by its inverses: the records are exactly what they were', () => {
    const s = dashDot();
    const command = replace(s.current);
    const changed = run(s.records, command.operations);
    expect(Object.fromEntries(changed)).not.toEqual(Object.fromEntries(s.records));
    expect(Object.fromEntries(run(changed, command.inverses))).toEqual(Object.fromEntries(s.records));
  });

  it.each(['DWG', 'DXF'])('survives a %s: the replaced linetype with its new pattern', (format) => {
    const s = dashDot();
    const document = fromRecords({ ...s.stored, records: run(s.records, replace(s.current).operations) });
    document.header.version = 33;
    const reread = format === 'DWG' ? readDwg(writeDwg(document).data).document : readDxf(writeDxf(document).data).document;
    expect(reread.lineTypes.get('DASHDOT')!.segments.map((segment) => segment.length)).toEqual([20, -5, 0, -5]);
  });
});

describe('blockDeleteCommand (library update PRD D2)', () => {
  const table2 = (s: ReturnType<typeof symbolDrawing>): [string, RecordObject] => ['2', s.records.get('2')!];

  it('removes the block\'s record, its BLOCK and ENDBLK, and its shapes', () => {
    const s = symbolDrawing(false);
    const next = run(s.records, blockDeleteCommand('Delete', table2(s), s.current).operations);
    const gone = [s.block, s.begin, s.end, ...s.current.shapes.flat().map(([handle]) => handle)];
    expect(gone).toHaveLength(5);
    for (const handle of gone) expect(next.has(handle)).toBe(false);
  });

  it('takes the block out of the block table, by name too', () => {
    const s = symbolDrawing(false);
    const next = run(s.records, blockDeleteCommand('Delete', table2(s), s.current).operations);
    expect(JSON.stringify(next.get('2')!['items'])).not.toContain(`"${s.block}"`);
    expect(fromRecords({ ...s.stored, records: next }).blockRecords.get('TREE')).toBeNull();
  });

  it('is undone by its inverses: the records are exactly what they were', () => {
    const s = symbolDrawing(false);
    const command = blockDeleteCommand('Delete', table2(s), s.current);
    const changed = run(s.records, command.operations);
    expect(Object.fromEntries(run(changed, command.inverses))).toEqual(Object.fromEntries(s.records));
  });
});

describe('entryDeleteCommand', () => {
  it('closes the gap in the table: the later entries keep their names, at one index lower', () => {
    const document = drawing();
    const stored = toRecords(document);
    const byBlock = [...stored.records].find(([, record]) => record.$t === 'LineType' && record['name'] === 'ByBlock')!;
    const command = entryDeleteCommand('Delete', ['7', stored.records.get('7')!], byBlock[0], byBlock[1]);
    const lineTypes = fromRecords({ ...stored, records: run(stored.records, command.operations) }).lineTypes;
    expect(lineTypes.get('ByBlock')).toBeNull();
    expect(lineTypes.get('Continuous')?.name).toBe('Continuous');
    expect(lineTypes.get('ByLayer')?.name).toBe('ByLayer');
  });

  it('is undone by its inverses', () => {
    const stored = toRecords(drawing());
    const byBlock = [...stored.records].find(([, record]) => record.$t === 'LineType' && record['name'] === 'ByBlock')!;
    const command = entryDeleteCommand('Delete', ['7', stored.records.get('7')!], byBlock[0], byBlock[1]);
    expect(Object.fromEntries(run(run(stored.records, command.operations), command.inverses))).toEqual(Object.fromEntries(stored.records));
  });
});
