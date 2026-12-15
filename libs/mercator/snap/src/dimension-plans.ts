import {
  dimensionData,
  measure,
  rebuildDimension,
  type AnnotContext,
  type AnnotEntity,
  type RebuildResult,
  type Association,
  type BoundaryLine,
  type DimensionData,
  type DimStyle,
  type Pt3,
} from '@mintplayer/mercator-annotate';
import { GEOMETRY_TOLERANCE, type Vec2 } from '@mintplayer/mercator-core';
import type { DimensionChange, DimensionDraft, NewDimension } from './dimension-ops';
import { paperToDrawing } from './drawing-units';

// What a dimension is made of (annotation PRD D5, D6, D1, D28): the definition points a command's picks give, the changes a
// user makes to one, and the sizes on paper. Pure functions over plain data: the commands (`dimension-commands.ts`) call
// them with what was picked, the worker with what it read from the records.

const p3 = (p: Vec2, z = 0): Pt3 => [p[0], p[1], z];
const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k];
const dot = (a: Vec2, b: Vec2): number => a[0] * b[0] + a[1] * b[1];
const len = (a: Vec2): number => Math.hypot(a[0], a[1]);
const mid = (a: Vec2, b: Vec2): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const along = (angle: number): Vec2 => [Math.cos(angle), Math.sin(angle)];
const across = (u: Vec2): Vec2 => [-u[1], u[0]];

/** A draft with its measured value, as group 42 stores it. The defaults are `dimensionData`'s. */
export function draftOf(init: Partial<DimensionData> & Pick<DimensionData, 'kind'>): DimensionDraft {
  const full = dimensionData(init);
  // Group 42 holds what the style would not change: the measured value in the style's own terms is made by the builder.
  const keep: Record<string, unknown> = { ...full };
  for (const key of ['style', 'styleOverrides', 'resolveHandle', 'storedBlock', 'id']) delete keep[key];
  return { ...(keep as unknown as DimensionDraft), measurement: measure(full) };
}

/** The dimension line's direction of a linear dimension: horizontal or vertical as the third point is beside or above the two. */
export function linearRotationFor(first: Vec2, second: Vec2, at: Vec2): number {
  const dx = Math.max(Math.min(first[0], second[0]) - at[0], at[0] - Math.max(first[0], second[0]), 0);
  const dy = Math.max(Math.min(first[1], second[1]) - at[1], at[1] - Math.max(first[1], second[1]), 0);
  return dy >= dx ? 0 : Math.PI / 2;
}

/**
 * LINEAR and ALIGNED between two points with the dimension line through `at`. `rotation` is the dimension line's direction
 * for a linear one (0 horizontal, π/2 vertical, or any turn) and ignored for an aligned one, which follows the two points.
 */
export function linearDraft(kind: 'linear' | 'aligned', first: Vec2, second: Vec2, at: Vec2, rotation: number): DimensionDraft {
  const angle = kind === 'aligned' ? Math.atan2(second[1] - first[1], second[0] - first[0]) : rotation;
  const u = along(angle);
  const n = across(u);
  // Group 10 lies on the dimension line at the second point's foot; the text sits in the middle of the line.
  const onLine = add(second, mul(n, dot(sub(at, second), n)));
  const fromFirst = add(first, mul(n, dot(sub(at, first), n)));
  return draftOf({
    kind,
    firstPoint: p3(first),
    secondPoint: p3(second),
    definitionPoint: p3(onLine),
    textMiddlePoint: p3(mid(fromFirst, onLine)),
    rotation: kind === 'linear' ? angle : 0,
  });
}

/** The dimension a baseline or a chain continues from: its points and where its line stands. */
export function lineOffsetOf(d: Pick<DimensionDraft, 'firstPoint' | 'secondPoint' | 'definitionPoint' | 'rotation' | 'kind'>): { angle: number; offset: number } {
  const angle = d.kind === 'aligned' ? Math.atan2(d.secondPoint[1] - d.firstPoint[1], d.secondPoint[0] - d.firstPoint[0]) : d.rotation;
  const n = across(along(angle));
  return { angle, offset: dot([d.definitionPoint[0] - d.firstPoint[0], d.definitionPoint[1] - d.firstPoint[1]], n) };
}

