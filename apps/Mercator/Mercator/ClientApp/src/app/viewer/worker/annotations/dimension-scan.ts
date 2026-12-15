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
import type { Operation, RecordObject } from '@mintplayer/mercator-cad';
import { placedCopies, type PlacedCopy } from '../../styles/placed-copies';
import type { StylesHost } from '../../styles/styles-host';
import { associationOfRecord, associationOfRecords, dimensionOfRecord, readEnds } from './association-link';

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
    if (data !== null) found.push({ handle, copy, data, association: associationOfRecords(copy.records, readEnds(entity)) });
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

/** The "cell" of a dimension this session made or changed and that no cell holds yet: the edit layer, which every scan reads anyway. */
export const EDIT_LAYER = -1;

/**
 * What each cell follows (annotation PRD D6), kept in memory for every cell that was ever noted, loaded or not, so that moving 1,000
 * shapes of a drawing of a million asks for the few cells whose dimensions follow them, and reads no other. It is filled
 *   - when a cell loads: `noteCellText` reads only the lines of DIMASSOC records, which name the dimension and its shapes (no dimension
 *     and no shape is parsed);
 *   - after every command, an undo and a redo: `noteOperations` with the operations that were applied (or the inverses that were);
 *   - after another person's change: the cell's text is read again with `noteCellText`, which replaces what was noted of it.
 * A cell that was never noted is not known to hold no dimensions, so `cellsToScan` always includes it.
 */
export class FollowIndex {
  private readonly cells = new Map<number, ReferenceIndex>();
  private readonly dimensionCell = new Map<string, number>();
  private readonly assocDimension = new Map<string, string>();

  /** The dimensions of a cell with what they follow, replacing what was noted of it. */
  noteCell(cell: number, dimensions: readonly { handle: string; association: Association | null }[]): void {
    for (const [handle, at] of this.dimensionCell) if (at === cell) this.dimensionCell.delete(handle);
    this.cells.set(cell, new ReferenceIndex());
    for (const { handle, association } of dimensions) this.note(cell, handle, association);
  }

  /** The cell's text as the server has it: reads the lines of DIMASSOC records only. Returns how many lines it parsed. */
  noteCellText(cell: number, text: string): number {
    const found: { handle: string; association: Association | null; assoc: string }[] = [];
    let parsed = 0;
    for (const line of text.split('\n')) {
      if (!line.includes('"DimAssoc"')) continue;
      parsed++;
      const [assoc, record] = JSON.parse(line) as [string, RecordObject];
      const dimension = record.$t === 'DimAssoc' ? dimensionOfRecord(record) : null;
      if (dimension !== null) found.push({ handle: dimension, association: associationOfRecord(record), assoc });
    }
    this.noteCell(cell, found);
    for (const { handle, assoc } of found) this.assocDimension.set(assoc, handle);
    return parsed;
  }

  /** One dimension changed what it follows (made, dissociated, erased with null). */
  note(cell: number, handle: string, association: Association | null): void {
    const index = this.cells.get(cell) ?? new ReferenceIndex();
    index.set(handle, association);
    this.cells.set(cell, index);
    this.dimensionCell.set(handle, cell);
  }

  /**
   * The operations a command, an undo or a redo applied. `cellOf` is the cell number a handle was saved in (the dimension's, which is
   * where its DIMASSOC travels), or null for one the edit layer holds.
   */
  noteOperations(operations: readonly Operation[], cellOf: (handle: string) => number | null): void {
    for (const operation of operations) {
      if (operation.op === 'remove') {
        const dimension = this.assocDimension.get(operation.handle);
        if (dimension === undefined) continue;
        this.assocDimension.delete(operation.handle);
        this.note(this.dimensionCell.get(dimension) ?? EDIT_LAYER, dimension, null);
      } else if (operation.op === 'put' && operation.record.$t === 'DimAssoc') {
        const dimension = dimensionOfRecord(operation.record);
        if (dimension === null) continue;
        this.assocDimension.set(operation.handle, dimension);
        this.note(cellOf(dimension) ?? this.dimensionCell.get(dimension) ?? EDIT_LAYER, dimension, associationOfRecord(operation.record));
      }
    }
  }

  summaries(): CellReferences[] {
    return [...this.cells].map(([cell, index]) => ({ cell, shapes: index.shapes() }));
  }

  /** The cells that hold dimensions following any of these shapes: the ones to load first. */
  cellsFor(changed: Iterable<string>): number[] {
    return cellsToLoad(this.summaries(), changed);
  }

  /**
   * The cells a scan for the dimensions of a change has to read: those whose dimensions follow a changed shape, the cells of changed
   * dimensions (an erased one frees its shapes), and every cell never noted, since nothing is known of those.
   */
  cellsToScan(changed: Iterable<string>, cellCount: number): ReadonlySet<number> {
    const ids = [...changed];
    const cells = new Set(this.cellsFor(ids));
    for (const id of ids) {
      const own = this.dimensionCell.get(id);
      if (own !== undefined) cells.add(own);
    }
    for (let cell = 0; cell < cellCount; cell++) if (!this.cells.has(cell)) cells.add(cell);
    return cells;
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

