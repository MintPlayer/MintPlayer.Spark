import { dimensionFromCad, type CadDimensionLike, type DimensionData, type DimensionKind } from '@mintplayer/mercator-annotate';
import {
  Dimension,
  DimensionAligned,
  DimensionAngular2Line,
  DimensionAngular3Pt,
  DimensionArc,
  DimensionDiameter,
  DimensionLinear,
  DimensionOrdinate,
  DimensionRadius,
  XYZ,
} from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import type { Grip } from './grips';
import type { DimensionChange } from './dimension-ops';
import { applyDimensionChange, isStyleChange } from './dimension-plans';
import type { PropertyDef } from './properties-annotation';

// Changing a dimension that is in the drawing (annotation PRD D5, D23, D28): its grips, its panel rows, and the plain data it
// is changed through. The entity's own fields change here; the block is built again by the worker (`rebuildDimension`) after, as
// one command with the change, so the look of an old dimension is kept (D28).

/** The kind of a dimension entity, by its class (a DXF's and a DWG's flags differ for the angular one). Null for a class that is none. */
export function dimensionKindOf(entity: Dimension): DimensionKind | null {
  if (entity instanceof DimensionLinear) return 'linear';
  if (entity instanceof DimensionAligned) return 'aligned';
  if (entity instanceof DimensionAngular2Line) return 'angular2';
  if (entity instanceof DimensionAngular3Pt) return 'angular3';
  if (entity instanceof DimensionRadius) return 'radius';
  if (entity instanceof DimensionDiameter) return 'diameter';
  if (entity instanceof DimensionOrdinate) return 'ordinate';
  if (entity instanceof DimensionArc) return 'arc';
  return null;
}

/** The plain data of a dimension entity. The worker gives the extras it read from the records (overrides, stored block, settled flag). */
export function dimensionDataOf(entity: Dimension, extras: Parameters<typeof dimensionFromCad>[2] = {}): DimensionData | null {
  const kind = dimensionKindOf(entity);
  return kind === null ? null : dimensionFromCad(entity as unknown as CadDimensionLike, kind, extras);
}

const xyz = (p: readonly [number, number, number], old: XYZ): XYZ => new XYZ(p[0], p[1], old.z);

/** Writes the fields a change can touch back into the entity. Returns false when the entity has none of them (nothing was written). */
export function writeDimension(entity: Dimension, data: DimensionData): boolean {
  entity.text = data.text;
  entity.textMiddlePoint = xyz(data.textMiddlePoint, entity.textMiddlePoint);
  entity.textRotation = data.textRotation;
  entity.isTextUserDefinedLocation = data.textUserDefined;
  entity.flipArrow1 = data.flipArrow1;
  entity.flipArrow2 = data.flipArrow2;
  entity.measurement = data.measurement;
  entity.definitionPoint = xyz(data.definitionPoint, entity.definitionPoint);
  if (entity instanceof DimensionAligned || entity instanceof DimensionAngular2Line || entity instanceof DimensionAngular3Pt || entity instanceof DimensionArc) {
    entity.firstPoint = xyz(data.firstPoint, entity.firstPoint);
    entity.secondPoint = xyz(data.secondPoint, entity.secondPoint);
  }
  if (entity instanceof DimensionAngular2Line || entity instanceof DimensionAngular3Pt || entity instanceof DimensionRadius || entity instanceof DimensionDiameter) {
    entity.angleVertex = xyz(data.angleVertex, entity.angleVertex);
  }
  return true;
}

/** The change applied to the entity's fields (not its style: `style` and `overrides` are the worker's, which has the tables). */
export function changeDimension(entity: Dimension, change: DimensionChange, extras: Parameters<typeof dimensionFromCad>[2] = {}): boolean {
  if (isStyleChange(change)) return false;
  const before = dimensionDataOf(entity, extras);
  if (before === null) return false;
  const after = applyDimensionChange(before, change);
  if (after === before) return false;
  return writeDimension(entity, after);
}

// ---- Grips ----

/** The grips of a dimension: its text, its line, and its definition points (annotation PRD D5). */
export const DIMENSION_GRIP = { text: 0, line: 0, firstPoint: 1, secondPoint: 2, vertex: 3 } as const;

/**
 * The text (`insert`, 0), the dimension line (`mid`, 0: a linear or aligned dimension's line point, a radial dimension's text
 * place is its text), and the definition points (`point`, 1 first, 2 second, 3 vertex) of a dimension.
 */
