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

/**
 * The rows of a plane's border (§5.55, M-e): its boundary entities' stroke. The border's layer is not offered: a
 * boundary entity's layer is its own, not the plane's style.
 */
export const BORDER_KEYS: readonly string[] = ['color', 'linetype', 'linetypeScale', 'lineweight', 'transparency'];

const KINDS: readonly StyleKind[] = ['point', 'line', 'plane'];

/**
 * A plane's border (#753 D10): the handles of an associative hatch's boundary entities, each once, as the records write
 * them. Where a boundary entity's record has not loaded, the hatch holds its stub, which has the handle. A hatch that is
 * not associative, a SOLID, and any other entity have none.
 */
export function boundaryHandles(entity: Entity): string[] {
  if (!(entity instanceof Hatch) || !entity.isAssociative) return [];
  const handles = new Set<string>();
  for (const path of entity.paths) for (const boundary of path.entities) handles.add(boundary.handle.toString(16).toUpperCase());
  return [...handles];
}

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
  /** The planes' border: their boundary entities' rows (§5.55, M-e); absent when no plane has one. */
  border?: StyleGroup;
  /** The entities with no style kind. */
  others: number;
  /** The planes without a border (#753 D10): a hatch that is not associative, or a SOLID. */
  borderless: number;
}

/** The dialog's rows for `entities`; `boundary` is their planes' boundary entities, which the caller loads. */
export function styleRows(entities: readonly Entity[], boundary: readonly Entity[] = []): StyleRows {
  const result: StyleRows = { others: 0, borderless: 0 };
  for (const kind of KINDS) {
    const of = entities.filter((e) => styleKindOf(e) === kind);
    if (of.length > 0) result[kind] = { count: of.length, rows: keyedRows(of, STYLE_KEYS[kind]) };
  }
  if (boundary.length > 0) result.border = { count: boundary.length, rows: keyedRows(boundary, BORDER_KEYS) };
  result.others = entities.filter((e) => styleKindOf(e) === null).length;
  result.borderless = entities.filter((e) => styleKindOf(e) === 'plane' && boundaryHandles(e).length === 0).length;
  return result;
}

/** Where a change goes: the entities of a kind, or the planes' boundary entities. */
export type StyleTarget = StyleKind | 'border';

/** The changes to apply, by the kind of entity they are for, and the planes' border's. */
export type StyleChanges = Partial<Record<StyleTarget, readonly PropertyChange[]>>;

/**
 * Applies the changes of the entity's own kind, in place, and with `border`, as a selected plane's boundary entity, the
 * border's after them; true when a value changed. What does not apply to it is skipped.
 */
export function applyStyle(entity: Entity, changes: StyleChanges, tables: PropertyTables, border = false): boolean {
  const kind = styleKindOf(entity);
  const own = [...((kind === null ? undefined : changes[kind]) ?? []), ...((border ? changes.border : undefined) ?? [])];
  if (own.length === 0) return false;
  const before = own.map((c) => propertyValue(entity, c.key));
  applyProperties(entity, own, tables);
  return own.some((c, i) => {
    const after = propertyValue(entity, c.key);
    return after !== undefined && after !== before[i];
  });
}
