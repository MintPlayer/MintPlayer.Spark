import type { AnnotEntity } from '@mintplayer/mercator-annotate';
import { blockCreateCommand, eraseCommand, newEntitiesCommand, numberParts, type BlockRecord, type Command, type Entity, type RecordObject } from '@mintplayer/mercator-cad';
import { currentBlocks } from '../../styles/block-records';
import { placeBlock } from '../../styles/styles-apply';
import { cadEntityOf } from './annotation-entities';
import type { Work } from './apply-annotate';

// The blocks that the annotation objects are made of (annotation PRD D4, D8): the anonymous `*D<n>` block of a dimension, the
// `*U<n>` block of a table, a legend, a north arrow or a scale bar, and the arrow blocks the builder defines. One command makes them.

/** The records of detached shapes as a block takes them: each shape's records, its own first. */
export function shapesOf(entities: readonly Entity[]): [string, RecordObject][][] {
  const shapes: [string, RecordObject][][] = [];
  for (const operation of newEntitiesCommand('Block', entities).operations) {
    if (operation.op !== 'put') continue;
    if (typeof operation.record['$k'] === 'number' || shapes.length === 0) shapes.push([[operation.handle, operation.record]]);
    else shapes[shapes.length - 1].push([operation.handle, operation.record]);
  }
  return shapes;
}

/** A new block of these shapes in the drawing, in the command: returns its name. Null when the table refuses the name. */
export function newBlock(work: Work, name: string, specs: readonly AnnotEntity[]): boolean {
  const { host } = work;
  const { view } = host;
  const document = work.document;
  const entities: Entity[] = [];
  for (const spec of specs) {
    const entity = cadEntityOf(spec, document);
    if (entity === null) continue;
    entity.handle = view.seed.take();
    numberParts(entity, view.seed);
    entities.push(entity);
  }
  const layer = [...view.layerRecords].find(([, record]) => record.$t === 'Layer' && record['name'] === '0')?.[0];
  const table = view.styles.tables.get(view.styles.blockTable);
  if (layer === undefined || table === undefined) return false;
  // The table refuses a name with `*`, which an anonymous block (`*D1`) has: made under a plain name and named as AutoCAD does after.
  const plain = name.startsWith('*') ? `Anonymous${name.slice(1)}` : name;
  const created = blockCreateCommand(work.request.name, [view.styles.blockTable, table], { name: plain, base: [0, 0], shapes: shapesOf(entities), layer }, () => view.seed.take(), {}, view.styles.appIds);
  if ('refused' in created) return false;
  const made = plain === name ? created : renamedBlock(created, plain, name);
  placeBlock(view, made);
  host.prepare(made);
  work.join(made);
  return true;
}

/** The arrow blocks the drawing lacks, as the builder defines them. */
export function ensureBlocks(work: Work, blocks: ReadonlyMap<string, AnnotEntity[]>): void {
  for (const [name, entities] of blocks) if (work.document.blockRecords.get(name) === null) newBlock(work, name, entities);
}

/** The next free name `*D<n>` of an anonymous dimension block. */
export function freeBlockName(work: Work, taken: Set<string>, prefix = 'D'): string {
  let n = 1;
  const exists = (name: string): boolean => taken.has(name) || work.document.blockRecords.get(name) !== null;
  while (exists(`*${prefix}${n}`)) n++;
  taken.add(`*${prefix}${n}`);
  return `*${prefix}${n}`;
}


/** The command with the block named `plain` named `name` instead: in its record and in the block table's index of names. */
export function renamedBlock(command: Command, plain: string, name: string): Command {
  const operations = command.operations.map((operation) => {
    if (operation.op !== 'put') return operation;
    const { record } = operation;
    if (record.$t === 'BlockRecord' && record['name'] === plain) return { ...operation, record: { ...record, name } };
    const byName = record['byName'] as { $m?: [string, number][] } | undefined;
    if (byName?.$m !== undefined) return { ...operation, record: { ...record, byName: { $m: byName.$m.map(([key, at]) => [key === plain.toUpperCase() ? name.toUpperCase() : key, at] as [string, number]) } } };
    return operation;
  });
  return { ...command, operations };
}

/**
 * A leader (LEADER, MLEADER) as the drawing's own shapes: its line, arrow and text, with the arrow blocks it needs, tied together by
 * one `leaderId` in Mercator's xdata. The other ops (text, arrows, style) are not here yet and return false.
 */
export async function applyLeader(host: StylesHost, request: ModifyRequest, op: LeaderOp, context: DimensionContext): Promise<boolean> {
  if (op.op !== 'create' && op.op !== 'createMulti') return false;
  const work = new Work(host, request, context);
  const built = op.op === 'create' ? buildLeader(op.input, context.annot) : buildMultiLeader(op.input, context.annot);
  ensureBlocks(work, built.blocks);
  const id = `leader:${host.view.seed.take().toString(16).toUpperCase()}`;
  work.add(built.entities, () => ({ leaderId: id }));
  await work.finish();
  return true;
}

/** The shapes of a block taken away and these put in their place, in the command (a dimension's block, a table's). */
export async function replaceBlockShapes(work: Work, block: BlockRecord, specs: readonly AnnotEntity[]): Promise<void> {
  const handle = block.handle.toString(16).toUpperCase();
  const current = (await currentBlocks(work.host, [handle])).get(handle);
  if (current !== undefined && current.shapes.length > 0) work.join(eraseCommand(work.request.name, current.shapes));
  const fresh: Entity[] = [];
  for (const spec of specs) {
    const shape = cadEntityOf(spec, work.document);
    if (shape === null) continue;
    shape.handle = work.host.view.seed.take();
    shape.owner = block;
    shape.layer = work.document.layers.get('0') ?? null;
    numberParts(shape, work.host.view.seed);
    fresh.push(shape);
  }
  if (fresh.length === 0) return;
  const made = newEntitiesCommand(work.request.name, fresh);
  work.host.placeNew(handle, work.document, fresh, made.operations);
  work.join(made);
}