export function dimensionGrips(entity: Dimension): Grip[] {
  const grips: Grip[] = [{ kind: 'insert', index: DIMENSION_GRIP.text, at: [entity.textMiddlePoint.x, entity.textMiddlePoint.y] }];
  if (entity instanceof DimensionAligned) grips.push({ kind: 'mid', index: DIMENSION_GRIP.line, at: [entity.definitionPoint.x, entity.definitionPoint.y] });
  if (entity instanceof DimensionAligned || entity instanceof DimensionAngular2Line || entity instanceof DimensionAngular3Pt || entity instanceof DimensionArc) {
    grips.push({ kind: 'point', index: DIMENSION_GRIP.firstPoint, at: [entity.firstPoint.x, entity.firstPoint.y] });
    grips.push({ kind: 'point', index: DIMENSION_GRIP.secondPoint, at: [entity.secondPoint.x, entity.secondPoint.y] });
  }
  if (entity instanceof DimensionAngular3Pt) grips.push({ kind: 'point', index: DIMENSION_GRIP.vertex, at: [entity.angleVertex.x, entity.angleVertex.y] });
  return grips;
}

/** The change a grip dragged to a point makes, or null for a grip that does nothing. */
export function dimensionGripChange(g: Grip, to: Vec2): DimensionChange | null {
  if (g.kind === 'insert') return { kind: 'moveText', at: to };
  if (g.kind === 'mid') return { kind: 'moveLine', at: to };
  if (g.kind !== 'point') return null;
  if (g.index === DIMENSION_GRIP.firstPoint) return { kind: 'movePoint', slot: 'firstPoint', at: to };
  if (g.index === DIMENSION_GRIP.secondPoint) return { kind: 'movePoint', slot: 'secondPoint', at: to };
  if (g.index === DIMENSION_GRIP.vertex) return { kind: 'movePoint', slot: 'angleVertex', at: to };
  return null;
}

/** What `gripEdit` does with a dimension: false when the grip does nothing. */
export function dimensionGripEdit(entity: Dimension, g: Grip, to: Vec2, extras: Parameters<typeof dimensionFromCad>[2] = {}): boolean {
  const change = dimensionGripChange(g, to);
  return change !== null && changeDimension(entity, change, extras);
}

// ---- Rows of the properties panel ----

/**
 * The rows of a dimension that can be edited: the typed text (empty or `<>` is the measured value), the text's place, whether it
 * stands where the user put it (switched off, it goes back to its own place), and the two arrows' flips. The style and the
 * overrides are chosen by command, as the worker holds the tables. After an edit the worker builds the block again.
 */
export const DIMENSION_EDIT_ROWS: readonly PropertyDef[] = [
  {
    key: 'dimensionText',
    kind: 'text',
    get: (e: Dimension) => e.text,
    set: (e: Dimension, v) => (typeof v === 'string' ? changeDimension(e, v === '' || v === '<>' ? { kind: 'measured' } : { kind: 'text', text: v }) || e.text === v : false),
  },
  {
    key: 'dimensionTextX',
    kind: 'number',
    get: (e: Dimension) => e.textMiddlePoint.x,
    set: (e: Dimension, v) => typeof v === 'number' && Number.isFinite(v) && changeDimension(e, { kind: 'moveText', at: [v, e.textMiddlePoint.y] }),
  },
  {
    key: 'dimensionTextY',
    kind: 'number',
    get: (e: Dimension) => e.textMiddlePoint.y,
    set: (e: Dimension, v) => typeof v === 'number' && Number.isFinite(v) && changeDimension(e, { kind: 'moveText', at: [e.textMiddlePoint.x, v] }),
  },
  {
    key: 'dimensionTextMoved',
    kind: 'bool',
    get: (e: Dimension) => e.isTextUserDefinedLocation,
    // Only switching it off does something: the text goes back to its own place. Switching it on is a move.
    set: (e: Dimension, v) => v === false && changeDimension(e, { kind: 'resetText' }),
  },
  {
    key: 'dimensionFlipFirst',
    kind: 'bool',
    get: (e: Dimension) => e.flipArrow1,
    set: (e: Dimension, v) => typeof v === 'boolean' && (v === e.flipArrow1 || changeDimension(e, { kind: 'flipArrows', which: 1 })),
  },
  {
    key: 'dimensionFlipSecond',
    kind: 'bool',
    get: (e: Dimension) => e.flipArrow2,
    set: (e: Dimension, v) => typeof v === 'boolean' && (v === e.flipArrow2 || changeDimension(e, { kind: 'flipArrows', which: 2 })),
  },
];
