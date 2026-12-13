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
import {
  applyProperties,
  generalChanges,
  keyedRows,
  propertyValue,
  selectionProperties,
  type PlanePattern,
  type PropertyChange,
  type PropertyRow,
  type PropertyTables,
  type PropertyValue,
} from './properties';

// An entity's style: what the Properties panel edits by kind and what copy and paste style carry (docs/mercator_PRD.md
// §5.54; since #811 the panel is the one place, docs/mercator_style_editor_PRD.md).

/** What kind of style an entity has: a point, a line (anything drawn as a stroke) or a plane (a hatch or a solid). */
export type StyleKind = 'point' | 'line' | 'plane';

/** The panel's kinds (#811 D2): a style kind, or other, an entity with none (a text, an insert, a dimension). */
export type ShapeKind = StyleKind | 'other';

/** The kinds in the panel's tab order. */
export const SHAPE_KINDS: readonly ShapeKind[] = ['point', 'line', 'plane', 'other'];

/**
 * The rows of a plane's border (§5.55, M-e): its boundary entities' stroke. The border's layer is not offered: a
 * boundary entity's layer is its own, not the plane's style.
 */
export const BORDER_KEYS: readonly string[] = ['color', 'linetype', 'linetypeScale', 'lineweight', 'transparency'];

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

/** The panel's kind of an entity (#811 D2): its style kind, or other. */
export const shapeKindOf = (entity: Entity): ShapeKind => styleKindOf(entity) ?? 'other';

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

// ---- A plane's fill (styles PRD D34, D36; the panel's Fill group since #811 D3) --------------------------------------

/** The drawing's scale `1:n` when nothing says another (D29). */
export const DEFAULT_PRINT_SCALE = 500;

/** The fill's own keys: a hatch's fill is not one property of the entity but how its pattern and flags are set. */
export const FILL_KEYS: readonly string[] = ['fill', 'pattern', 'shading', 'backgroundColor'];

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
  const pattern = fill.kind === 'pattern' ? patternOf(fill, printScale, tables) : null;
  if (fill.kind === 'pattern' && pattern === null) return false;
  const marks = readKeyValues(hatch, STYLE_APP);
  for (const mark of ['fill', 'printScale', 'size', 'display']) marks.delete(mark);
  hatch.isSolid = fill.kind === 'solid' || fill.kind === 'shading';
  hatch.patternType = fill.kind === 'none' ? HatchPatternType.PatternFill : HatchPatternType.SolidFill;
  if (pattern !== null) {
    hatch.pattern = new HatchPattern(fill.pattern);
    hatch.pattern.lines.push(...pattern.lines);
    hatch.patternScale = fill.patternScale;
    hatch.patternAngle = fill.patternAngle;
    marks.set('printScale', printScale);
    // What a change of the drawing's scale and the size toggle go by (styles PRD D29, D30).
    marks.set('size', pattern.size);
    marks.set('display', pattern.display);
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

/** A fill's pattern: a built-in one, which is drawn in millimetres on paper, or one the tables give. */
function patternOf(fill: PlaneFill, printScale: number, tables: Pick<PropertyTables, 'pattern'> | undefined): PlanePattern | null {
  const lines = patternLines(fill.pattern, printScale, fill.patternScale, fill.patternAngle);
  if (lines !== null) return { lines, size: 'print', display: 'printed' };
  return tables?.pattern?.(fill.pattern, printScale, fill.patternScale, fill.patternAngle) ?? null;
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
 * Applies a plane's Fill changes to a hatch, in place (the properties panel's, #811 D3): the fill, pattern, shading level and background through one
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

// ---- The Properties panel's rows (#811 D2, D3, D10) -------------------------------------------------------------------

/**
 * The panel's rows for shapes (#811 D3): the properties rows (`selectionProperties`), and the fill rows over the hatches
 * among them.
 */
export function shapeRows(entities: readonly Entity[]): PropertyRow[] {
  const rows = selectionProperties(entities);
  if (rows.length === 0) return rows;
  return [...rows, ...FILL_KEYS.flatMap((key) => fillRow(entities, key))];
}

/** One kind's shapes in the panel: how many, and their rows. */
export interface KindGroup {
  readonly count: number;
  readonly rows: PropertyRow[];
}

/** The panel's tabs' rows by kind (#811 D2). */
export type KindRows = Partial<Record<ShapeKind, KindGroup>>;

/**
 * The rows of each kind among the shapes, for the panel's tabs (#811 D2, as Pythagoras' "Bewerk kenmerken"): undefined
 * when they are all one kind, which needs no tabs.
 */
export function kindRows(entities: readonly Entity[]): KindRows | undefined {
  const kinds = SHAPE_KINDS.filter((kind) => entities.some((e) => shapeKindOf(e) === kind));
  if (kinds.length < 2) return undefined;
  const result: KindRows = {};
  for (const kind of kinds) {
    const of = entities.filter((e) => shapeKindOf(e) === kind);
    result[kind] = { count: of.length, rows: shapeRows(of) };
  }
  return result;
}

/** The planes' Border rows (§5.55, M-e): their boundary entities' stroke; none without boundary entities. */
export const borderRows = (boundary: readonly Entity[]): PropertyRow[] => (boundary.length === 0 ? [] : keyedRows(boundary, BORDER_KEYS));

/** The planes without a border (#753 D10): a hatch that is not associative, or a SOLID. */
export const borderlessCount = (entities: readonly Entity[]): number =>
  entities.filter((e) => styleKindOf(e) === 'plane' && boundaryHandles(e).length === 0).length;

/** Where a change goes: the entities of a kind, or the planes' boundary entities. */
export type StyleTarget = ShapeKind | 'border';

/** The changes to apply, by the kind of entity they are for, and the planes' border's. */
export type StyleChanges = Partial<Record<StyleTarget, readonly PropertyChange[]>>;

/**
 * Applies a properties change to a shape, in place (#811 D8): a hatch's fill keys through its fill, at the drawing's
 * scale `1:printScale`, and the rest as rows. True when the shape took any of it. Paste style, Apply current properties
 * and the panel's "all objects" form send a plane's fill this way; `applyProperties` alone refused those keys.
 */
export function applyShapeChanges(entity: Entity, changes: readonly PropertyChange[], tables: PropertyTables, printScale = DEFAULT_PRINT_SCALE): boolean {
  if (!(entity instanceof Hatch)) return applyProperties(entity, changes, tables).length < changes.length;
  const filled = signatureOf(entity);
  const rest = applyFillChanges(entity, changes, printScale, tables);
  const taken = rest.length > 0 && applyProperties(entity, rest, tables).length < rest.length;
  return taken || signatureOf(entity) !== filled;
}

/**
 * Applies the changes of the entity's own kind, in place, and with `border`, as a selected plane's boundary entity, the
 * border's after them; true when a value changed. What does not apply to it is skipped. A hatch's fill rows are applied
 * at the drawing's scale `1:printScale` (D29), which patterns are written at.
 */
export function applyStyle(entity: Entity, changes: StyleChanges, tables: PropertyTables, border = false, printScale = DEFAULT_PRINT_SCALE): boolean {
  const kind = shapeKindOf(entity);
  const given = [...(changes[kind] ?? []), ...((border ? changes.border : undefined) ?? [])];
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
