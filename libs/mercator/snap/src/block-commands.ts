import { GEOMETRY_TOLERANCE, type Vec2 } from '@mintplayer/mercator-core';
import { attributeSpec, attributeTagRefusal, type AttributeSpec } from './attributes';
import { blockNameMessage, blockNameRefusal, mayInsert, type NestedBlocks } from './block-names';
import { holders, insertSpec, type BlockInfo, type InsertSpec, type MakeBlockMode } from './block-plans';
import { isOption, isPoint, type CommandIo, type CommandOption } from './command-session';
import type { ModifyCommand } from './modify-commands';
import type { TitleBlockField } from './title-block';

// The commands of blocks and attributes (annotation PRD F1, D11, D17, milestone M6). Each asks as the drafting commands do and
// hands the worker one op (`annotation-ops.ts`) that it applies as one undoable command. What only the worker can read (the
// values an insert holds, the texts of a sheet) is asked through a form (`io.dialog`), which the page fills.

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const KEEP = option('keep', 'K');
const CONVERT = option('convert', 'C');
const DELETE = option('delete', 'D');
const SCALE = option('scale', 'S');
const ROTATE = option('rotate', 'R');
const ARRAY = option('array', 'A');
const YES = option('yes', 'Y');
const NO = option('no', 'N');
const NAME = option('name', 'N');
const SELECT = option('select', 'S');

const blocksOf = (io: CommandIo): readonly BlockInfo[] => io.blocks?.() ?? [];
const nestedOf = (io: CommandIo): NestedBlocks => (name) => blocksOf(io).find((block) => block.name.toUpperCase() === name.toUpperCase())?.nested ?? [];

/** A block of the drawing by name (any letter case); Enter ends the command; an unknown name says so and asks again. */
async function chooseBlock(io: CommandIo, prompt: string, usable: (block: BlockInfo) => boolean = () => true): Promise<BlockInfo | null> {
  for (;;) {
    const name = await io.text({ prompt });
    if (name === '') return null;
    const found = blocksOf(io).find((block) => block.name.toUpperCase() === name.toUpperCase());
    if (found === undefined || !usable(found)) io.say('blockUnknown');
    else return found;
  }
}

/** A name for a new block: asked until one is accepted; null when Enter ends it. */
async function newBlockName(io: CommandIo, prompt: string, existing: readonly string[]): Promise<string | null> {
  for (;;) {
    const name = await io.text({ prompt });
    if (name === '') return null;
    const refusal = blockNameRefusal(name, existing);
    if (refusal === null) return name.trim();
    io.say(blockNameMessage(refusal));
  }
}

/**
 * BLOCK (B): the objects, a name, a base point, and what becomes of the objects: [Keep] them, [Convert] them to an insert of the block
 * (the default), or [Delete] them. The name is checked as AutoCAD checks one, and no block of the drawing has it already.
 */
async function makeBlock(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length === 0) return;
  const name = await newBlockName(io, 'blockName', blocksOf(io).map((block) => block.name));
  if (name === null) return;
  const base = await io.point({ prompt: 'blockBase' });
  if (!isPoint(base)) return;
  const mode = await io.choice({ prompt: 'blockMode', options: [KEEP, CONVERT, DELETE], default: 'convert' });
  if (mode === null) return;
  io.modify('makeBlock', entities, { kind: 'block', op: { op: 'make', name, base, mode: mode as MakeBlockMode } });
}

/** The values of a block's attributes, asked in the order of its definitions with each one's prompt and default (D17). */
async function askValues(io: CommandIo, block: BlockInfo): Promise<Record<string, string> | null> {
  const values: Record<string, string> = {};
  for (const attribute of block.attributes) {
    // A constant has no value to give, and a preset takes its default without asking.
    if (attribute.constant || attribute.preset) continue;
    const label = attribute.prompt !== '' ? attribute.prompt : attribute.tag;
    let value = await io.text({ prompt: 'attributeValue', label, default: attribute.value });
    if (value === '') value = attribute.value;
    if (attribute.verify) {
      const again = await io.text({ prompt: 'attributeVerify', label, default: value });
      if (again !== '') value = again;
    }
    values[attribute.tag] = value;
  }
  return values;
}