/**
 * BASELINE: from the first point of the dimension before, to a new point, with the line one baseline spacing (DIMDLI, in
 * drawing units) further out than the line before, on the same side.
 */
export function baselineDraft(previous: DimensionDraft, next: Vec2, spacing: number): DimensionDraft {
  const { angle, offset } = lineOffsetOf(previous);
  const n = across(along(angle));
  const first: Vec2 = [previous.firstPoint[0], previous.firstPoint[1]];
  const side = offset >= 0 ? 1 : -1;
  const at = add(first, mul(n, offset + side * spacing));
  return linearDraft(previous.kind === 'aligned' ? 'aligned' : 'linear', first, next, at, angle);
}

/** CONTINUE: from the second point of the dimension before, to a new point, on the same line. */
export function continueDraft(previous: DimensionDraft, next: Vec2): DimensionDraft {
  const { angle, offset } = lineOffsetOf(previous);
  const n = across(along(angle));
  const first: Vec2 = [previous.secondPoint[0], previous.secondPoint[1]];
  const at = add(first, mul(n, offset));
  return linearDraft(previous.kind === 'aligned' ? 'aligned' : 'linear', first, next, at, angle);
}

/** RADIUS and DIAMETER of a circle or arc: the pick is the point on it; `text` is where the text goes (null: the style's place). */
export function radialDraft(kind: 'radius' | 'diameter', center: Vec2, radius: number, pick: Vec2, text: Vec2 | null): DimensionDraft {
  const v = sub(pick, center);
  const out = len(v) > GEOMETRY_TOLERANCE ? mul(v, 1 / len(v)) : ([1, 0] as Vec2);
  const onCircle = add(center, mul(out, radius));
  const opposite = add(center, mul(out, -radius));
  return draftOf({
    kind,
    // Radius: group 10 is the centre and 15 the point on the circle. Diameter: the two ends.
    definitionPoint: p3(kind === 'radius' ? center : opposite),
    angleVertex: p3(onCircle),
    textMiddlePoint: p3(text ?? (kind === 'radius' ? mid(center, onCircle) : center)),
    textUserDefined: text !== null,
    leaderLength: 0,
  });
}

/** ANGULAR of two lines (each by its two points), with the arc through `arcPoint`. */
export function angular2Draft(line1: readonly [Vec2, Vec2], line2: readonly [Vec2, Vec2], arcPoint: Vec2): DimensionDraft {
  return draftOf({
    kind: 'angular2',
    firstPoint: p3(line1[0]),
    secondPoint: p3(line1[1]),
    definitionPoint: p3(line2[0]),
    angleVertex: p3(line2[1]),
    dimensionArc: p3(arcPoint),
    textMiddlePoint: p3(arcPoint),
  });
}

/** ANGULAR from a vertex and two points, with the arc through `arcPoint`. */
export function angular3Draft(vertex: Vec2, first: Vec2, second: Vec2, arcPoint: Vec2): DimensionDraft {
  return draftOf({
    kind: 'angular3',
    angleVertex: p3(vertex),
    firstPoint: p3(first),
    secondPoint: p3(second),
    definitionPoint: p3(arcPoint),
    dimensionArc: p3(arcPoint),
    textMiddlePoint: p3(arcPoint),
  });
}

/** ORDINATE of a feature: the x (`ordinateX`) or the y of its place from the origin of the current system, with a leader to `end`. */
export function ordinateDraft(feature: Vec2, end: Vec2, ordinateX: boolean): DimensionDraft {
  return draftOf({
    kind: 'ordinate',
    ordinateX,
    featureLocation: p3(feature),
    leaderEndpoint: p3(end),
    definitionPoint: p3(feature),
    textMiddlePoint: p3(end),
  });
}

/** ARC LENGTH of an arc by its centre, its two ends and the point the dimension arc passes through. */
export function arcLengthDraft(center: Vec2, first: Vec2, second: Vec2, through: Vec2): DimensionDraft {
  return draftOf({
    kind: 'arc',
    center: p3(center),
    firstPoint: p3(first),
    secondPoint: p3(second),
    definitionPoint: p3(through),
    textMiddlePoint: p3(through),
  });
}

/**
 * QDIM of a boundary or of picked shapes at once (M10): an aligned dimension for every straight side, with the line `offset`
 * (drawing units) outside a closed line, and to the left of an open one. Arcs are left to the radius command.
 */
