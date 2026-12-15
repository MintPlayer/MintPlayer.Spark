import {
  blockCreateCommand,
  blockDeleteCommand,
  eraseCommand,
  Insert,
  transformEntity,
  translation,
  XYZ,
  type BlockRecord,
  type ClipboardShape,
  type Command,
  type CurrentBlock,
  type Entity,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { entryRenameCommand } from './entry-rename';
import type { Vec2 } from '@mintplayer/mercator-core';
import { attributeDefinitionsOf, attributeSpecOf, fillNewInsert, type AttributeSpec, type StyleLookup } from './attributes';
import { blockNameRefusal, type BlockNameRefusal } from './block-names';

// What blocks do to the drawing (annotation PRD D17, F1): the plans the worker applies, as `Command`s over records (the way a
// style item's block is added, `blockCreateCommand`) and as changes of detached entities (the way a panel edit is). The command
// line's commands (block-commands.ts) hand the worker these ops; the worker reads the records and calls these functions.

/** What the commands and the page know of a block of the drawing: enough to ask for an insert and to preview it. */
export interface BlockInfo {
  readonly name: string;
  readonly base: Vec2;
  /** Its attribute definitions, in order. */
  readonly attributes: readonly AttributeSpec[];
  /** The blocks its INSERTs refer to. */
  readonly nested: readonly string[];
  /** How many INSERTs of it the drawing holds; null where the page cannot tell (a drawing is only partly in memory). */
  readonly uses: number | null;
}

/** The facts of a block record. `uses` comes from the page. */
export function blockInfoOf(record: BlockRecord, uses: number | null = null): BlockInfo {
  const base = record.blockEntity.basePoint;
  return {
    name: record.name,
    base: [base.x, base.y],
    attributes: attributeDefinitionsOf(record).map(attributeSpecOf),
    nested: [...new Set(record.entities.flatMap((entity) => (entity instanceof Insert && entity.block !== null ? [entity.block.name] : [])))],
    uses,
  };
}

/** What happens to the shapes that became a block: they stay, they are replaced by an INSERT of the block, or they go. */
export type MakeBlockMode = 'keep' | 'convert' | 'delete';

/** One undoable step made of several: the operations in order, and the inverses in the opposite order. */
export function joinCommands(name: string, ...commands: readonly Command[]): Command {
  return {
    name,
    operations: commands.flatMap((command) => command.operations),
    inverses: [...commands].reverse().flatMap((command) => command.inverses),
  };
}

/** What the worker gives to make a block from the selection. */
export interface MakeBlockInput {
  readonly name: string;
  readonly base: Vec2;
  /** The selected entities, each with the records that travel with it (`builder.entityRecords`). */
  readonly shapes: readonly ClipboardShape[];
  readonly mode: MakeBlockMode;
  /** The BLOCK_RECORD table as `[handle, record]`, and the names it has. */
  readonly table: readonly [string, RecordObject];
  readonly existing: readonly string[];
  /** The layer the block's own BLOCK and ENDBLK are on: layer 0's handle. */
  readonly layer: string;
  /** New handles. */
  readonly take: () => number;
}

/** The plan to make a block: the command, and whether the worker adds the INSERT of it afterwards (`buildInsert`). */
export interface MakeBlockPlan {
  readonly command: Command;
  /** Mode `convert`: the worker puts an INSERT at the base point. */
  readonly insert: boolean;
}

/**
 * MAKE BLOCK (BLOCK): the block with the selected shapes, named and based; the shapes stay, are replaced by an INSERT, or go,
 * in the same command, so one undo takes it all back. Keeps the shapes' own layers and colours (AutoCAD does). A name that cannot
 * name a block is refused, and so is a name the table has.
 */
export function makeBlockPlan(input: MakeBlockInput): MakeBlockPlan | { readonly refused: BlockNameRefusal } {
  const refusal = blockNameRefusal(input.name, input.existing);
  if (refusal !== null) return { refused: refusal };
  const spec = { name: input.name.trim(), base: input.base, shapes: input.shapes, layer: input.layer, keepLayers: true };
  const created = blockCreateCommand('Make block', input.table, spec, input.take, {});
  if ('refused' in created) return { refused: created.refused };
  if (input.mode === 'keep') return { command: created, insert: false };
  return { command: joinCommands('Make block', created, eraseCommand('Make block', input.shapes)), insert: input.mode === 'convert' };
}

/** How an insert is placed. Angles are radians. */
export interface InsertSpec {
  readonly at: Vec2;
  readonly rotation: number;
  readonly scale: number;
  /** Rows and columns of a MINSERT, with their spacings in drawing units (a row spacing is up, a column spacing right). */
  readonly rows: number;
  readonly columns: number;
  readonly rowSpacing: number;
  readonly columnSpacing: number;
  /** The values of the attributes by tag; an attribute not named takes its definition's default. */
  readonly values: Readonly<Record<string, string>>;
}

/** The plain placement: one insert at a point. */
export const insertSpec = (at: Vec2, over: Partial<InsertSpec> = {}): InsertSpec => ({ at, rotation: 0, scale: 1, rows: 1, columns: 1, rowSpacing: 0, columnSpacing: 0, values: {}, ...over });

/**
 * The INSERT of a block record as the spec says, with the attributes of its definitions filled in by the spec's values. Without
 * handle, owner or layer (`addEntitiesCommand` gives those). The block's record is the drawing's own: apply the command that
 * makes it first.
 */
export function buildInsert(block: BlockRecord, spec: InsertSpec, styles: StyleLookup): Insert {
  const insert = new Insert();
  insert.block = block;
  insert.insertPoint = new XYZ(spec.at[0], spec.at[1], 0);
  insert.rotation = spec.rotation;
  insert.xScale = spec.scale;
  insert.yScale = spec.scale;
  insert.zScale = spec.scale;
  insert.rowCount = Math.max(1, Math.round(spec.rows));
  insert.columnCount = Math.max(1, Math.round(spec.columns));
  insert.rowSpacing = spec.rowSpacing;
  insert.columnSpacing = spec.columnSpacing;
  fillNewInsert(insert, styles, new Map(Object.entries(spec.values)));
  return insert;
}

/** Why a block cannot be changed or removed. */
export type BlockRefusal = BlockNameRefusal | 'unknown' | 'inUse' | 'nested';

/**
 * The BLOCK's base point changed: the block's shapes stay where they are in its own coordinates, so every insert shows the block
 * moved by the difference (AutoCAD's way). To keep how the drawing looks, also move the shapes with `shiftShapes` by the same
 * amount the other way round; see {@link baseShift}.
 */
export function blockBaseCommand(name: string, current: CurrentBlock, base: Vec2): Command {
  const [handle, old] = current.begin;
  return {
    name,
    operations: [{ op: 'put', handle, record: { ...old, basePoint: { $t: 'XYZ', x: base[0], y: base[1], z: 0 } } }],
    inverses: [{ op: 'put', handle, record: old }],
  };
}

/** How far the shapes move so a new base point leaves the look of every insert as it was: the new base minus the old. */
export const baseShift = (from: Vec2, to: Vec2): Vec2 => [to[0] - from[0], to[1] - from[1]];

/** Moves detached shapes (attribute definitions included) by a vector, in place; returns the types it had no rule for. */
export function shiftShapes(shapes: readonly Entity[], by: Vec2): string[] {
  const refused: string[] = [];
  for (const shape of shapes) {
    try {
      transformEntity(shape, translation(by[0], by[1]));
    } catch (error) {
      refused.push(shape.objectName());
    }
  }
  return refused;
}

/**
 * RENAME of a block: its record takes the new name and the table's name index follows, so every INSERT, which refers to the
 * record, keeps working. The same name in another letter case is allowed.
 */
export function blockRenameCommand(name: string, table: readonly [string, RecordObject], current: CurrentBlock, newName: string): Command | { readonly refused: BlockNameRefusal } {
  return entryRenameCommand(name, table, current.record, newName, blockNameRefusal);
}

/**
 * Removes a block nothing uses: refused while the page counts inserts of it (`uses` above 0) or another block holds it. A `uses`
 * of null (the page cannot tell) is the worker's to check before it applies the command.
 */
export function blockRemovePlan(name: string, table: readonly [string, RecordObject], current: CurrentBlock, info: Pick<BlockInfo, 'uses'>, heldBy: readonly string[]): Command | { readonly refused: BlockRefusal } {
  if (info.uses !== null && info.uses > 0) return { refused: 'inUse' };
  if (heldBy.length > 0) return { refused: 'nested' };
  return blockDeleteCommand(name, table, current);
}

/** The names of the blocks that hold `name` among the blocks given, for a removal's refusal. */
export const holders = (name: string, blocks: readonly Pick<BlockInfo, 'name' | 'nested'>[]): string[] =>
  blocks.filter((block) => block.name.toUpperCase() !== name.toUpperCase() && block.nested.some((inner) => inner.toUpperCase() === name.toUpperCase())).map((block) => block.name);