/**
 * INSERT (I): any block of the drawing. The insertion point, with [Scale], [Rotate] and [Array] (rows, columns and their spacings)
 * to set first; then the attributes' values, one by one (`askValues`). A block that holds the block being edited is refused.
 */
async function insertBlock(io: CommandIo): Promise<void> {
  const owner = io.blockOwner?.() ?? null;
  const block = await chooseBlock(io, 'blockChoose');
  if (block === null) return;
  if (!mayInsert(block.name, owner, nestedOf(io))) {
    io.say('blockInsideItself');
    return;
  }
  const state = { scale: 1, rotation: io.ucs?.().angle ?? 0, rows: 1, columns: 1, rowSpacing: 0, columnSpacing: 0 };
  let at: Vec2 | null = null;
  while (at === null) {
    const answer = await io.point({ prompt: 'blockInsertPoint', options: [SCALE, ROTATE, ARRAY] });
    if (isOption(answer, 'scale')) {
      const scale = await io.length({ prompt: 'blockScale', default: state.scale });
      if (typeof scale === 'number' && Math.abs(scale) > GEOMETRY_TOLERANCE) state.scale = scale;
    } else if (isOption(answer, 'rotate')) {
      const turned = await io.angle({ prompt: 'blockRotation', from: [0, 0], turn: true, default: state.rotation });
      if (typeof turned === 'number') state.rotation = turned;
    } else if (isOption(answer, 'array')) {
      const rows = await io.count({ prompt: 'blockRows', default: state.rows, min: 1, max: 10000 });
      if (typeof rows === 'number') state.rows = rows;
      const columns = await io.count({ prompt: 'blockColumns', default: state.columns, min: 1, max: 10000 });
      if (typeof columns === 'number') state.columns = columns;
      if (state.rows > 1) {
        const step = await io.length({ prompt: 'blockRowSpacing', default: state.rowSpacing });
        if (typeof step === 'number') state.rowSpacing = step;
      }
      if (state.columns > 1) {
        const step = await io.length({ prompt: 'blockColumnSpacing', default: state.columnSpacing });
        if (typeof step === 'number') state.columnSpacing = step;
      }
    } else if (isPoint(answer)) at = answer;
    else return;
  }
  const values = await askValues(io, block);
  if (values === null) return;
  const spec: InsertSpec = insertSpec(at, { ...state, values });
  io.modify('insertBlock', [], { kind: 'block', op: { op: 'insert', name: block.name, spec } });
}

/**
 * BASE (blockBase): a block's base point, picked, and [Yes] to keep how the drawing looks (the block's shapes move with the base
 * point, so no insert shifts) or [No] to leave the shapes, where every insert then shows the block moved.
 */
async function blockBase(io: CommandIo): Promise<void> {
  const block = await chooseBlock(io, 'blockChoose');
  if (block === null) return;
  const base = await io.point({ prompt: 'blockNewBase' });
  if (!isPoint(base)) return;
  const keep = await io.choice({ prompt: 'blockKeepLook', options: [YES, NO], default: 'yes' });
  if (keep === null) return;
  io.modify('blockBase', [], { kind: 'block', op: { op: 'base', name: block.name, base, keepLook: keep === 'yes' } });
}

/** RENAME of a block (REN): the block, then its new name, checked as a new block's name is. */
async function blockRename(io: CommandIo): Promise<void> {
  const block = await chooseBlock(io, 'blockChoose');
  if (block === null) return;
  const others = blocksOf(io).map((b) => b.name).filter((name) => name.toUpperCase() !== block.name.toUpperCase());
  const to = await newBlockName(io, 'blockNewName', others);
  if (to === null) return;
  io.modify('blockRename', [], { kind: 'block', op: { op: 'rename', name: block.name, to } });
}