export function quickDimensions(line: BoundaryLine, offset: number): DimensionDraft[] {
  const points = line.vertices;
  const count = line.closed ? points.length : points.length - 1;
  // A counter-clockwise ring has its outside on the right of each side.
  let area = 0;
  if (line.closed) {
    points.forEach((v, i) => {
      const w = points[(i + 1) % points.length];
      area += v.at[0] * w.at[1] - w.at[0] * v.at[1];
    });
  }
  const out: DimensionDraft[] = [];
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if ((a.bulge ?? 0) !== 0 || len(sub(b.at, a.at)) < GEOMETRY_TOLERANCE) continue;
    const u = along(Math.atan2(b.at[1] - a.at[1], b.at[0] - a.at[0]));
    const left = across(u);
    const side = line.closed ? (area >= 0 ? -1 : 1) : 1;
    out.push(linearDraft('aligned', a.at, b.at, add(a.at, mul(left, side * offset)), 0));
  }
  return out;
}

/** The sizes of a dimension style on paper in mm (D1): drawn at the drawing's scale, so a plan keeps its look at any scale. */
export interface PaperSizes {
  readonly textMm: number;
  readonly arrowMm: number;
  readonly gapMm: number;
  readonly extOffsetMm: number;
  readonly extBeyondMm: number;
  readonly baselineSpacingMm: number;
}

export const defaultPaperSizes: PaperSizes = { textMm: 2.5, arrowMm: 2.5, gapMm: 0.6, extOffsetMm: 1, extBeyondMm: 1.5, baselineSpacingMm: 7 };

/**
 * A style whose sizes are mm on paper: DIMSCALE is the drawing's scale n and the sizes are mm as 1/1000, so a text of 2.5 mm
 * is 2.5 x n / 1000 drawing units at 1:n (`paperToDrawing`, as the other texts' heights).
 */
/** `unitsPerMetre`: how many drawing units are a metre (`unitsPerMetreOf`), so a drawing in millimetres gets the same plan as one in metres. */
export function paperDimStyle(base: DimStyle, sizes: PaperSizes, scale: number, unitsPerMetre = 1): DimStyle {
  return {
    ...base,
    dimscale: scale,
    dimtxt: paperToDrawing(sizes.textMm, 1, unitsPerMetre),
    dimasz: paperToDrawing(sizes.arrowMm, 1, unitsPerMetre),
    dimgap: paperToDrawing(sizes.gapMm, 1, unitsPerMetre),
    dimexo: paperToDrawing(sizes.extOffsetMm, 1, unitsPerMetre),
    dimexe: paperToDrawing(sizes.extBeyondMm, 1, unitsPerMetre),
    dimdli: paperToDrawing(sizes.baselineSpacingMm, 1, unitsPerMetre),
  };
}

/** A style's DIMSCALE as it multiplies the sizes: 0 is AutoCAD's "fit to the view", which is 1 here. */
export const dimscaleOf = (style: Pick<DimStyle, 'dimscale'>): number => (style.dimscale > 0 ? style.dimscale : 1);

/**
 * A size a style holds, in mm on paper (D1): as it is drawn (times DIMSCALE), at the drawing's scale 1:`scale`. A style made here has
 * DIMSCALE n, so its sizes read back as they were made. A style of another program reads as it is drawn: ISO-25's 2.5 with DIMSCALE 1 in a
 * drawing in metres is 2.5 m, 5 mm on paper at 1:500, not 2500 mm (found by hand, 2026-12-15). Without a scale, at the style's own DIMSCALE.
 */
export function paperMmOf(stored: number, style: Pick<DimStyle, 'dimscale'>, unitsPerMetre = 1, scale: number | null = null): number {
  const factor = dimscaleOf(style);
  return (stored * factor * 1000) / (unitsPerMetre * (scale !== null && scale > 0 ? scale : factor));
}

/** The size a style holds for `mm` on paper: the inverse of `paperMmOf`. */
export function storedOfPaperMm(mm: number, style: Pick<DimStyle, 'dimscale'>, unitsPerMetre = 1, scale: number | null = null): number {
  const factor = dimscaleOf(style);
  return (mm * unitsPerMetre * (scale !== null && scale > 0 ? scale : factor)) / (1000 * factor);
}

