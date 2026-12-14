import { ANNOT_APP, overrideRecordsOf, overridesFromCad, type AnnotContext, type DimensionData } from '@mintplayer/mercator-annotate';
import { Dimension, dimensionOverridesOf, readKeyValues } from '@mintplayer/mercator-cad';
import { annotEntitiesOfBlock } from './block-reader';
import {
  cellsToLoad,
  dimensionDataOf,
  ReferenceIndex,
  typedNumberMarks,
  typedNumberRows,
  planFollow,
  type CellReferences,
  type FollowPlan,
  type TypedNumberRow,
} from '@mintplayer/mercator-snap';
import type { Association, ShapeLookup } from '@mintplayer/mercator-annotate';
import { placedCopies, type PlacedCopy } from '../../styles/placed-copies';
import type { StylesHost } from '../../styles/styles-host';
import { readAssociation } from './association-link';

// The dimensions of the drawing, found by scanning the cells as the ATTSYNC scan does (a drawing is only partly in memory): the rows of
// the typed numbers' panel, the marks on the screen, and the references that make a dimension follow its shapes (annotation PRD D6, D23).

const KINDS = ['DimensionLinear', 'DimensionAligned', 'DimensionAngular2Line', 'DimensionAngular3Pt', 'DimensionRadius', 'DimensionDiameter', 'DimensionOrdinate', 'DimensionArc'] as const;

export const TYPED_SETTLED = 'typedSettled';

export interface FoundDimension {
  readonly handle: string;
  readonly copy: PlacedCopy;
  readonly data: DimensionData;
  readonly association: Association | null;
}

/** Every dimension of the drawing, as plain data with its handle for an id, whether its typed number was settled, and what it follows. */
export async function scanDimensions(host: StylesHost, onlyCells?: ReadonlySet<number>): Promise<FoundDimension[]> {
  const document = host.view.builder.entities([]).document;
  const copies = await placedCopies(
    host,
    KINDS.map((kind) => `"${kind}"`),
    (record) => (KINDS as readonly string[]).includes(String(record.$t)),
    onlyCells,
  );
  const found: FoundDimension[] = [];
  for (const copy of copies) {
    const entity = copy.entity;
    if (!(entity instanceof Dimension)) continue;
    const handle = copy.records[0][0];
    const settled = readKeyValues(entity, ANNOT_APP).get(TYPED_SETTLED) === true;
    // The old look (D28): the stored block as plain entities, and the dimension's own overrides as DSTYLE pairs.
    const own = dimensionOverridesOf(entity, document);
    const data = dimensionDataOf(entity, {
      id: handle,
      typedSettled: settled ? true : undefined,
      storedBlock: annotEntitiesOfBlock(entity.block),
      overrides: own.codes.length > 0 ? overrideRecordsOf(overridesFromCad(own)) : undefined,
    });
    if (data !== null) found.push({ handle, copy, data, association: readAssociation(entity) });
  }
  return found;
}

/** The rows of the typed numbers' panel and the marks the screen shows, for all dimensions of the drawing (D23). */
export async function typedNumberPanel(host: StylesHost, drawingUnitMeters: number): Promise<{ rows: TypedNumberRow[]; marks: ReturnType<typeof typedNumberMarks> }> {
  const found = await scanDimensions(host);
  const rows = typedNumberRows(
    found.map(({ data }) => data),
    { drawingUnitMeters },
  );
  return { rows, marks: typedNumberMarks(rows) };
}

// ---- Following ----

/**
 * What each cell follows, filled as the cell loads (the worker calls `noteCell` with the dimensions of the cell's records) and kept
 * in memory for every cell, loaded or not: `cellsToLoad` then names the cells a change makes it necessary to load.
 */
export class FollowIndex {
  private readonly cells = new Map<number, ReferenceIndex>();

  /** The dimensions of a cell with what they follow, replacing what was noted of it. */
  noteCell(cell: number, dimensions: readonly { handle: string; association: Association | null }[]): void {
    const index = new ReferenceIndex();
    for (const { handle, association } of dimensions) index.set(handle, association);
    this.cells.set(cell, index);
  }

  /** One dimension changed what it follows (made, dissociated, erased with null). */
  note(cell: number, handle: string, association: Association | null): void {
    const index = this.cells.get(cell) ?? new ReferenceIndex();
    index.set(handle, association);
    this.cells.set(cell, index);
  }

  summaries(): CellReferences[] {
    return [...this.cells].map(([cell, index]) => ({ cell, shapes: index.shapes() }));
  }

  /** The cells that hold dimensions following any of these shapes: the ones to load first. */
  cellsFor(changed: Iterable<string>): number[] {
    return cellsToLoad(this.summaries(), changed);
  }

  /** The dimensions, over every cell noted, that follow any of these shapes. */
  dependentsOf(changed: Iterable<string>): string[] {
    const ids = [...changed];
    return [...new Set([...this.cells.values()].flatMap((index) => index.dependents(ids)))];
  }
}

/**
 * The plans for the dimensions that follow the changed shapes, from the dimensions found. A plan carries the moved definition
 * points, the block to write and whether it will look different. The worker writes them in the same command as the shapes' move.
 */
export function followPlans(found: readonly FoundDimension[], changed: ReadonlySet<string>, lookup: ShapeLookup, context: AnnotContext): FollowPlan[] {
  const inputs = found.flatMap(({ handle, data, association }) => (association === null ? [] : [{ handle, dimension: data, association, stored: data.storedBlock }]));
  return planFollow(inputs, changed, lookup, context);
}

