import {
  Arc,
  Circle,
  Color,
  Ellipse,
  Hatch,
  HatchPattern,
  HatchPatternType,
  Line,
  LwPolyline,
  Point,
  Polyline2D,
  Polyline3D,
  Ray,
  readKeyValues,
  Solid,
  Spline,
  STYLE_APP,
  Transparency,
  writeKeyValues,
  XLine,
  type Entity,
} from '@mintplayer/mercator-cad';
import { symbolInsert } from './point-symbols';
import { BUILT_IN_PATTERNS, DEFAULT_PLANE_FILL, patternLines, SHADING_LEVELS, type PlaneFill, type PlaneFillKind, type ShadingLevel } from './fill-patterns';
import { applyProperties, generalChanges, keyedRows, propertyValue, type PropertyChange, type PropertyRow, type PropertyTables, type PropertyValue } from './properties';

// An entity's style: what the Style dialog edits and what copy and paste style carry (docs/mercator_PRD.md §5.54).

/** What kind of style an entity has: a point, a line (anything drawn as a stroke) or a plane (a hatch or a solid). */
export type StyleKind = 'point' | 'line' | 'plane';

/**
 * The Plane tab's rows, in its order (styles PRD D34): the fill, its pattern or shading level, the fill colour (the
 * entity's colour), the background colour, the transparency, and the pattern's scale and angle.
 */
export const PLANE_KEYS: readonly string[] = ['fill', 'pattern', 'shading', 'color', 'backgroundColor', 'transparency', 'patternScale', 'patternAngle'];

