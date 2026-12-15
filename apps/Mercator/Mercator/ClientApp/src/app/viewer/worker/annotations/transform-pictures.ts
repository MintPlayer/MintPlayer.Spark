import { overrideRecordsOf, overridesFromCad, rebuildDimension, type DimensionData } from '@mintplayer/mercator-annotate';
import { Dimension, dimensionOverridesOf, readKeyValues, type Command, type Entity } from '@mintplayer/mercator-cad';
import { dimensionDataOf, withMeasurement, writeDimension } from '@mintplayer/mercator-snap';
import { ANNOT_APP } from '@mintplayer/mercator-annotate';
import type { StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { ensureBlocks, freeBlockName, newBlock, replaceBlockShapes } from './anonymous-blocks';
import { Work } from './apply-annotate';
import type { DimensionContext } from './apply-dimensions';
import { annotEntitiesOfBlock } from './block-reader';
import { linkedShapes } from './association-link';
import { reactorsOf, relink } from './dimension-links';
import { TYPED_SETTLED, type FoundDimension } from './dimension-scan';

// A dimension that went through a transform has its points in the new place, and its picture is its block, which is still where the
// dimension was (annotation PRD D4, D6, D28, D29). The picture is built again from the new points, with the look the old block had; a copy
// gets a block of its own, never the original's, so that a change of one dimension never changes another.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

/** A dimension as the transform made it, with the entity it was made from (the same records, before the transform). */
export interface TransformedDimension {
  /** The dimension before the transform: the block it was made for is read against it. */
  readonly before: Entity;
  /** The dimension after it (detached from the drawing: the caller makes the command of it). */
  readonly entity: Entity;
  /** A copy, or a paste: its picture is a new block of its own. */
  readonly fresh: boolean;
}

/** The dimension as plain data, with its look read back from its block (D28). */
function dataOf(host: StylesHost, entity: Dimension, id: string): DimensionData | null {
  const document = host.view.builder.entities([]).document;
  const own = dimensionOverridesOf(entity, document);
  return dimensionDataOf(entity, {
    id,
    typedSettled: readKeyValues(entity, ANNOT_APP).get(TYPED_SETTLED) === true ? true : undefined,
    storedBlock: annotEntitiesOfBlock(entity.block),
    overrides: own.codes.length > 0 ? overrideRecordsOf(overridesFromCad(own)) : undefined,
  });
}

/**
 * The commands that give the transformed dimensions their pictures: the blocks of the copies, and the new shapes of the blocks of the
 * ones that only moved. The dimensions' own fields are written here too; their records are the caller's.
 */
export async function dimensionPictures(host: StylesHost, request: ModifyRequest, context: DimensionContext, items: readonly TransformedDimension[], moved: ReadonlySet<string> = new Set()): Promise<Command> {
  const work = new Work(host, request, context);
  const taken = new Set<string>();
  // The shapes the command changes keep their own records: only the others get a reactor taken away.
  const reactors = reactorsOf(work, moved);
  for (const { before, entity, fresh } of items) {
    if (!(before instanceof Dimension) || !(entity instanceof Dimension)) continue;
    const old = dataOf(host, before, 'before');
    const next = dataOf(host, entity, 'after');
    if (old === null || next === null) continue;
    // A dimension moved without the shapes it followed no longer lies on them, and follows nothing from now on (D6, as AutoCAD).
    if (!fresh && linkedShapes(entity).some((shape) => !moved.has(shape))) await relink(work, reactors, { copy: { entity, records: [] } } as unknown as FoundDimension, null);
    const data = withMeasurement(next);
    const result = rebuildDimension(data, old.storedBlock, context.annot, old);
    if (result.looksDifferent) context.onLooksDifferent?.();
    const built = result.result;
    ensureBlocks(work, built.blocks);
    writeDimension(entity, { ...data, textMiddlePoint: data.textUserDefined ? data.textMiddlePoint : built.textMiddlePoint, measurement: built.measurement });
    if (fresh || entity.block === null) {
      const name = freeBlockName(work, taken);
      if (!newBlock(work, name, built.entities)) {
        work.said.push('dimensionBlockRefused');
        continue;
      }
      entity.block = work.document.blockRecords.get(name) ?? null;
    } else {
      await replaceBlockShapes(work, entity.block, built.entities);
    }
  }
  work.join(reactors.command(request.name));
  return work.command;
}