/** PURGE of a block (PU): a block that nothing uses, neither an insert nor another block, is removed. */
async function blockPurge(io: CommandIo): Promise<void> {
  const block = await chooseBlock(io, 'blockChoose');
  if (block === null) return;
  if (block.uses !== null && block.uses > 0) {
    io.say('blockInUse');
    return;
  }
  if (holders(block.name, blocksOf(io)).length > 0) {
    io.say('blockHeld');
    return;
  }
  io.modify('blockPurge', [], { kind: 'block', op: { op: 'remove', name: block.name } });
}

/**
 * ATTDEF (ATT): the definition's form (tag, prompt, default, style, height, alignment, modes), then where it stands. A tag with a space or
 * no tag is refused here; a tag the block already has is refused by the worker, which knows the block being edited.
 */
async function attributeDefine(io: CommandIo): Promise<void> {
  const styles = io.textStyles?.() ?? [];
  const current = io.currentTextStyle?.() ?? null;
  const fixed = styles.find((s) => s.name.toUpperCase() === (current ?? '').toUpperCase())?.fixedHeight ?? 0;
  const spec = await io.dialog<AttributeSpec>({
    prompt: 'attributeDefinition',
    dialog: 'attributeDefinition',
    data: { spec: attributeSpec({ style: current, ...(fixed > 0 ? { height: fixed } : {}) }), styles, owner: io.blockOwner?.() ?? null },
  });
  if (spec === null) return;
  const refusal = attributeTagRefusal(spec.tag, []);
  if (refusal !== null && refusal !== 'duplicate') {
    io.say(refusal === 'empty' ? 'attributeTagEmpty' : 'attributeTagSpace');
    return;
  }
  const at = await io.point({ prompt: 'attributePoint' });
  if (!isPoint(at)) return;
  // A text that hangs on its alignment point has the picked point there; a left one starts there.
  const aligned = spec.horizontal !== 0 || spec.vertical !== 0;
  io.modify('attdef', [], { kind: 'attribute', op: { op: 'define', spec: { ...spec, at, alignAt: aligned ? at : null } } });
}

/** The definition of one ATTDEF changed: picked, then its form, which the page fills with what it holds. */
async function attributeDefinitionEdit(io: CommandIo): Promise<void> {
  const [picked] = await io.select({ prompt: 'selectAttributeDefinition', single: true });
  if (picked === undefined) return;
  const changes = await io.dialog<Partial<AttributeSpec>>({
    prompt: 'attributeDefinition',
    dialog: 'attributeDefinition',
    data: { handle: picked.handle, styles: io.textStyles?.() ?? [], owner: io.blockOwner?.() ?? null },
  });
  if (changes === null || Object.keys(changes).length === 0) return;
  io.modify('attdefedit', [picked], { kind: 'attribute', op: { op: 'change', changes } });
}

/** ATTEDIT (ATE): the values of one insert's attributes, all at once in a form, as a title block's form needs. */
async function attributeEdit(io: CommandIo): Promise<void> {
  const [picked] = await io.select({ prompt: 'selectInsert', single: true });
  if (picked === undefined) return;
  const values = await io.dialog<Record<string, string>>({ prompt: 'attributeValues', dialog: 'attributeValues', data: { handle: picked.handle } });
  if (values === null || Object.keys(values).length === 0) return;
  io.modify('attedit', [picked], { kind: 'attribute', op: { op: 'fill', values } });
}

/**
 * ATTSYNC: the definitions' changes go through to the inserts of a block: attributes added, removed, moved; values kept.
 * [Name] a block, or [Select] one insert whose block it is.
 */
async function attributeSync(io: CommandIo): Promise<void> {
  const how = await io.choice({ prompt: 'attributeSyncOption', options: [NAME, SELECT], default: 'name' });
  if (how === null) return;
  if (how === 'select') {
    const [picked] = await io.select({ prompt: 'selectInsert', single: true });
    if (picked !== undefined) io.modify('attsync', [picked], { kind: 'attribute', op: { op: 'sync', block: null } });
    return;
  }
  const block = await chooseBlock(io, 'blockChoose', (b) => b.attributes.length > 0);
  if (block !== null) io.modify('attsync', [], { kind: 'attribute', op: { op: 'sync', block: block.name } });
}