/** The rows each kind's style has. */
export const STYLE_KEYS: Record<StyleKind, readonly string[]> = {
  point: ['layer', 'color', 'transparency'],
  line: ['layer', 'color', 'linetype', 'linetypeScale', 'lineweight', 'transparency'],
  plane: ['layer', ...PLANE_KEYS],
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
  // Styles PRD D28: a point's symbol is an INSERT, and the Point tab still styles it (and can turn it back into a point).
  if (entity instanceof Point || symbolInsert(entity)) return 'point';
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

/** What copy style takes from an entity: MATCHPROP's set, layer included, and a hatch's fill, scale and angle. */
export function styleOf(entity: Entity): PropertyChange[] {
  const changes = generalChanges(entity);
  if (entity instanceof Hatch) changes.push(...planeChanges(entity));
  for (const key of ['patternScale', 'patternAngle']) {
    const value = propertyValue(entity, key);
    if (value !== undefined) changes.push({ key, value });
  }
  return changes;
}

// ---- The Plane tab: a hatch's fill (styles PRD D34, D36) -------------------------------------------------------------

/** The drawing's scale `1:n` when nothing says another (D29). */
export const DEFAULT_PRINT_SCALE = 500;

/** The keys the Plane tab owns: a hatch's fill is not one property of the entity but how its pattern and flags are set. */
const FILL_KEYS: readonly string[] = ['fill', 'pattern', 'shading', 'backgroundColor'];

/** A background colour that is not set: AutoCAD's HPBACKGROUNDCOLOR of "none" (DXF 63 absent). */
const NO_BACKGROUND = -1;

/**
 * The hatch's background colour (D34). The model has no DXF 63 field, so it is MERCATOR_STYLE xdata `background` (an ACI
 * index 1..255 or a true colour 0xRRGGBB above 255), which the renderer reads as a first opaque solid fill (render-a).
 */
const backgroundOf = (hatch: Hatch): number => {
  const value = readKeyValues(hatch, STYLE_APP).get('background');
  return typeof value === 'number' ? value : NO_BACKGROUND;
};
const setBackground = (hatch: Hatch, value: number): void => {
  const marks = readKeyValues(hatch, STYLE_APP);
  if (value === NO_BACKGROUND) marks.delete('background');
  else marks.set('background', value);
  writeKeyValues(hatch, STYLE_APP, marks);
};

const isBuiltIn = (name: string): boolean => BUILT_IN_PATTERNS.some((p) => p.name === name);

/** The shading level a transparency makes of a solid fill, or null when it is none of the levels (100 is a solid). */
const levelOf = (transparency: number): ShadingLevel | null => {
  const level = 100 - transparency;
  return level < 100 && (SHADING_LEVELS as readonly number[]).includes(level) ? (level as ShadingLevel) : null;
};

/**
 * What a hatch is filled with: the mark of no fill, else solid or, with a level's transparency, shading (D36), else a
 * pattern.
 */
export function fillOf(hatch: Hatch): PlaneFillKind {
  if (readKeyValues(hatch, STYLE_APP).get('fill') === 'none') return 'none';
  if (!hatch.isSolid) return 'pattern';
  return levelOf(hatch.transparency.value) === null ? 'solid' : 'shading';
}

/**
 * Gives a hatch a fill style, in place (D34, D36, D46): the fill's solid flag, pattern and its line families at the
 * drawing's scale `1:printScale`, shading as a solid with transparency 100 less, and none as a pattern with no lines
 * marked in the hatch's style xdata. A colour, background or transparency that is null is left as it is. False for a
 * pattern that is not built in, which leaves the hatch as it was.
 */
export function applyPlaneFill(hatch: Hatch, fill: PlaneFill, printScale: number, tables?: Pick<PropertyTables, 'pattern'>): boolean {
  const lines =
    fill.kind === 'pattern'
      ? (patternLines(fill.pattern, printScale, fill.patternScale, fill.patternAngle) ?? tables?.pattern?.(fill.pattern, printScale, fill.patternScale, fill.patternAngle) ?? null)
      : null;
  if (fill.kind === 'pattern' && lines === null) return false;
  const marks = readKeyValues(hatch, STYLE_APP);
  marks.delete('fill');
  marks.delete('printScale');
  hatch.isSolid = fill.kind === 'solid' || fill.kind === 'shading';
  hatch.patternType = fill.kind === 'none' ? HatchPatternType.PatternFill : HatchPatternType.SolidFill;
  if (fill.kind === 'pattern') {
    hatch.pattern = new HatchPattern(fill.pattern);
    hatch.pattern.lines.push(...lines!);
    hatch.patternScale = fill.patternScale;
    hatch.patternAngle = fill.patternAngle;
    marks.set('printScale', printScale);
  } else {
    hatch.pattern = new HatchPattern(fill.kind === 'none' ? 'NONE' : 'SOLID');
    if (fill.kind === 'none') marks.set('fill', 'none');
  }
  writeKeyValues(hatch, STYLE_APP, marks);
  if (fill.color !== null) hatch.color = new Color(fill.color);
  if (fill.background !== null) setBackground(hatch, fill.background);
  if (fill.kind === 'shading') hatch.transparency = Transparency.of(100 - fill.shading);
  else if (fill.transparency !== null) hatch.transparency = Transparency.of(fill.transparency);
  return true;
}

/** The fill a hatch has now, as the Plane tab's state: what a change is applied to. */
function fillStateOf(hatch: Hatch): PlaneFill {
  const kind = fillOf(hatch);
  return {
    kind,
    pattern: kind === 'pattern' ? hatch.pattern.name : DEFAULT_PLANE_FILL.pattern,
    shading: kind === 'shading' ? levelOf(hatch.transparency.value)! : DEFAULT_PLANE_FILL.shading,
    patternScale: hatch.patternScale || 1,
    patternAngle: hatch.patternAngle,
    color: null,
    background: null,
    transparency: null,
  };
}

/** The fill rows of a hatch: what copy style carries besides the general rows. */
function planeChanges(hatch: Hatch): PropertyChange[] {
  const kind = fillOf(hatch);
  const changes: PropertyChange[] = [{ key: 'fill', value: kind }];
  if (kind === 'pattern' && isBuiltIn(hatch.pattern.name)) changes.push({ key: 'pattern', value: hatch.pattern.name });
  if (kind === 'shading') changes.push({ key: 'shading', value: levelOf(hatch.transparency.value)! });
  changes.push({ key: 'backgroundColor', value: backgroundOf(hatch) });
  return changes;
}

/** The value of a fill row of a hatch. */
function fillValue(hatch: Hatch, key: string): PropertyValue {
  switch (key) {
    case 'fill':
      return fillOf(hatch);
    case 'pattern':
      return hatch.pattern.name;
    case 'shading':
      return levelOf(hatch.transparency.value) ?? 100;
    default:
      return backgroundOf(hatch);
  }
}

const FILL_KINDS: Record<string, PropertyRow['kind']> = { fill: 'text', pattern: 'text', shading: 'number', backgroundColor: 'color' };

/** A fill row over the hatches among `entities`; none when there is none. */
function fillRow(entities: readonly Entity[], key: string): PropertyRow[] {
  const hatches = entities.filter((e): e is Hatch => e instanceof Hatch);
  if (hatches.length === 0) return [];
  const values = hatches.map((h) => fillValue(h, key));
  const varies = values.some((v) => v !== values[0]);
  return [{ key, section: 'geometry', kind: FILL_KINDS[key], value: varies ? null : values[0], varies, readOnly: false }];
}

/**
 * Applies the Plane tab's changes to a hatch, in place: the fill, pattern, shading level and background through one
 * rebuild of the fill (D34), and a scale or angle too where the pattern is built in. The changes it leaves, a colour
 * or a layer or a library pattern's scale, come back for the ordinary rows; a shading's transparency is not among them,
 * because the level owns it.
 */
function applyFillChanges(hatch: Hatch, changes: readonly PropertyChange[], printScale: number, tables: PropertyTables): PropertyChange[] {
  const wanted = new Map(changes.map((c) => [c.key, c.value]));
  // A pattern that is neither built in nor one the tables give (a style drawing's, D34) is refused; the hatch keeps the
  // one it has.
  const resolves = (name: string): boolean => isBuiltIn(name) || (tables.pattern?.(name, printScale, 1, 0) ?? null) !== null;
  if (typeof wanted.get('pattern') === 'string' && !resolves(wanted.get('pattern') as string)) wanted.delete('pattern');
  const state = fillStateOf(hatch);
  const fill = wanted.get('fill');
  let kind = state.kind;
  if (typeof fill === 'string' && ['solid', 'pattern', 'shading', 'none'].includes(fill)) kind = fill as PlaneFillKind;
  else if (wanted.has('shading')) kind = 'shading';
  else if (wanted.has('pattern')) kind = 'pattern';
  const level = wanted.get('shading');
  const background = wanted.get('backgroundColor');
  if (typeof background === 'number') setBackground(hatch, background);
  const number = (key: string, otherwise: number): number => (typeof wanted.get(key) === 'number' ? (wanted.get(key) as number) : otherwise);
  const next: PlaneFill = {
    ...state,
    kind,
    pattern: typeof wanted.get('pattern') === 'string' ? (wanted.get('pattern') as string) : state.pattern,
    shading: typeof level === 'number' && (SHADING_LEVELS as readonly number[]).includes(level) ? (level as ShadingLevel) : state.shading,
    patternScale: number('patternScale', state.patternScale),
    patternAngle: number('patternAngle', state.patternAngle),
    // Leaving shading makes the plane opaque again; a transparency row may then set another.
    transparency: state.kind === 'shading' && kind !== 'shading' ? 0 : null,
  };
  // A pattern we cannot draw again (a file's own) keeps its lines, and its scale and angle go to the ordinary rows,
  // which scale and turn them. A built-in or a style drawing's pattern is drawn again from its definition.
  const library = kind === 'pattern' && !resolves(next.pattern);
  const rebuild =
    !library &&
    (kind !== state.kind ||
      (kind === 'pattern' && (next.pattern !== state.pattern || next.patternScale !== state.patternScale || next.patternAngle !== state.patternAngle)) ||
      (kind === 'shading' && next.shading !== state.shading));
  if (rebuild) applyPlaneFill(hatch, next, printScale, tables);
  const own = !library && kind === 'pattern' ? ['patternScale', 'patternAngle'] : [];
  return changes.filter((c) => !FILL_KEYS.includes(c.key) && !own.includes(c.key) && !(kind === 'shading' && c.key === 'transparency'));
}

/** A signature of everything a fill change touches, to tell whether it changed anything. */
const signatureOf = (hatch: Hatch): string =>
  JSON.stringify([hatch.isSolid, hatch.pattern.name, hatch.pattern.lines.map((l) => [l.angle, l.offset.x, l.offset.y]), hatch.transparency.value, hatch.patternScale, hatch.patternAngle, backgroundOf(hatch), readKeyValues(hatch, STYLE_APP).get('fill')]);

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
    if (of.length > 0) result[kind] = { count: of.length, rows: STYLE_KEYS[kind].flatMap((key) => (FILL_KEYS.includes(key) ? fillRow(of, key) : keyedRows(of, [key]))) };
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
 * border's after them; true when a value changed. What does not apply to it is skipped. A hatch's fill rows are applied
 * at the drawing's scale `1:printScale` (D29), which patterns are written at.
 */
export function applyStyle(entity: Entity, changes: StyleChanges, tables: PropertyTables, border = false, printScale = DEFAULT_PRINT_SCALE): boolean {
  const kind = styleKindOf(entity);
  const given = [...((kind === null ? undefined : changes[kind]) ?? []), ...((border ? changes.border : undefined) ?? [])];
  if (given.length === 0) return false;
  const hatch = entity instanceof Hatch ? entity : null;
  const filled = hatch === null ? null : signatureOf(hatch);
  const own = hatch === null ? given : applyFillChanges(hatch, given, printScale, tables);
  const before = own.map((c) => propertyValue(entity, c.key));
  applyProperties(entity, own, tables);
  const changed = own.some((c, i) => {
    const after = propertyValue(entity, c.key);
    return after !== undefined && after !== before[i];
  });
  return changed || (hatch !== null && signatureOf(hatch) !== filled);
}
