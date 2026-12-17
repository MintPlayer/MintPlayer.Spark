import {
  blockCreateCommand,
  blockReplaceCommand,
  blocksInCreationOrder,
  shapeRemapper,
  type BlockSpec,
  type ClipboardBlock,
  type ClipboardPayload,
  type Command,
  type CurrentBlock,
  type HeadTargets,
  type Operation,
  type RecordObject,
  type RecordValue,
} from '@mintplayer/mercator-cad';

// The blocks a paste creates (styles PRD D45): a shape that inserts a block the drawing lacks travels with the block's
// definition, and the paste makes the block first, a nested block before the block that inserts it, so the copied inserts
// find it. Apart from the worker so that it can be tested.

/** What the worker lends the creation. */
export interface BlockCreation {
  readonly payload: ClipboardPayload;
  /** The blocks of the payload the drawing lacks (`missingHeads(...).blocks`). */
  readonly missing: readonly ClipboardBlock[];
  /** The target's handles by kind and upper-cased name; the blocks made are added to `blocks`. */
  readonly targets: { readonly [kind in keyof HeadTargets]: Map<string, string> };
  readonly commandName: string;
  /** The block record table's handle and record as the drawing holds it now. */
  readonly table: readonly [string, RecordObject];
  /** The handle of layer 0, which a block's own BLOCK and ENDBLK sit on. */
  readonly layerZero: string;
  /**
   * The drawing's blocks the payload's definitions of the same name replace, by upper-cased name (`currentBlocks`): a PCB design's
   * update from the library (followups PRD D3). Each keeps its handles, so every INSERT of it shows the new definition.
   */
  readonly redefine?: ReadonlyMap<string, CurrentBlock>;
  take(): number;
  /**
   * The saves' bookkeeping: the table changed (it came from the server), and a head record, or a block's entity record, was
   * made: `entity` is the entity it travels with, or its own handle for the entity itself.
   */
  loadedHead(handle: string): void;
  placedHead(handle: string): void;
  placedEntity(handle: string, blockHandle: string, entity: string): void;
}

const compose = (name: string, first: Command, second: Command): Command => ({
  name,
  operations: [...first.operations, ...second.operations],
  inverses: [...second.inverses, ...first.inverses],
});

/** The block record table's record as the open document's table stands: its entries by name and in order (§5.37). */
export function blockTableRecord(original: RecordObject, entries: readonly { readonly handle: number; readonly name: string }[]): RecordObject {
  const items: RecordValue[] = entries.map((entry) => ({ $h: entry.handle.toString(16).toUpperCase() }));
  const pairs: [string, RecordValue][] = entries.map((entry, index) => [entry.name.toUpperCase(), index]);
  return { ...original, items, byName: { $m: pairs } };
}

/**
 * The command that creates the missing blocks with their definitions, or null when there are none to make. The shapes' records
 * are remapped to the drawing's layers, linetypes and blocks; a block the drawing already has is not touched (its own wins), but
 * where the caller asks to `redefine` it: then its shapes are the payload's.
 */
export function createBlocks(context: BlockCreation): Command | null {
  let command: Command | null = null;
  let table = context.table;
  // `blockCreateCommand` gives the records their handles; until then their keys are ones no handle of this drawing can be.
  const remap = shapeRemapper(context.payload.heads, context.targets, (handle) => `~${handle}`);
  const missing = new Set(context.missing.map((block) => block.name.toUpperCase()));
  const redefined = context.payload.heads.blocks.filter((block) => !missing.has(block.name.toUpperCase()) && context.redefine?.has(block.name.toUpperCase()) === true);
  for (const block of blocksInCreationOrder([...context.missing, ...redefined])) {
    const shapes = (block.entities ?? []).map(remap);
    const spec: BlockSpec = { name: block.name, base: block.base, shapes, layer: context.layerZero, keepLayers: true };
    const current = missing.has(block.name.toUpperCase()) ? undefined : context.redefine?.get(block.name.toUpperCase());
    if (current !== undefined) {
      const replaced = blockReplaceCommand(context.commandName, current, spec, context.take, {});
      // The block's record and its BLOCK are the head's, as they were; the new shapes, each with what travels with it, are the
      // block's entity cell's.
      const blockHandle = current.record[0];
      let entity = '';
      replaced.operations.slice(2).forEach((operation) => {
        if (operation.op !== 'put') return;
        if (operation.record['$k'] !== undefined) entity = operation.handle;
        context.placedEntity(operation.handle, blockHandle, entity);
      });
      context.targets.blocks.set(block.name.toUpperCase(), blockHandle);
      command = command === null ? replaced : compose(context.commandName, command, replaced);
      continue;
    }
    const made = blockCreateCommand(context.commandName, table, spec, context.take, {});
    if ('refused' in made) continue;
    const tableOperation = made.operations[0];
    if (tableOperation.op === 'put') table = [table[0], tableOperation.record];
    const blockOperation = made.operations[1];
    if (blockOperation.op !== 'put') continue;
    const blockHandle = blockOperation.handle;
    context.targets.blocks.set(block.name.toUpperCase(), blockHandle);
    context.loadedHead(context.table[0]);
    // The table, the block record, BLOCK and ENDBLK are the head's; each shape's records, the entity's first, are the block's
    // entity cell's.
    let entity = '';
    made.operations.forEach((operation: Operation, index: number) => {
      if (operation.op !== 'put' || index === 0) return;
      if (index < 4) {
        context.placedHead(operation.handle);
        return;
      }
      if (operation.record['$k'] !== undefined) entity = operation.handle;
      context.placedEntity(operation.handle, blockHandle, entity);
    });
    command = command === null ? made : compose(context.commandName, command, made);
  }
  return command;
}
