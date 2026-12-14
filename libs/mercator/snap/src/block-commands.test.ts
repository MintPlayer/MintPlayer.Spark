import { describe, expect, it } from 'vitest';
import { settle, typed } from './command-drive.testing';
import { CommandSession, type CommandHost, type CommandRun, type Modification } from './command-session';
import { BLOCK_COMMANDS } from './block-commands';
import { attributeSpec, type AttributeSpec } from './attributes';
import type { BlockInfo } from './block-plans';
import { SelectionSet } from './selection';
import { TEXT_STYLE_COMMANDS } from './text-style-commands';
import { textStyleSpec } from './text-styles';

// The commands of blocks, attributes and text styles (annotation PRD F1, D17, D2): their prompts, and the ops they hand the worker.

const attribute = (over: Partial<AttributeSpec>): AttributeSpec => attributeSpec(over);
const block = (name: string, attributes: AttributeSpec[] = [], nested: string[] = []): BlockInfo => ({ name, base: [0, 0], attributes, nested, uses: 0 });

interface Setup {
  blocks?: BlockInfo[];
  owner?: string | null;
  styles?: { name: string; fixedHeight: number }[];
  selected?: string[];
  fields?: boolean;
}

async function run(list: readonly { id: string; run: CommandRun }[], id: string, steps: ((s: CommandSession) => unknown)[], setup: Setup = {}) {
  const modified: { name: string; entities: readonly unknown[]; change: Modification }[] = [];
  const said: string[] = [];
  const asked: string[] = [];
  const host: CommandHost = {
    draw: () => undefined,
    modify: (name, entities, change) => modified.push({ name, entities, change }),
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection: new SelectionSet(),
    say: (message) => said.push(message),
    apply: () => undefined,
    blocks: () => setup.blocks ?? [],
    blockOwner: () => setup.owner ?? null,
    textStyles: () => setup.styles ?? [],
    fieldContext: setup.fields ? () => ({ scale: 500, date: new Date(2026, 0, 1), coordinateSystem: null, sheetNumber: null, sheetName: null, drawingName: null, sheetCount: null }) : undefined,
  };
  const command = list.find((c) => c.id === id);
  expect(command, id).toBeDefined();
  const session = new CommandSession(id, command!.run, host);
  for (const step of steps) {
    await settle();
    if (session.request !== null) asked.push(`${session.request.prompt ?? ''}`);
    step(session);
  }
  await session.ended;
  return { modified, said, asked, session };
}

const blocks = (id: string, steps: ((s: CommandSession) => unknown)[], setup?: Setup) => run(BLOCK_COMMANDS, id, steps, setup);

describe('INSERT (D17)', () => {
  const sign = block('SIGN', [attribute({ tag: 'NAME', prompt: 'Name of the sign', value: 'none' }), attribute({ tag: 'FIXED', constant: true }), attribute({ tag: 'PRE', preset: true }), attribute({ tag: 'NR', value: '1', verify: true })]);

  it('asks the point, then the values in order with the definition\'s prompt and default, skipping constant and preset ones', async () => {
    const { modified, asked } = await blocks('insertBlock', [typed('SIGN'), typed('5,6'), typed('Stop'), typed(''), typed('')], { blocks: [sign] });
    expect(asked).toEqual(['blockChoose', 'blockInsertPoint', 'attributeValue', 'attributeValue', 'attributeVerify']);
    expect(modified).toHaveLength(1);
    expect(modified[0].change).toMatchObject({ kind: 'block', op: { op: 'insert', name: 'SIGN', spec: { at: [5, 6], scale: 1, rows: 1, columns: 1, values: { NAME: 'Stop', NR: '1' } } } });
  });

  it('takes the Scale, Rotate and Array options before the point', async () => {
    const plain = block('PLAIN');
    const { modified } = await blocks('insertBlock', [typed('plain'), typed('S'), typed('2'), typed('A'), typed('2'), typed('3'), typed('4'), typed('5'), typed('0,0')], { blocks: [plain] });
    expect(modified[0].change).toMatchObject({ op: { op: 'insert', name: 'PLAIN', spec: { scale: 2, rows: 2, columns: 3, rowSpacing: 4, columnSpacing: 5 } } });
  });

  it('says an unknown name and asks again; Enter ends it', async () => {
    const { modified, said } = await blocks('insertBlock', [typed('NOPE'), typed('')], { blocks: [sign] });
    expect(said).toEqual(['blockUnknown']);
    expect(modified).toEqual([]);
  });

  it('refuses a block that holds the block being edited', async () => {
    const outer = block('OUTER', [], ['INNER']);
    const inner = block('INNER');
    const { modified, said } = await blocks('insertBlock', [typed('OUTER')], { blocks: [outer, inner], owner: 'INNER' });
    expect(said).toEqual(['blockInsideItself']);
    expect(modified).toEqual([]);
  });
});

