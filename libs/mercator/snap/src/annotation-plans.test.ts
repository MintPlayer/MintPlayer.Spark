import {
  AppId,
  AttributeDefinition,
  BlockRecord,
  CadDocument,
  fromRecords,
  Layer,
  Line,
  MText,
  readKeyValues,
  STYLE_APP,
  TextEntity,
  TextStyle,
  toRecords,
  XYZ,
  type Command,
  type CurrentBlock,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { attributeSpec, defineAttribute, insertValues } from './attributes';
import { baseShift, blockBaseCommand, blockInfoOf, blockRemovePlan, blockRenameCommand, buildInsert, holders, insertSpec, joinCommands, makeBlockPlan, shiftShapes } from './block-plans';
import {
  clearPaperHeight,
  currentTextStyleCommand,
  paperHeightOf,
  paperToWorld,
  rescalePaperText,
  setPaperHeight,
  textStyleChangeCommand,
  textStyleCreateCommand,
  textStyleRemovePlan,
  textStyleRenameCommand,
  textStyleSpec,
  textStyleSpecOf,
  worldToPaper,
} from './text-styles';

// The plans over records (annotation PRD D17, D1, D2): a block made from shapes, renamed, rebased and removed; a text style made,
// changed, renamed and removed; a text's size on paper. Applied to stored records and read back as the drawing.

function drawing(): { document: CadDocument; model: BlockRecord; layer: Layer } {
  const document = new CadDocument();
  const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
  tables.forEach((table, i) => (table.handle = 1 + i));
  const layer = new Layer('0');
  layer.handle = 0x10;
  document.layers.add(layer);
  const standard = new TextStyle('Standard');
  standard.handle = 0x11;
  document.textStyles.add(standard);
  const acad = new AppId('ACAD');
  acad.handle = 0x12;
  document.appIds.add(acad);
  const model = new BlockRecord('*Model_Space');
  model.handle = 0x20;
  document.blockRecords.add(model);
  return { document, model, layer };
}

const APPS: ReadonlyMap<string, string> = new Map([['12', 'ACAD']]);
const BLOCKS = '2';
const STYLES = '5';

const table = (document: CadDocument, handle: string): [string, RecordObject] => [handle, toRecords(document).records.get(handle)!];

function applied(document: CadDocument, ...commands: Command[]): CadDocument {
  const stored = toRecords(document);
  for (const command of commands) {
    for (const operation of command.operations) {
      if (operation.op === 'put') stored.records.set(operation.handle, operation.record);
      else if (operation.op === 'remove') stored.records.delete(operation.handle);
    }
  }
  return fromRecords(stored);
}

let seed = 0x400;
const take = () => seed++;

function withLine(): { document: CadDocument; model: BlockRecord; line: Line } {
  const made = drawing();
  const line = new Line();
  line.handle = 0x21;
  line.owner = made.model;
  line.layer = made.layer;
  line.startPoint = new XYZ(1, 1, 0);
  line.endPoint = new XYZ(4, 1, 0);
  made.model.entities.push(line);
  return { ...made, line };
}

const standard = new TextStyle('Standard');
const styles = (name: string): TextStyle | null => (name.toUpperCase() === 'STANDARD' ? standard : null);

describe('make block (D17)', () => {
  function plan(mode: 'keep' | 'convert' | 'delete', name = 'TREE') {
    const { document } = withLine();
    const records = toRecords(document).records;
    return {
      document,
      result: makeBlockPlan({ name, base: [1, 1], shapes: [[['21', records.get('21')!]]], mode, table: table(document, BLOCKS), existing: ['*Model_Space'], layer: '10', take }),
    };
  }

  it('keep: the block is made and the shape stays', () => {
    const { document, result } = plan('keep');
    expect('refused' in result).toBe(false);
    const next = applied(document, (result as { command: Command }).command);
    expect(next.blockRecords.get('TREE')!.entities).toHaveLength(1);
    expect(next.blockRecords.get('*Model_Space')!.entities).toHaveLength(1);
    expect((result as { insert: boolean }).insert).toBe(false);
  });

  it('convert: the shape leaves the model and the worker puts an insert; one undo takes both back', () => {
    const { document, result } = plan('convert');
    const { command, insert } = result as { command: Command; insert: boolean };
    expect(insert).toBe(true);
    const next = applied(document, command);
    expect(next.blockRecords.get('TREE')!.blockEntity.basePoint).toEqual(new XYZ(1, 1, 0));
    expect(next.blockRecords.get('*Model_Space')!.entities).toHaveLength(0);
    const stored = toRecords(next);
    for (const operation of command.inverses) {
      if (operation.op === 'put') stored.records.set(operation.handle, operation.record);
      else if (operation.op === 'remove') stored.records.delete(operation.handle);
    }
    const back = fromRecords(stored);
    expect(back.blockRecords.get('TREE')).toBeNull();
    expect(back.blockRecords.get('*Model_Space')!.entities).toHaveLength(1);
  });

  it('delete: the shape goes and no insert is asked for', () => {
    const { result } = plan('delete');
    expect((result as { insert: boolean }).insert).toBe(false);
  });

  it('refuses a name AutoCAD refuses, and a name the drawing has', () => {
    expect(plan('keep', 'a<b').result).toEqual({ refused: 'invalid' });
    expect(plan('keep', '*X').result).toEqual({ refused: 'anonymous' });
    expect(plan('keep', '*model_space').result).toEqual({ refused: 'reserved' });
  });

  it('joins commands: operations in order, inverses the other way', () => {
    const a: Command = { name: 'a', operations: [{ op: 'remove', handle: '1' }], inverses: [{ op: 'remove', handle: 'u1' }] };
    const b: Command = { name: 'b', operations: [{ op: 'remove', handle: '2' }], inverses: [{ op: 'remove', handle: 'u2' }] };
    const joined = joinCommands('ab', a, b);
    expect(joined.operations.map((o) => o.handle)).toEqual(['1', '2']);
    expect(joined.inverses.map((o) => o.handle)).toEqual(['u2', 'u1']);
  });
});

describe('insert any block (D17)', () => {
  it('places it with scale, turn, a grid and the attributes\' values; a value not given is the default', () => {
    const record = new BlockRecord('TB');
    for (const spec of [{ tag: 'NAME', value: 'x' }, { tag: 'NR', value: '1' }, { tag: 'FIX', value: 'f', constant: true }]) record.entities.push(defineAttribute(attributeSpec(spec), styles));
    const insert = buildInsert(record, insertSpec([5, 6], { scale: 2, rotation: 1, rows: 2, columns: 3, rowSpacing: 4, columnSpacing: 5, values: { NAME: 'typed' } }), styles);
    expect(insert.block).toBe(record);
    expect([insert.xScale, insert.yScale, insert.zScale, insert.rotation]).toEqual([2, 2, 2, 1]);
    expect([insert.rowCount, insert.columnCount, insert.rowSpacing, insert.columnSpacing]).toEqual([2, 3, 4, 5]);
    expect(insert.objectType()).toBeDefined();
    expect([...insertValues(insert)]).toEqual([['NAME', 'typed'], ['NR', '1']]);
  });

  it('tells a page what a block holds', () => {
    const outer = new BlockRecord('OUTER');
    const inner = new BlockRecord('INNER');
    inner.entities.push(defineAttribute(attributeSpec({ tag: 'T', prompt: 'Tag?' }), styles));
    outer.entities.push(buildInsert(inner, insertSpec([0, 0]), styles));
    const infos = [blockInfoOf(outer, 0), blockInfoOf(inner, 2)];
    expect(infos[0].nested).toEqual(['INNER']);
    expect(infos[1].attributes.map((a) => [a.tag, a.prompt])).toEqual([['T', 'Tag?']]);
    expect(holders('INNER', infos)).toEqual(['OUTER']);
  });
});

describe('rename, base point and remove (D17)', () => {
  function withBlock() {
    const { document } = withLine();
    const records = toRecords(document).records;
    const made = makeBlockPlan({ name: 'TREE', base: [1, 1], shapes: [[['21', records.get('21')!]]], mode: 'keep', table: table(document, BLOCKS), existing: [], layer: '10', take }) as { command: Command };
    const next = applied(document, made.command);
    const stored = toRecords(next);
    const blockHandle = next.blockRecords.get('TREE')!.handle.toString(16).toUpperCase();
    const record = stored.records.get(blockHandle)!;
    const begin = (record['begin'] as { $h: string }).$h;
    const end = (record['end'] as { $h: string }).$h;
    const shapes = [...stored.records].filter(([, r]) => (r['owner'] as { $h?: string } | undefined)?.$h === blockHandle && typeof r['$k'] === 'number').map(([h, r]) => [[h, r]] as [string, RecordObject][]);
    const current: CurrentBlock = { record: [blockHandle, record], begin: [begin, stored.records.get(begin)!], end: [end, stored.records.get(end)!], shapes };
    return { next, current };
  }

  it('renames, and the table finds it by the new name; a taken or invalid name is refused; a change of case is allowed', () => {
    const { next, current } = withBlock();
    const command = blockRenameCommand('Rename', table(next, BLOCKS), current, 'Oak') as Command;
    const renamed = applied(next, command);
    expect(renamed.blockRecords.get('OAK')).toBeDefined();
    expect(renamed.blockRecords.get('TREE')).toBeNull();
    expect(blockRenameCommand('Rename', table(next, BLOCKS), current, '*Model_Space')).toEqual({ refused: 'reserved' });
    expect(blockRenameCommand('Rename', table(next, BLOCKS), current, '*Q')).toEqual({ refused: 'anonymous' });
    expect(blockRenameCommand('Rename', table(next, BLOCKS), current, 'a|b')).toEqual({ refused: 'invalid' });
    expect(applied(next, blockRenameCommand('Rename', table(next, BLOCKS), current, 'tree') as Command).blockRecords.get('TREE')!.name).toBe('tree');
  });

  it('changes the base point, and the shift that keeps the look is the difference', () => {
    const { next, current } = withBlock();
    const moved = applied(next, blockBaseCommand('Base', current, [2, 3]));
    expect(moved.blockRecords.get('TREE')!.blockEntity.basePoint).toEqual(new XYZ(2, 3, 0));
    expect(baseShift([1, 1], [2, 3])).toEqual([1, 2]);
    const line = new Line();
    line.startPoint = new XYZ(0, 0, 0);
    line.endPoint = new XYZ(1, 0, 0);
    expect(shiftShapes([line], [1, 2])).toEqual([]);
    expect([line.startPoint.x, line.startPoint.y]).toEqual([1, 2]);
  });

  it('removes a block nothing uses, refuses one an insert or another block uses', () => {
    const { next, current } = withBlock();
    expect(blockRemovePlan('Purge', table(next, BLOCKS), current, { uses: 3 }, [])).toEqual({ refused: 'inUse' });
    expect(blockRemovePlan('Purge', table(next, BLOCKS), current, { uses: 0 }, ['OUTER'])).toEqual({ refused: 'nested' });
    const command = blockRemovePlan('Purge', table(next, BLOCKS), current, { uses: 0 }, []) as Command;
    expect(applied(next, command).blockRecords.get('TREE')).toBeNull();
  });
});

describe('text styles (D2)', () => {
  const existing = () => {
    const { document } = drawing();
    return document;
  };

  it('makes a style with its font, height, width, lean, mirror and typeface, and reads it back', () => {
    const document = existing();
    const spec = textStyleSpec({ name: 'Survey', font: 'arial.ttf', typeface: 'Arial', bold: true, italic: true, fixedHeight: 2.5, widthFactor: 0.85, oblique: 0.2, backwards: true, upsideDown: true });
    const command = textStyleCreateCommand('Style', table(document, STYLES), spec, 0x500, null, APPS) as Command;
    const next = applied(document, command);
    const style = next.textStyles.get('Survey')!;
    expect([style.filename, style.height, style.width, style.obliqueAngle, style.mirrorFlag]).toEqual(['arial.ttf', 2.5, 0.85, 0.2, 6]);
    const record = toRecords(next).records.get('500')!;
    expect(textStyleSpecOf(record, APPS)).toEqual(spec);
  });

  it('refuses a name a style cannot have or has', () => {
    const document = existing();
    expect(textStyleCreateCommand('Style', table(document, STYLES), textStyleSpec({ name: 'Standard' }), 0x501)).toEqual({ refused: 'duplicate' });
    expect(textStyleCreateCommand('Style', table(document, STYLES), textStyleSpec({ name: 'a:b' }), 0x501)).toEqual({ refused: 'invalid' });
  });

  it('changes a style and leaves the rest of it; italic and bold are only in the typeface data', () => {
    const document = existing();
    const made = applied(document, textStyleCreateCommand('Style', table(document, STYLES), textStyleSpec({ name: 'Plan', font: 'arial.ttf', typeface: 'Arial' }), 0x502, null, APPS) as Command);
    const record = toRecords(made).records.get('502')!;
    const changed = applied(made, textStyleChangeCommand('Change', ['502', record], { bold: true, widthFactor: 0.9, fixedHeight: 3 }, APPS));
    const next = textStyleSpecOf(toRecords(changed).records.get('502')!, APPS);
    expect(next).toMatchObject({ name: 'Plan', font: 'arial.ttf', typeface: 'Arial', bold: true, italic: false, widthFactor: 0.9, fixedHeight: 3 });
    // No typeface: the data goes.
    const plain = textStyleChangeCommand('Change', ['502', record], { typeface: null }, APPS);
    expect(textStyleSpecOf((plain.operations[0] as { record: RecordObject }).record, APPS).typeface).toBeNull();
  });

  it('renames a style but not Standard; removes one nothing uses, but not Standard or the current one', () => {
    const document = existing();
    const made = applied(document, textStyleCreateCommand('Style', table(document, STYLES), textStyleSpec({ name: 'Plan' }), 0x503) as Command);
    const plan = ['503', toRecords(made).records.get('503')!] as [string, RecordObject];
    const standardRecord = ['11', toRecords(made).records.get('11')!] as [string, RecordObject];
    const renamed = applied(made, textStyleRenameCommand('Rename', table(made, STYLES), plan, 'Layout') as Command);
    expect(renamed.textStyles.get('LAYOUT')).toBeDefined();
    expect(textStyleRenameCommand('Rename', table(made, STYLES), standardRecord, 'X')).toEqual({ refused: 'standard' });
    expect(textStyleRenameCommand('Rename', table(made, STYLES), plan, 'standard')).toEqual({ refused: 'duplicate' });
    expect(textStyleRemovePlan('Remove', table(made, STYLES), standardRecord, 'Plan', 0)).toEqual({ refused: 'standard' });
    expect(textStyleRemovePlan('Remove', table(made, STYLES), plan, 'plan', 0)).toEqual({ refused: 'current' });
    expect(textStyleRemovePlan('Remove', table(made, STYLES), plan, 'Standard', 4)).toEqual({ refused: 'inUse' });
    const removed = applied(made, textStyleRemovePlan('Remove', table(made, STYLES), plan, 'Standard', 0) as Command);
    expect(removed.textStyles.get('Plan')).toBeNull();
  });

  it('sets the current style as a header member, which undo restores', () => {
    const command = currentTextStyleCommand('Style', { $t: 'CadHeader', currentTextStyleName: 'Standard' }, 'Plan');
    expect(command.operations).toEqual([{ op: 'header', set: { currentTextStyleName: 'Plan' }, unset: [] }]);
    expect(command.inverses).toEqual([{ op: 'header', set: { currentTextStyleName: 'Standard' }, unset: [] }]);
  });
});

describe('a text\'s size on paper (D1)', () => {
  it('is given in mm and drawn at that size times the scale, as a print-size symbol is', () => {
    expect(paperToWorld(2.5, 500)).toBe(1.25);
    expect(worldToPaper(1.25, 500)).toBe(2.5);
    const text = new TextEntity();
    setPaperHeight(text, 2.5, 500);
    expect(text.height).toBe(1.25);
    expect(paperHeightOf(text)).toEqual({ mm: 2.5, scale: 500 });
    expect(readKeyValues(text, STYLE_APP).get('size')).toBe('print');
  });

  it('follows the scale when it changes, an MTEXT\'s box with it; a text in metres does not', () => {
    const text = new TextEntity();
    setPaperHeight(text, 2.5, 500);
    expect(rescalePaperText(text, 250)).toBe(true);
    expect(text.height).toBe(0.625);
    expect(paperHeightOf(text)).toEqual({ mm: 2.5, scale: 250 });
    expect(rescalePaperText(text, 250)).toBe(false);
    const mtext = new MText();
    mtext.rectangleWidth = 40;
    setPaperHeight(mtext, 3, 500);
    rescalePaperText(mtext, 1000);
    expect(mtext.height).toBe(3);
    expect(mtext.rectangleWidth).toBe(80);
    const plain = new TextEntity();
    plain.height = 2;
    expect(rescalePaperText(plain, 100)).toBe(false);
    expect(plain.height).toBe(2);
  });

  it('a height given by hand is in metres again', () => {
    const text = new TextEntity();
    setPaperHeight(text, 2.5, 500);
    clearPaperHeight(text);
    expect(paperHeightOf(text)).toBeNull();
    expect(text.height).toBe(1.25);
    expect(rescalePaperText(text, 100)).toBe(false);
  });
});

void AttributeDefinition;