/** The sizes in mm on paper a style draws at the drawing's scale (the dialog's fields, a dimension on a sheet). */
export const paperSizesOf = (style: DimStyle, unitsPerMetre = 1, scale: number | null = null): PaperSizes => ({
  textMm: paperMmOf(style.dimtxt, style, unitsPerMetre, scale),
  arrowMm: paperMmOf(style.dimasz, style, unitsPerMetre, scale),
  gapMm: paperMmOf(style.dimgap, style, unitsPerMetre, scale),
  extOffsetMm: paperMmOf(style.dimexo, style, unitsPerMetre, scale),
  extBeyondMm: paperMmOf(style.dimexe, style, unitsPerMetre, scale),
  baselineSpacingMm: paperMmOf(style.dimdli, style, unitsPerMetre, scale),
});

/** The baseline spacing of a style in drawing units: what `baselineDraft` is given. */
export const baselineSpacingOf = (style: DimStyle): number => style.dimdli * (style.dimscale > 0 ? style.dimscale : 1);

/** What a style dialog edits, as data: each field with its key, kind and unit, so the page builds the form from it (D4, M10). */
export interface DimStyleField {
  readonly key: keyof DimStyle;
  readonly kind: 'paperMm' | 'number' | 'int' | 'bool' | 'text' | 'arrow' | 'choice';
  readonly group: 'lines' | 'arrows' | 'text' | 'fit' | 'units';
  readonly choices?: readonly (string | number)[];
}

/** What the overrides form starts from: the selection's style, what the dimensions hold now, and which values differ between them. */
export interface OverridesDialogData {
  readonly fields: readonly DimStyleField[];
  readonly scale: number | null;
  readonly unitsPerMetre: number;
  /** The style of the first dimension: the form's starting values. Null where the host cannot tell (the form then starts from the default). */
  readonly style: DimStyle | null;
  readonly styleName: string | null;
  /** The overrides every selected dimension holds the same; a variable some hold and others do not, or hold differently, is in `varying`. */
  readonly overrides: Partial<DimStyle>;
  readonly varying: readonly (keyof DimStyle)[];
  readonly count: number;
}

/** The overrides of several dimensions as one: a variable all hold with one value is an override, any other is `varying`. */
export function mergeOverrides(list: readonly Partial<DimStyle>[]): { overrides: Partial<DimStyle>; varying: (keyof DimStyle)[] } {
  const keys = new Set(list.flatMap((own) => Object.keys(own) as (keyof DimStyle)[]));
  const overrides: Record<string, unknown> = {};
  const varying: (keyof DimStyle)[] = [];
  for (const key of keys) {
    const first = list[0]?.[key];
    const same = list.every((own) => key in own && own[key] === first);
    if (same) overrides[key] = first;
    else varying.push(key);
  }
  return { overrides: overrides as Partial<DimStyle>, varying };
}

export const DIM_STYLE_FIELDS: readonly DimStyleField[] = [
  { key: 'dimscale', kind: 'number', group: 'fit' },
  { key: 'dimtxt', kind: 'paperMm', group: 'text' },
  { key: 'dimgap', kind: 'paperMm', group: 'text' },
  { key: 'dimtad', kind: 'choice', group: 'text', choices: [0, 1, 2, 3, 4] },
  { key: 'dimtih', kind: 'bool', group: 'text' },
  { key: 'dimtoh', kind: 'bool', group: 'text' },
  { key: 'dimasz', kind: 'paperMm', group: 'arrows' },
  { key: 'dimblk', kind: 'arrow', group: 'arrows' },
  { key: 'dimtsz', kind: 'paperMm', group: 'arrows' },
  { key: 'dimexo', kind: 'paperMm', group: 'lines' },
  { key: 'dimexe', kind: 'paperMm', group: 'lines' },
  { key: 'dimdli', kind: 'paperMm', group: 'lines' },
  { key: 'dimse1', kind: 'bool', group: 'lines' },
  { key: 'dimse2', kind: 'bool', group: 'lines' },
  { key: 'dimsd1', kind: 'bool', group: 'lines' },
  { key: 'dimsd2', kind: 'bool', group: 'lines' },
  { key: 'dimfxlon', kind: 'bool', group: 'lines' },
  { key: 'dimfxl', kind: 'paperMm', group: 'lines' },
  { key: 'dimdec', kind: 'int', group: 'units' },
  { key: 'dimlfac', kind: 'number', group: 'units' },
  { key: 'dimrnd', kind: 'number', group: 'units' },
  { key: 'dimzin', kind: 'int', group: 'units' },
  { key: 'dimdsep', kind: 'text', group: 'units' },
  { key: 'dimpost', kind: 'text', group: 'units' },
];