describe('BLOCK, rename, purge (D17)', () => {
  it('rename checks the new name as a block name: taken, reserved, then accepted', async () => {
    const { modified, said } = await blocks('blockRename', [typed('A'), typed('B'), typed('*Model_Space'), typed('C')], { blocks: [block('A'), block('B')] });
    expect(said).toEqual(['blockNameDuplicate', 'blockNameReserved']);
    expect(modified[0].change).toEqual({ kind: 'block', op: { op: 'rename', name: 'A', to: 'C' } });
  });

  it('purge asks for the block and hands the removal over', async () => {
    const { modified } = await blocks('blockPurge', [typed('a')], { blocks: [block('A')] });
    expect(modified[0].change).toEqual({ kind: 'block', op: { op: 'remove', name: 'A' } });
  });

  it('purge says what keeps a block: an insert, or another block', async () => {
    const used: BlockInfo = { ...block('USED'), uses: 2 };
    const { modified, said } = await blocks('blockPurge', [typed('USED')], { blocks: [used] });
    expect(said).toEqual(['blockInUse']);
    expect(modified).toEqual([]);
    const held = await blocks('blockPurge', [typed('INNER')], { blocks: [block('INNER'), block('OUTER', [], ['INNER'])] });
    expect(held.said).toEqual(['blockHeld']);
  });

  it('base asks the block, the new base point and whether the look stays', async () => {
    const { modified } = await blocks('blockBase', [typed('A'), typed('3,4'), typed('N')], { blocks: [block('A')] });
    expect(modified[0].change).toEqual({ kind: 'block', op: { op: 'base', name: 'A', base: [3, 4], keepLook: false } });
  });
});

describe('ATTDEF and the other attribute commands (D17)', () => {
  it('ATTDEF takes the dialog\'s definition, then asks the point', async () => {
    const { modified, said } = await blocks('attdef', [(s) => s.submit(attributeSpec({ tag: 'NAME' })), typed('1,2')]);
    expect(said).toEqual([]);
    expect(modified[0].change).toMatchObject({ kind: 'attribute', op: { op: 'define', spec: { tag: 'NAME', at: [1, 2] } } });
  });

  it('ATTDEF says an empty tag or one with a space, and ends', async () => {
    const empty = await blocks('attdef', [(s) => s.submit(attributeSpec({ tag: '' }))]);
    expect(empty.said).toEqual(['attributeTagEmpty']);
    const space = await blocks('attdef', [(s) => s.submit(attributeSpec({ tag: 'A B' }))]);
    expect(space.said).toEqual(['attributeTagSpace']);
    expect(space.modified).toEqual([]);
  });

  it('UPDATEFIELD says so when the drawing has no sheet to take values from', async () => {
    const { said, modified } = await blocks('updateField', []);
    expect(said).toEqual(['fieldsNoContext']);
    expect(modified).toEqual([]);
  });
});

describe('STYLE and TEXTSTYLE (D2)', () => {
  const styles = (id: string, steps: ((s: CommandSession) => unknown)[], setup?: Setup) => run(TEXT_STYLE_COMMANDS, id, steps, setup);

  it('TEXTSTYLE sets the current style by name, and says an unknown one', async () => {
    const setup = { styles: [{ name: 'Standard', fixedHeight: 0 }, { name: 'Survey', fixedHeight: 0 }] };
    const { modified, said } = await styles('textStyleCurrent', [typed('nope'), typed('survey')], setup);
    expect(said).toEqual(['textStyleUnknown']);
    expect(modified[0].change).toMatchObject({ kind: 'textStyle', ops: [{ op: 'current', name: 'Survey' }] });
  });

  it('STYLE hands over the ops the dialog answers', async () => {
    const fine = [{ op: 'create', spec: textStyleSpec({ name: 'Plan' }) }];
    const { modified, said } = await styles('textStyle', [(s) => s.submit(fine)], { styles: [] });
    expect(said).toEqual([]);
    expect(modified[0].change).toEqual({ kind: 'textStyle', ops: fine });
  });

  it('STYLE says a name a style cannot have, and hands nothing over', async () => {
    const { modified, said } = await styles('textStyle', [(s) => s.submit([{ op: 'create', spec: textStyleSpec({ name: 'a:b' }) }])], { styles: [] });
    expect(said).toEqual(['textStyleNameInvalid']);
    expect(modified).toEqual([]);
  });
});
