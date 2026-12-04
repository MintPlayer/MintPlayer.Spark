import { Arc, Circle, Ellipse, Hatch, Line, LwPolyline, Point, Polyline2D, Polyline3D, Ray, Solid, Spline, XLine, type Entity } from '@mintplayer/mercator-cad';
import { applyProperties, generalChanges, keyedRows, propertyValue, type PropertyChange, type PropertyRow, type PropertyTables } from './properties';

// An entity's style: what the Style dialog edits and what copy and paste style carry (docs/mercator_PRD.md §5.54).

/** What kind of style an entity has: a point, a line (anything drawn as a stroke) or a plane (a hatch or a solid). */
export type StyleKind = 'point' | 'line' | 'plane';

/** The rows each kind's style has. */
export const STYLE_KEYS: Record<StyleKind, readonly string[]> = {
  point: ['layer', 'color', 'transparency'],
  line: ['layer', 'color', 'linetype', 'linetypeScale', 'lineweight', 'transparency'],
  plane: ['layer', 'color', 'transparency', 'patternScale', 'patternAngle'],
};

const KINDS: readonly StyleKind[] = ['point', 'line', 'plane'];

/** The kind of an entity's style, or null for an entity with none (text, an insert, …). */
export function styleKindOf(entity: Entity): StyleKind | null {
  if (entity instanceof Point) return 'point';
  if (entity instanceof Hatch || entity instanceof Solid) return 'plane';
  if (
    entity instanceof Line ||
    entity instanceof Arc ||
    entity instanceof Circle ||
    entity instanceof Ellipse ||
    entity instanceof LwPolyline ||
    entity instanceof Polyline2D ||
    entity instanceof Polyline3D ||
    entity instanceof Spline ||
    entity instanceof Ray ||
    entity instanceof XLine
  ) {
    return 'line';
  }
  return null;
}

/** What copy style takes from an entity: MATCHPROP's set, layer included, and a pattern hatch's scale and angle. */
export function styleOf(entity: Entity): PropertyChange[] {
  const changes = generalChanges(entity);
  for (const key of ['patternScale', 'patternAngle']) {
    const value = propertyValue(entity, key);
    if (value !== undefined) changes.push({ key, value });
  }
  return changes;
}

export interface StyleGroup {
  readonly count: number;
  readonly rows: PropertyRow[];
}

/** The dialog's rows: for each kind in the selection, how many entities it has and that kind's rows. */
export interface StyleRows {
  point?: StyleGroup;
  line?: StyleGroup;
  plane?: StyleGroup;
  /** The entities with no style kind. */
  others: number;
}

export function styleRows(entities: readonly Entity[]): StyleRows {
  const result: StyleRows = { others: 0 };
  for (const kind of KINDS) {
    const of = entities.filter((e) => styleKindOf(e) === kind);
    if (of.length > 0) result[kind] = { count: of.length, rows: keyedRows(of, STYLE_KEYS[kind]) };
  }
  result.others = entities.filter((e) => styleKindOf(e) === null).length;
  return result;
}

/** The changes to apply, by the kind of entity they are for. */
export type StyleChanges = Partial<Record<StyleKind, readonly PropertyChange[]>>;

/** Applies the changes of the entity's own kind, in place; true when a value changed. What does not apply to it is skipped. */
export function applyStyle(entity: Entity, changes: StyleChanges, tables: PropertyTables): boolean {
  const kind = styleKindOf(entity);
  const own = kind === null ? undefined : changes[kind];
  if (own === undefined) return false;
  const before = own.map((c) => propertyValue(entity, c.key));
  applyProperties(entity, own, tables);
  return own.some((c, i) => {
    const after = propertyValue(entity, c.key);
    return after !== undefined && after !== before[i];
  });
}