// ---- Changing one dimension ----

/**
 * One change applied to a dimension's data: the worker then builds the block again (`rebuildDimension`). Returns the same
 * object when nothing changes, so the worker can tell. A text moved by hand keeps its place (flag 128) until `resetText`.
 */
export function applyDimensionChange(d: DimensionData, change: DimensionChange): DimensionData {
  switch (change.kind) {
    case 'text':
      return d.text === change.text ? d : { ...d, text: change.text };
    case 'measured':
      return d.text === '' ? d : { ...d, text: '', typedSettled: undefined };
    case 'moveText':
      return { ...d, textMiddlePoint: p3(change.at, d.textMiddlePoint[2]), textUserDefined: true, ...(change.rotation === undefined ? {} : { textRotation: change.rotation }) };
    case 'resetText':
      return d.textUserDefined ? { ...d, textUserDefined: false, textRotation: 0 } : d;
    case 'moveLine': {
      if (d.kind !== 'linear' && d.kind !== 'aligned') return d;
      const angle = d.kind === 'aligned' ? Math.atan2(d.secondPoint[1] - d.firstPoint[1], d.secondPoint[0] - d.firstPoint[0]) : d.rotation;
      const n = across(along(angle));
      const second: Vec2 = [d.secondPoint[0], d.secondPoint[1]];
      const onLine = add(second, mul(n, dot(sub(change.at, second), n)));
      const before: Vec2 = [d.definitionPoint[0], d.definitionPoint[1]];
      const shift = sub(onLine, before);
      return {
        ...d,
        definitionPoint: p3(onLine, d.definitionPoint[2]),
        // A text the user did not place stays in the middle of the line, which has moved with it.
        textMiddlePoint: p3(add([d.textMiddlePoint[0], d.textMiddlePoint[1]], shift), d.textMiddlePoint[2]),
      };
    }
    case 'movePoint': {
      if (d[change.slot][0] === change.at[0] && d[change.slot][1] === change.at[1]) return d;
      const moved = { ...d, [change.slot]: p3(change.at, d[change.slot][2]) } as DimensionData;
      return { ...moved, measurement: measure(moved) };
    }
    case 'flipArrows':
      return {
        ...d,
        flipArrow1: change.which === 2 ? d.flipArrow1 : !d.flipArrow1,
        flipArrow2: change.which === 1 ? d.flipArrow2 : !d.flipArrow2,
      };
    case 'style':
    case 'overrides':
      // The style table decides these: one route, `restyle` in the worker (annotation PRD D4, M10).
      throw new Error('A change of style or overrides goes through the worker (isStyleChange).');
  }
}

/** Whether a change is one the style decides: the worker, which has the style table, applies it. */
export const isStyleChange = (change: DimensionChange): change is Extract<DimensionChange, { kind: 'style' | 'overrides' }> => change.kind === 'style' || change.kind === 'overrides';

/**
 * The new block after a change (D28). A change of the points, the text or the arrows keeps the look of the old block, read back
 * from it; a change of the style or of the overrides is the user asking for our rules, so the old block is not read.
 */
export function rebuildAfterChange(before: DimensionData, after: DimensionData, change: DimensionChange, stored: readonly AnnotEntity[] | undefined, context: AnnotContext): RebuildResult {
  return rebuildDimension(after, isStyleChange(change) ? undefined : stored, context, before);
}

/** The dimension with its measured value stored again (group 42) after its points moved. */
export const withMeasurement = (d: DimensionData): DimensionData => ({ ...d, measurement: measure(d) });

/** A new dimension for the worker, from a draft. */
export const newDimension = (draft: DimensionDraft, style: string | null, association: Association | null): NewDimension => ({ draft, style, association });

/** Whether an AnnotContext can measure text: previews with no fonts show the lines only. */
export const canPreview = (context: AnnotContext | null): context is AnnotContext => context !== null;