/** The values of all the inserts of one block as rows (EATTEXT): the page shows them, and can write them as CSV (`attributesCsv`). */
async function attributeTable(io: CommandIo): Promise<void> {
  const block = await chooseBlock(io, 'blockChoose', (b) => b.attributes.length > 0);
  if (block === null) return;
  await io.dialog<null>({ prompt: 'attributeTable', dialog: 'attributeTable', data: { block: block.name } });
}

/** What the title block form answers (D11): the block's name and the texts that became attributes. */
export interface TitleBlockAnswer {
  readonly name: string;
  readonly fields: readonly TitleBlockField[];
}

/**
 * TITLEBLOCK (D11, D24): the sheet's drawing, then a list of its texts, each with a proposed name, for the user to tick; then the
 * block's base point. The ticked texts become attributes with their content emptied; the rest of the sheet's drawing, but its
 * viewports, is the block, and takes the sheet's place.
 */
async function titleBlock(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectSheetObjects' });
  if (entities.length === 0) return;
  const answer = await io.dialog<TitleBlockAnswer>({ prompt: 'titleBlockTexts', dialog: 'titleBlockTexts', data: { entities } });
  if (answer === null || answer.fields.length === 0) return;
  const existing = blocksOf(io).map((block) => block.name);
  const refusal = blockNameRefusal(answer.name, existing);
  if (refusal !== null) {
    io.say(blockNameMessage(refusal));
    return;
  }
  const base = await io.point({ prompt: 'blockBase' });
  if (!isPoint(base)) return;
  io.modify('titleBlock', entities, { kind: 'block', op: { op: 'titleBlock', name: answer.name.trim(), base, fields: answer.fields, mode: 'convert' } });
}

/**
 * UPDATEFIELD: the attributes that fill themselves in (scale, date, coordinate system, sheet number and name, drawing name, number of
 * sheets) take the sheet's values. The inserts selected, or all the sheet's when Enter.
 */
async function updateFields(io: CommandIo): Promise<void> {
  const context = io.fieldContext?.() ?? null;
  if (context === null) {
    io.say('fieldsNoContext');
    return;
  }
  const entities = await io.select({ prompt: 'selectInsertsOrEnter' });
  io.modify('updatefield', entities, { kind: 'attribute', op: { op: 'updateFields', context } });
}

/** The commands of blocks and attributes, with AutoCAD's aliases where it has them. */
export const BLOCK_COMMANDS: readonly ModifyCommand[] = [
  // PCB PRD S1: a block is never made from PCB shapes; a placed part is the only block a PCB design has.
  { id: 'makeBlock', group: 'draw', aliases: ['B', 'BLOCK'], run: makeBlock, pcb: 'guarded' },
  { id: 'insertBlock', group: 'draw', aliases: ['I', 'INSERT'], run: insertBlock },
  { id: 'blockBase', group: 'modify', aliases: ['BASE'], run: blockBase },
  { id: 'blockRename', group: 'modify', aliases: ['REN', 'RENAME'], run: blockRename },
  { id: 'blockPurge', group: 'modify', aliases: ['PU', 'PURGE'], run: blockPurge },
  { id: 'attdef', group: 'annotate', aliases: ['ATT', 'ATTDEF'], run: attributeDefine },
  { id: 'attdefEdit', group: 'annotate', aliases: [], run: attributeDefinitionEdit },
  { id: 'attedit', group: 'annotate', aliases: ['ATE', 'EATTEDIT'], run: attributeEdit },
  { id: 'attsync', group: 'annotate', aliases: ['ATTSYNC'], run: attributeSync },
  { id: 'attributeTable', group: 'annotate', aliases: ['EATTEXT', 'DATAEXTRACTION'], run: attributeTable },
  { id: 'titleBlock', group: 'annotate', aliases: [], run: titleBlock },
  { id: 'updateField', group: 'annotate', aliases: ['UPDATEFIELD', 'UF'], run: updateFields },
];
