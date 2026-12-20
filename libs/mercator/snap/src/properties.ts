/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  Arc,
  Circle,
  Color,
  colorByBlock,
  colorByLayer,
  Ellipse,
  Hatch,
  indexedLineWeights,
  Insert,
  isSurveyPoint,
  Layer,
  Line,
  LineType,
  LwPolyline,
  MText,
  PcbLayerRole,
  PcbVia,
  Point,
  Polyline2D,
  Polyline3D,
  PolylineFlags,
  readKeyValues,
  setSurveyPoint,
  STYLE_APP,
  surveyPointOf,
  TableEntity,
  TextEntity,
  TextHorizontalAlignment,
  TextVerticalAlignmentType,
  TransformRefused,
  transformEntity,
  translation,
  Transparency,
  XY,
  XYZ,
  type Entity,
  type HatchPatternLine,
  type LineWeightType,
  type TextStyle,
  type PointLabelStyle,
} from '@mintplayer/mercator-cad';
import { ccwSweep, GEOMETRY_TOLERANCE, polylineArea, polylineLength, toRadians, type PolylineVertex } from '@mintplayer/mercator-core';
import { commentOf, setComment } from './comments';
import { elevationOf, turnedHeight } from './heights';
import { hasStaleLinks, STALE_NODES_PROPERTY } from './nodes';
import { symbolInsert } from './point-symbols';
import { ANNOTATION_GEOMETRY, INSERT_GRID_ROWS, insertAttributeRows, textStyleRow, type PropertyDef, type RowGeometry } from './properties-annotation';
import { PCB_GEOMETRY, PCB_PART_ROWS } from './properties-pcb';
import type { StyleDisplay, StyleSize } from './styles-library';
import { clearPaperHeight, paperHeightOf, setPaperHeight } from './text-styles';

// The properties panel's rows, their edits, quick select's query and match properties (docs/mercator_PRD.md §5.38,
// M6). The worker holds the entities and answers from them; the page shows the rows. Angles are radians here.

/** What a row holds: a number, a text, a flag, or a name; colours, lineweights and transparencies are numbers. */
export type PropertyValue = string | number | boolean;

/** How the panel shows and edits a row. */
export type PropertyKind = 'type' | 'text' | 'number' | 'angle' | 'bool' | 'layer' | 'color' | 'linetype' | 'lineweight' | 'transparency' | 'textStyle';

/** A row of the panel: one value, or `varies` when the selection differs (`value` is null then). */
export interface PropertyRow {
  /** The row's key: the page names it (`app.prop<Key>`), and an edit and a query use it. */
  readonly key: string;
  readonly section: 'general' | 'geometry';
  readonly kind: PropertyKind;
  readonly value: PropertyValue | null;
  readonly varies: boolean;
  readonly readOnly: boolean;
}

/** An edit of one row, applied to each entity of the selection. */
export interface PropertyChange {
  readonly key: string;
  readonly value: PropertyValue;
}

/** What an edit looks the drawing's tables up by: a layer and a linetype are objects, named by the panel. */
export interface PlanePattern {
  readonly lines: readonly HatchPatternLine[];
  /** A print-size one follows the drawing's scale (styles PRD D29), and shows as `display` says (D4). */
  readonly size: StyleSize;
  readonly display: StyleDisplay;
}

export interface PropertyTables {
  layer(name: string): Layer | null;
  lineType(name: string): LineType | null;
  /**
   * A pattern that is not built in, by the name a plane takes (styles PRD D34: a style drawing's pattern): its lines at
   * the drawing's scale `1:printScale`, times `scale`, turned by `angle`; null when there is none by that name.
   */
  pattern?(name: string, printScale: number, scale: number, angle: number): PlanePattern | null;
  /** How a survey point's new label looks (surveying PRD D7); without it, as the labels the point has. */
  readonly labels?: PointLabelStyle;
  /** A text style of the drawing by name (annotation PRD D2): what the style row's choice sets; without it the row refuses. */
  textStyle?(name: string): TextStyle | null;
  /** The drawing's scale n of 1:n: what a height on paper (annotation PRD D1) is set at; without it that row refuses. */
  readonly printScale?: number;
  /** Model units that 1 mm of paper stands for at 1:1 (a viewport's scale): 0.001 for a drawing in metres, which is the default. */
  readonly paperUnit?: number;
  /** The sheet's millimetres per paper unit (`mmPerUnitOf`, view-geometry.ts); 1 when the sheet is drawn in mm. */
  readonly paperMmPerUnit?: number;
  /** Drawing units in a metre (drawing-units.ts); 1 when the drawing has no unit. A paper height in mm is multiplied by it. */
  readonly unitsPerMetre?: number;
}

type Def = PropertyDef;

const finite = (v: PropertyValue): v is number => typeof v === 'number' && Number.isFinite(v);
/**
 * The rows an empty value is an answer for, not a missing one: a point without a number, a height or a code, and a shape
 * without a height (leftovers PRD D27: 0 shows as empty, and an empty value is no height).
 */
export const EMPTY_ROWS: ReadonlySet<string> = new Set(['pointNumber', 'pointHeight', 'comment', 'heightZ', 'startHeight', 'endHeight', 'elevation', 'paperHeight', 'viewportScale', 'viaToLayer']);
/** The row that makes a POINT a survey point (surveying PRD D1): whoever sets it replaces the POINT first (`becomesSurveyPoint`). */
export const POINT_NUMBER_ROW = 'pointNumber';
/** The rows of a survey point, which the shapes of a style drawing don't have: its points mark places in a style. */
export const SURVEY_ROWS: ReadonlySet<string> = new Set([POINT_NUMBER_ROW, 'pointHeight']);
const positive = (v: PropertyValue): v is number => finite(v) && v > 0;

// A number row: set by a function that gets a finite number (or one above 0), and says whether it took it.
const numberRow = (key: string, get: (e: any) => number, set?: (e: any, v: number) => void, valid: (v: PropertyValue) => v is number = finite): Def => ({
  key,
  kind: 'number',
  readOnly: set === undefined,
  get,
  set: set === undefined ? undefined : (e, v) => (valid(v) ? (set(e, v), true) : false),
});

const derived = (key: string, get: (e: any) => number, kind: PropertyKind = 'number'): Def => ({ key, kind, readOnly: true, get });

// A height row (leftovers PRD D27): 0 is "no height" and shows as empty, and an empty value sets 0. `read` and `write` hold the
// height of the world, so a normal along -Z turns the sign where the entity keeps its own plane's (`turnedHeight`).
const heightRow = (key: string, read: (e: any) => number, write: (e: any, z: number) => void): Def => ({
  key,
  kind: 'number',
  get: (e) => {
    const z = read(e);
    return z === 0 ? '' : z;
  },
  set: (e, v) => {
    if (v === '') write(e, 0);
    else if (finite(v)) write(e, v);
    else return false;
    return true;
  },
});

// The height of an entity that keeps one, through its own plane: a circle, an ellipse, a text, a symbol or a flat polyline.
const planeHeightRow = (key: string, write: (e: any, z: number) => void): Def => heightRow(key, (e) => turnedHeight(e, elevationOf(e)), write);

const withHeight = (point: XYZ, z: number): XYZ => new XYZ(point.x, point.y, z);

const angleRow = (key: string, get: (e: any) => number, set: (e: any, v: number) => void): Def => ({
  key,
  kind: 'angle',
  get,
  set: (e, v) => (finite(v) ? (set(e, v), true) : false),
});

const flipOf = (entity: any): number => (entity.normal !== undefined && entity.normal.z < 0 ? -1 : 1);

// The whole entity moved by (dx, dy), so what travels with it moves too; false when it has no transform.
function moveBy(entity: Entity, dx: number, dy: number): boolean {
  try {
    transformEntity(entity, translation(dx, dy));
    return true;
  } catch (error) {
    if (error instanceof TransformRefused) return false;
    throw error;
  }
}

const GENERAL: readonly Def[] = [
  { key: 'type', kind: 'type', readOnly: true, get: (e: Entity) => e.objectName() },
  {
    key: 'layer',
    kind: 'layer',
    get: (e: Entity) => e.layer?.name ?? '0',
    set: (e: Entity, v, tables) => {
      const layer = typeof v === 'string' ? tables.layer(v) : null;
      if (layer === null) return false;
      e.layer = layer;
      return true;
    },
  },
  {
    key: 'color',
    kind: 'color',
    get: (e: Entity) => e.color.value,
    set: (e: Entity, v) => {
      if (!finite(v) || !Number.isInteger(v) || v < 0) return false;
      e.color = new Color(v);
      return true;
    },
  },
  {
    key: 'linetype',
    kind: 'linetype',
    get: (e: Entity) => e.lineType?.name ?? 'ByLayer',
    set: (e: Entity, v, tables) => {
      if (typeof v !== 'string') return false;
      const found = tables.lineType(v);
      if (found !== null) e.lineType = found;
      else if (v.toUpperCase() === 'BYLAYER') e.lineType = null;
      else return false;
      return true;
    },
  },
  numberRow('linetypeScale', (e: Entity) => e.lineTypeScale, (e: Entity, v) => (e.lineTypeScale = v), positive),
  {
    key: 'lineweight',
    kind: 'lineweight',
    get: (e: Entity) => e.lineWeight,
    set: (e: Entity, v) => {
      if (!finite(v) || !(v === -1 || v === -2 || v === -3 || v >= 0)) return false;
      // Any weight rounds to the nearest supported one (D74), so the drawing never holds one a DWG cannot.
      e.lineWeight = (v < 0 ? v : nearestLineWeight(v)) as LineWeightType;
      return true;
    },
  },
  {
    key: 'transparency',
    kind: 'transparency',
    get: (e: Entity) => e.transparency.value,
    set: (e: Entity, v) => {
      if (!finite(v)) return false;
      try {
        e.transparency = Transparency.of(v);
      } catch {
        return false;
      }
      return true;
    },
  },
  { ...numberRow('thickness', (e: any) => e.thickness, (e: any, v) => (e.thickness = v)), applies: (e: Entity) => 'thickness' in e },
  // Pythagoras' Commentaar (styles PRD D13, D42): on every shape, and set on a whole selection through the same edit.
  {
    key: 'comment',
    kind: 'text',
    get: (e: Entity) => commentOf(e),
    set: (e: Entity, v, tables) => {
      if (typeof v !== 'string') return false;
      setComment(e, v, tables.labels);
      return true;
    },
  },
];

const HORIZONTAL = ['Left', 'Center', 'Right', 'Aligned', 'Middle', 'Fit'];
const VERTICAL = ['Baseline', 'Bottom', 'Middle', 'Top'];

const tuples = (vertices: readonly { location: { x: number; y: number }; bulge: number }[]): PolylineVertex[] => vertices.map((v) => [v.location.x, v.location.y, v.bulge]);

// A position row: x or y, moved through the entity's own transform.
const positionRow = (key: string, axis: 0 | 1, point: (e: any) => { x: number; y: number }): Def => ({
  key,
  kind: 'number',
  get: (e) => (axis === 0 ? flipOf(e) * point(e).x : point(e).y),
  set: (e, v) => {
    if (!finite(v)) return false;
    const now = axis === 0 ? flipOf(e) * point(e).x : point(e).y;
    return moveBy(e, axis === 0 ? v - now : 0, axis === 1 ? v - now : 0);
  },
});

// A centre or a corner given by its coordinate, set in place (its OCS x flipped for a normal facing down).
const coordinateRow = (key: string, axis: 0 | 1, point: (e: any) => { x: number; y: number }): Def => ({
  key,
  kind: 'number',
  get: (e) => (axis === 0 ? flipOf(e) * point(e).x : point(e).y),
  set: (e, v) => {
    if (!finite(v)) return false;
    if (axis === 0) point(e).x = flipOf(e) * v;
    else point(e).y = v;
    return true;
  },
});

const isPatternHatch = (e: Entity): boolean => e instanceof Hatch && !e.isSolid;

// A hatch's lines are stored already scaled (DXF 41), so a new scale multiplies each by new/old; an old scale of 0 is 1.
function setPatternScale(hatch: Hatch, scale: number): void {
  const ratio = scale / (hatch.patternScale || 1);
  for (const line of hatch.pattern.lines) {
    line.basePoint = new XY(line.basePoint.x * ratio, line.basePoint.y * ratio);
    line.offset = new XY(line.offset.x * ratio, line.offset.y * ratio);
    line.dashLengths = line.dashLengths.map((d) => d * ratio);
  }
  hatch.patternScale = scale;
}

// A new angle turns each line by the difference, with its base point and offset, as HATCHEDIT does.
function setPatternAngle(hatch: Hatch, angle: number): void {
  const delta = angle - hatch.patternAngle;
  const cos = Math.cos(delta);
  const sin = Math.sin(delta);
  const turn = (p: XY): XY => new XY(p.x * cos - p.y * sin, p.x * sin + p.y * cos);
  for (const line of hatch.pattern.lines) {
    line.angle += delta;
    line.basePoint = turn(line.basePoint);
    line.offset = turn(line.offset);
  }
  hatch.patternAngle = angle;
}

// A survey point's number and height (surveying PRD D1, D2); empty without one. An INSERT that stands for a point takes them,
// a symbol without a number too. A POINT that marks a place in a style drawing is no survey point.
const surveyRow = (key: 'pointNumber' | 'pointHeight', get: (e: Insert) => PropertyValue, change: (v: PropertyValue) => Parameters<typeof setSurveyPoint>[1] | null): Def => ({
  key,
  kind: key === 'pointNumber' ? 'text' : 'number',
  applies: (e) => symbolInsert(e),
  get,
  set: (e: Insert, v, tables) => {
    const wanted = change(v);
    // A symbol without a number stays a symbol when none is given.
    if (wanted === null || (v === '' && !isSurveyPoint(e))) return false;
    setSurveyPoint(e, wanted, tables.labels);
    return true;
  },
});
const plainPoint = (e: Entity): e is Point => e instanceof Point && !readKeyValues(e, STYLE_APP).has('role');

/**
 * Whether the changes make the entity a survey point, which it is not yet: a POINT that gets a number, or a symbol that gets a
 * number or a height. Its labels then need their layers, and a POINT the block that replaces it (`pointToSurveyPoint`).
 */
export function becomesSurveyPoint(entity: Entity, changes: readonly PropertyChange[]): boolean {
  const given = (key: string): boolean => changes.some((change) => change.key === key && String(change.value).trim() !== '');
  if (plainPoint(entity)) return given(POINT_NUMBER_ROW);
  return symbolInsert(entity) && !isSurveyPoint(entity) && [...SURVEY_ROWS].some(given);
}

/**
 * A text's height on paper in mm (annotation PRD D1): empty for a text whose height is in drawing units. A number makes it one
 * kept on paper at the drawing's scale (`tables.printScale`), which follows the scale when that changes; empty gives it back its
 * height in drawing units as it is.
 */
const paperHeightRow = (): Def => ({
  key: 'paperHeight',
  kind: 'number',
  get: (e: TextEntity | MText) => paperHeightOf(e)?.mm ?? '',
  set: (e: TextEntity | MText, v, tables) => {
    if (v === '') {
      clearPaperHeight(e);
      return true;
    }
    if (!positive(v) || tables.printScale === undefined) return false;
    setPaperHeight(e, v, tables.printScale, tables.unitsPerMetre ?? 1);
    return true;
  },
});

const GEOMETRY: readonly RowGeometry[] = [
  {
    name: 'LINE',
    test: (e) => e instanceof Line,
    defs: [
      coordinateRow('startX', 0, (e: Line) => e.startPoint),
      coordinateRow('startY', 1, (e: Line) => e.startPoint),
      heightRow('startHeight', (e: Line) => e.startPoint.z, (e: Line, z) => (e.startPoint = withHeight(e.startPoint, z))),
      coordinateRow('endX', 0, (e: Line) => e.endPoint),
      coordinateRow('endY', 1, (e: Line) => e.endPoint),
      heightRow('endHeight', (e: Line) => e.endPoint.z, (e: Line, z) => (e.endPoint = withHeight(e.endPoint, z))),
      derived('length', (e: Line) => Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y)),
      derived('angle', (e: Line) => Math.atan2(e.endPoint.y - e.startPoint.y, e.endPoint.x - e.startPoint.x), 'angle'),
      // In percent of the plan length; empty when an end has no height, or the ends lie above each other.
      {
        key: 'slope',
        kind: 'number',
        readOnly: true,
        get: (e: Line) => {
          const plan = Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y);
          return e.startPoint.z === 0 || e.endPoint.z === 0 || plan === 0 ? '' : (100 * (e.endPoint.z - e.startPoint.z)) / plan;
        },
      },
    ],
  },
  {
    name: 'ARC',
    test: (e) => e instanceof Arc,
    defs: [
      coordinateRow('centerX', 0, (e: Arc) => e.center),
      coordinateRow('centerY', 1, (e: Arc) => e.center),
      planeHeightRow('heightZ', (e: Arc, z) => (e.center = withHeight(e.center, turnedHeight(e, z)))),
      numberRow('radius', (e: Arc) => e.radius, (e: Arc, v) => (e.radius = v), positive),
      angleRow('startAngle', (e: Arc) => e.startAngle, (e: Arc, v) => (e.startAngle = v)),
      angleRow('endAngle', (e: Arc) => e.endAngle, (e: Arc, v) => (e.endAngle = v)),
      derived('arcLength', (e: Arc) => e.radius * ccwSweep(e.startAngle, e.endAngle)),
    ],
  },
  {
    name: 'CIRCLE',
    test: (e) => e instanceof Circle && !(e instanceof Arc),
    defs: [
      coordinateRow('centerX', 0, (e: Circle) => e.center),
      coordinateRow('centerY', 1, (e: Circle) => e.center),
      planeHeightRow('heightZ', (e: Circle, z) => (e.center = withHeight(e.center, turnedHeight(e, z)))),
      numberRow('radius', (e: Circle) => e.radius, (e: Circle, v) => (e.radius = v), positive),
      numberRow('diameter', (e: Circle) => e.radius * 2, (e: Circle, v) => (e.radius = v / 2), positive),
      derived('circumference', (e: Circle) => 2 * Math.PI * e.radius),
      // Calculated, so read-only (leftovers PRD D9); it was the one area that set the radius.
      derived('area', (e: Circle) => Math.PI * e.radius * e.radius),
    ],
  },
  {
    name: 'ELLIPSE',
    test: (e) => e instanceof Ellipse,
    defs: [
      coordinateRow('centerX', 0, (e: Ellipse) => e.center),
      coordinateRow('centerY', 1, (e: Ellipse) => e.center),
      planeHeightRow('heightZ', (e: Ellipse, z) => (e.center = withHeight(e.center, z))),
      derived('majorRadius', (e: Ellipse) => Math.hypot(e.majorAxisEndPoint.x, e.majorAxisEndPoint.y)),
      derived('minorRadius', (e: Ellipse) => Math.hypot(e.majorAxisEndPoint.x, e.majorAxisEndPoint.y) * e.radiusRatio),
      numberRow('radiusRatio', (e: Ellipse) => e.radiusRatio, (e: Ellipse, v) => (e.radiusRatio = v), (v): v is number => finite(v) && v > 0 && v <= 1),
    ],
  },
  {
    name: 'LWPOLYLINE',
    test: (e) => e instanceof LwPolyline,
    defs: [
      { key: 'closed', kind: 'bool', get: (e: LwPolyline) => e.isClosed, set: (e: LwPolyline, v) => (typeof v === 'boolean' ? ((e.isClosed = v), true) : false) },
      numberRow('globalWidth', (e: LwPolyline) => e.constantWidth, (e: LwPolyline, v) => (e.constantWidth = v), (v): v is number => finite(v) && v >= 0),
      planeHeightRow('elevation', (e: LwPolyline, z) => (e.elevation = turnedHeight(e, z))),
      derived('length', (e: LwPolyline) => polylineLength(tuples(e.vertices), e.isClosed)),
      derived('area', (e: LwPolyline) => Math.abs(polylineArea(tuples(e.vertices)))),
    ],
  },
  {
    name: 'POLYLINE',
    test: (e) => e instanceof Polyline2D,
    defs: [
      derived('length', (e: Polyline2D) => polylineLength(tuples(e.vertices), e.isClosed())),
      derived('area', (e: Polyline2D) => Math.abs(polylineArea(tuples(e.vertices)))),
      // The vertices hold the height too: `elevationOf` reads the first one's.
      planeHeightRow('elevation', (e: Polyline2D, z) => {
        const world = turnedHeight(e, z);
        e.elevation = world;
        for (const vertex of e.vertices) vertex.location = withHeight(vertex.location, world);
      }),
    ],
  },
  {
    // A 3D polyline has the same name as a 2D one (`objectName`), so quick select lists them as one type. Its heights are the
    // corners' (the Properties window's list), so it has no height row.
    name: 'POLYLINE',
    test: (e) => e instanceof Polyline3D,
    defs: [
      {
        key: 'closed',
        kind: 'bool',
        get: (e: Polyline3D) => e.isClosed(),
        set: (e: Polyline3D, v) => {
          if (typeof v !== 'boolean') return false;
          e.flags = v ? e.flags | PolylineFlags.ClosedPolylineOrClosedPolygonMeshInM : e.flags & ~(PolylineFlags.ClosedPolylineOrClosedPolygonMeshInM | PolylineFlags.ClosedPolygonMeshInN);
          return true;
        },
      },
      derived('length', (e: Polyline3D) => polylineLength(tuples(e.vertices), e.isClosed())),
      derived('area', (e: Polyline3D) => Math.abs(polylineArea(tuples(e.vertices)))),
    ],
  },
  {
    name: 'TEXT',
    test: (e) => e instanceof TextEntity && e.objectName() === 'TEXT',
    defs: [
      { key: 'contents', kind: 'text', get: (e: TextEntity) => e.value, set: (e: TextEntity, v) => (typeof v === 'string' ? ((e.value = v), true) : false) },
      // A height by hand is in drawing units: the text no longer follows the scale (annotation PRD D1).
      numberRow('height', (e: TextEntity) => e.height, (e: TextEntity, v) => ((e.height = v), clearPaperHeight(e)), positive),
      paperHeightRow(),
      angleRow('rotation', (e: TextEntity) => e.rotation, (e: TextEntity, v) => (e.rotation = v)),
      textStyleRow(),
      {
        key: 'justification',
        kind: 'text',
        readOnly: true,
        get: (e: TextEntity) =>
          e.verticalAlignment === TextVerticalAlignmentType.Baseline ? HORIZONTAL[e.horizontalAlignment] ?? '' : `${VERTICAL[e.verticalAlignment] ?? ''} ${HORIZONTAL[e.horizontalAlignment] ?? ''}`,
      },
      positionRow('positionX', 0, (e: TextEntity) => e.insertPoint),
      positionRow('positionY', 1, (e: TextEntity) => e.insertPoint),
      // `height` is the text's own size, so its place's height has another key.
      planeHeightRow('heightZ', (e: TextEntity, z) => (e.insertPoint = withHeight(e.insertPoint, turnedHeight(e, z)))),
    ],
  },
  {
    name: 'MTEXT',
    test: (e) => e instanceof MText,
    defs: [
      { key: 'contents', kind: 'text', get: (e: MText) => e.value, set: (e: MText, v) => (typeof v === 'string' ? ((e.value = v), true) : false) },
      numberRow('height', (e: MText) => e.height, (e: MText, v) => ((e.height = v), clearPaperHeight(e)), positive),
      paperHeightRow(),
      textStyleRow(),
      positionRow('positionX', 0, (e: MText) => e.insertPoint),
      positionRow('positionY', 1, (e: MText) => e.insertPoint),
      planeHeightRow('heightZ', (e: MText, z) => (e.insertPoint = withHeight(e.insertPoint, turnedHeight(e, z)))),
    ],
  },
  {
    name: 'INSERT',
    // A table is an insert of its block too, with rows of its own (annotation PRD F1).
    test: (e) => e instanceof Insert && !(e instanceof TableEntity),
    dynamic: insertAttributeRows,
    defs: [
      ...INSERT_GRID_ROWS,
      surveyRow('pointNumber', (e) => (isSurveyPoint(e) ? surveyPointOf(e).number : ''), (v) => (typeof v === 'string' ? { number: v.trim() } : null)),
      surveyRow('pointHeight', (e) => surveyPointOf(e).height ?? '', (v) => (v === '' ? { height: null } : finite(v) ? { height: v } : null)),
      { key: 'block', kind: 'text', readOnly: true, get: (e: Insert) => e.block?.name ?? '' },
      // A placed gate's designator and footprint (PCB PRD §5.5 C6).
      ...PCB_PART_ROWS,
      positionRow('positionX', 0, (e: Insert) => e.insertPoint),
      positionRow('positionY', 1, (e: Insert) => e.insertPoint),
      // A survey point or a symbol has `pointHeight` (it is its Z, and its label says it); another block has this one.
      { ...planeHeightRow('heightZ', (e: Insert, z) => (e.insertPoint = withHeight(e.insertPoint, turnedHeight(e, z)))), applies: (e: Entity) => !symbolInsert(e) },
      numberRow('xScale', (e: Insert) => e.xScale, (e: Insert, v) => (e.xScale = v), (v): v is number => finite(v) && v !== 0),
      numberRow('yScale', (e: Insert) => e.yScale, (e: Insert, v) => (e.yScale = v), (v): v is number => finite(v) && v !== 0),
      numberRow('zScale', (e: Insert) => e.zScale, (e: Insert, v) => (e.zScale = v), (v): v is number => finite(v) && v !== 0),
      angleRow('rotation', (e: Insert) => e.rotation, (e: Insert, v) => (e.rotation = v)),
    ],
  },
  {
    name: 'POINT',
    test: (e) => e instanceof Point,
    defs: [
      // The number is set on the INSERT that replaces the POINT (POINT_NUMBER_ROW); it keeps its height in its Z, at 0 it has none.
      { key: POINT_NUMBER_ROW, kind: 'text', applies: plainPoint, get: () => '', set: () => false },
      {
        key: 'pointHeight',
        kind: 'number',
        applies: plainPoint,
        get: (e: Point) => (e.location.z === 0 ? '' : e.location.z),
        set: (e: Point, v) => {
          if (v !== '' && !finite(v)) return false;
          e.location = new XYZ(e.location.x, e.location.y, v === '' ? 0 : v);
          return true;
        },
      },
      positionRow('positionX', 0, (e: Point) => e.location),
      positionRow('positionY', 1, (e: Point) => e.location),
    ],
  },
  {
    name: 'HATCH',
    test: (e) => e instanceof Hatch,
    defs: [
      { ...numberRow('patternScale', (e: Hatch) => e.patternScale || 1, setPatternScale, positive), applies: isPatternHatch },
      { ...angleRow('patternAngle', (e: Hatch) => e.patternAngle, setPatternAngle), applies: isPatternHatch },
    ],
  },
  // Attribute definitions, images, underlays, viewports, dimensions, leaders, tables and MLINE (annotation PRD F1).
  ...ANNOTATION_GEOMETRY,
  // A symbol's pin and a footprint's pad (PCB PRD §5.4 L6).
  ...PCB_GEOMETRY,
];

const geometryOf = (entity: Entity) => GEOMETRY.find((g) => g.test(entity));

/** A type's rows for these entities: its fixed ones, then the ones the entities have of their own (an insert's attributes), each key once. */
function geometryDefs(geometry: RowGeometry, entities: readonly Entity[]): readonly Def[] {
  if (geometry.dynamic === undefined) return geometry.defs;
  const own = new Map<string, Def>();
  for (const entity of entities) for (const def of geometry.dynamic(entity)) if (!own.has(def.key)) own.set(def.key, def);
  return [...geometry.defs, ...own.values()];
}

// The definition of a row of this entity: general, or its type's.
const definitionOf = (entity: Entity, key: string): Def | undefined => {
  const geometry = geometryOf(entity);
  const def = GENERAL.find((d) => d.key === key) ?? (geometry === undefined ? undefined : geometryDefs(geometry, [entity]).find((d) => d.key === key));
  return def !== undefined && (def.applies?.(entity) ?? true) ? def : undefined;
};

const same = (a: PropertyValue, b: PropertyValue): boolean => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) : a === b);

function rowsOf(defs: readonly Def[], section: PropertyRow['section'], entities: readonly Entity[]): PropertyRow[] {
  const rows: PropertyRow[] = [];
  for (const def of defs) {
    const values = entities.filter((e) => def.applies?.(e) ?? true).map((e) => def.get(e));
    if (values.length === 0) continue;
    const varies = values.some((v) => !same(v, values[0]));
    rows.push({ key: def.key, section, kind: def.kind, value: varies ? null : values[0], varies, readOnly: def.readOnly === true });
  }
  return rows;
}

/**
 * The panel's rows for a selection (§5.38): the general rows (type, layer, colour, linetype, linetype scale, lineweight,
 * transparency, thickness), each with the value the entities share or `varies`; and, when they are all of one type, that
 * type's geometry rows.
 */
export function selectionProperties(entities: readonly Entity[]): PropertyRow[] {
  if (entities.length === 0) return [];
  const rows = rowsOf(GENERAL, 'general', entities);
  const geometry = geometryOf(entities[0]);
  if (geometry !== undefined && entities.every((e) => geometry.test(e))) rows.push(...rowsOf(geometryDefs(geometry, entities), 'geometry', entities));
  return rows;
}

/** The rows of these keys, in this order, over the entities that have them; the same `varies` logic as `selectionProperties`. */
export function keyedRows(entities: readonly Entity[], keys: readonly string[]): PropertyRow[] {
  return keys.flatMap((key) => {
    const having = entities.filter((e) => definitionOf(e, key) !== undefined);
    if (having.length === 0) return [];
    const def = definitionOf(having[0], key)!;
    return rowsOf([def], GENERAL.includes(def) ? 'general' : 'geometry', having);
  });
}

/** The value of a row of this entity, or undefined when it has no such row. */
export function propertyValue(entity: Entity, key: string): PropertyValue | undefined {
  return definitionOf(entity, key)?.get(entity);
}

/**
 * The drawing's current layer, colour, linetype and lineweight (§5.35), which new entities take: the panel without a
 * selection. The user's current style (`current`, taken by Take current properties, #761 §4.4) wins over the header's.
 */
export function currentProperties(
  header: { currentLayerName: string; currentEntityColor: Color; currentLineTypeName: string; currentEntityLineWeight: number },
  current: readonly PropertyChange[] = [],
): PropertyRow[] {
  const taken = new Map(current.map((change) => [change.key, change.value]));
  const row = (key: string, kind: PropertyKind, value: PropertyValue): PropertyRow => ({
    key,
    section: 'general',
    kind,
    value: taken.get(key) ?? value,
    varies: false,
    readOnly: true,
  });
  return [
    row('layer', 'layer', header.currentLayerName),
    row('color', 'color', header.currentEntityColor.value),
    row('linetype', 'linetype', header.currentLineTypeName),
    row('lineweight', 'lineweight', header.currentEntityLineWeight),
  ];
}

/**
 * New entities in the user's current style (#761 §4.4, kept by the page, never in the drawing's header): the style's
 * rows are applied as `applyProperties` applies them, so a linetype the drawing lacks is left out. Returns the layer they
 * go on: the style's when the drawing has it, else `fallback` (the header's current layer).
 */
export function inCurrentStyle(entities: readonly Entity[], current: readonly PropertyChange[], tables: PropertyTables, fallback: Layer | null): Layer | null {
  let layer = fallback;
  const others: PropertyChange[] = [];
  for (const change of current) {
    if (change.key !== 'layer') others.push(change);
    else if (typeof change.value === 'string') layer = tables.layer(change.value) ?? fallback;
  }
  for (const entity of entities) applyProperties(entity, others, tables);
  return layer;
}

/**
 * Applies edits of the panel's rows to an entity, in place (§5.38). The keys it did not apply come back: a read-only or
 * unknown row, or a value it cannot take (a layer the drawing lacks, a radius of 0). Give it a copy
 * (`PartialDocument.detached`), not a document's own entity.
 */
export function applyProperties(entity: Entity, changes: readonly PropertyChange[], tables: PropertyTables): string[] {
  const refused: string[] = [];
  for (const { key, value } of changes) {
    const def = definitionOf(entity, key);
    if (def?.set === undefined || def.readOnly === true || !def.set(entity, value, tables)) refused.push(key);
  }
  return refused;
}

const MATCHED = ['layer', 'color', 'linetype', 'linetypeScale', 'lineweight', 'transparency', 'thickness'];

/**
 * What MATCHPROP copies from a source (§5.38): its layer, colour, linetype, linetype scale, lineweight, transparency
 * and thickness, as the changes `applyProperties` takes. Thickness is left out for a source that has none.
 */
export function generalChanges(source: Entity): PropertyChange[] {
  return MATCHED.flatMap((key) => {
    const def = definitionOf(source, key);
    return def === undefined ? [] : [{ key, value: def.get(source) }];
  });
}

// ---- Quick select ----

export type QueryOperator = 'equals' | 'notEquals' | 'greater' | 'less' | 'wildcard' | 'contains';

/**
 * What QSELECT looks for: an entity type (its `objectName`, or null for any), and optionally a property compared with
 * a typed value. Angles are typed in degrees, lineweights in millimetres, colours as in `parseColor`.
 */
export interface QuickSelectQuery {
  readonly type: string | null;
  readonly property: string | null;
  readonly operator: QueryOperator;
  readonly value: string;
}

/** A board's items as quick select names them (followups PRD D7, #884): a track, a via, a pour. */
export const PCB_QUICK_SELECT_TYPES: readonly string[] = ['PCB_TRACK', 'PCB_VIA', 'PCB_ZONE'];

/**
 * The net a board item is on, by its name (`#id` for a net without one), as quick select asks for it (D7). It is a query's property
 * alone, no row of the properties sidebar, so the shape's model has no attribute for it.
 */
export const PCB_NET_PROPERTY = 'pcbNet';

/** What a board item is to quick select: a via, a pour, or a track (a polyline on a copper layer); null for anything else. */
export function pcbItemType(entity: Entity): string | null {
  if (entity instanceof PcbVia) return 'PCB_VIA';
  // A keep-out is a polyline or a hatch too, but no copper.
  if (entity.pcb?.keepOut !== null && entity.pcb?.keepOut !== undefined) return null;
  if (entity instanceof Hatch && entity.pcb?.zone !== null && entity.pcb?.zone !== undefined) return 'PCB_ZONE';
  if (entity instanceof LwPolyline && entity.layer?.pcb?.role === PcbLayerRole.Copper) return 'PCB_TRACK';
  return null;
}

/** The entity types a quick select can look for (their `objectName`s, and the board's items), besides any type. */
export const QUICK_SELECT_TYPES: readonly string[] = [...new Set([...GEOMETRY.map((g) => g.name).filter((name) => !PCB_QUICK_SELECT_TYPES.includes(name)), ...PCB_QUICK_SELECT_TYPES])];

/** The properties a query can compare for a type (or for any type, null): the general ones, then the type's own. */
export function quickSelectProperties(type: string | null): { key: string; kind: PropertyKind }[] {
  // A name can have more than one entry (a 2D and a 3D polyline are both POLYLINE): their rows together, each key once.
  const defs = [...GENERAL.filter((d) => d.key !== 'type'), ...(type === null ? [] : GEOMETRY.filter((g) => g.name === type).flatMap((g) => g.defs))];
  return [...new Map(defs.map((d) => [d.key, { key: d.key, kind: d.kind }])).values()];
}

/** What the Quick select dialog offers for a type: its properties, and a board item's Net (D7), which is a query's alone. */
export function quickSelectQueryProperties(type: string | null): { key: string; kind: PropertyKind }[] {
  const own = quickSelectProperties(type);
  return type === null || PCB_QUICK_SELECT_TYPES.includes(type) ? [...own, { key: PCB_NET_PROPERTY, kind: 'text' }] : own;
}

/** A colour as typed: ByLayer, ByBlock, an index 0 to 255, or #rrggbb; its value, or null. */
export function parseColor(text: string): number | null {
  const t = text.trim();
  if (/^bylayer$/i.test(t)) return colorByLayer.value;
  if (/^byblock$/i.test(t)) return colorByBlock.value;
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(t);
  if (hex !== null) return Color.fromRgb(parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)).value;
  if (!/^\d+$/.test(t)) return null;
  const index = Number(t);
  return index <= 255 ? index : index === 256 ? colorByLayer.value : null;
}

/** A colour as the panel shows it. */
export function formatColor(value: number): string {
  const color = new Color(value);
  if (color.isTrueColor) return `#${[color.r, color.g, color.b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  if (color.isByLayer) return 'ByLayer';
  if (color.isByBlock) return 'ByBlock';
  return value === 257 ? 'ByEntity' : String(value);
}

const decimal = (text: string): number | null => (/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(text.trim()) ? Number(text.trim().replace(',', '.')) : null);

/**
 * The supported lineweight nearest to a weight in hundredths of a millimetre (§5.55, D74): one of the 24 a DWG can hold,
 * so 27 becomes 25 and 300 becomes 211. On a tie the thinner one.
 */
export function nearestLineWeight(hundredths: number): number {
  let nearest = indexedLineWeights[0] as number;
  for (const weight of indexedLineWeights as readonly number[]) {
    if (Math.abs(weight - hundredths) < Math.abs(nearest - hundredths)) nearest = weight;
  }
  return nearest;
}

/**
 * A lineweight as typed: millimetres, rounded to the nearest supported weight (D74), or ByLayer, ByBlock, Default; its
 * value (hundredths of a millimetre), or null for a negative or unreadable weight.
 */
export function parseLineWeight(text: string): number | null {
  const t = text.trim();
  if (/^bylayer$/i.test(t)) return -1;
  if (/^byblock$/i.test(t)) return -2;
  if (/^default$/i.test(t)) return -3;
  const mm = decimal(t);
  if (mm === null || mm < 0) return null;
  return nearestLineWeight(mm * 100);
}

/** A lineweight as the panel shows it. */
export function formatLineWeight(value: number): string {
  return value === -1 ? 'ByLayer' : value === -2 ? 'ByBlock' : value === -3 ? 'Default' : String(value / 100);
}

/** A transparency as typed: 0 to 90 percent, or ByLayer, ByBlock; its value, or null. */
export function parseTransparency(text: string): number | null {
  const t = text.trim();
  if (/^bylayer$/i.test(t)) return -1;
  if (/^byblock$/i.test(t)) return 100;
  const n = decimal(t);
  return n !== null && Number.isInteger(n) && n >= 0 && n <= 90 ? n : null;
}

/** A transparency as the panel shows it. */
export function formatTransparency(value: number): string {
  return value === -1 ? 'ByLayer' : value === 100 ? 'ByBlock' : String(value);
}

const parseFlag = (text: string): boolean | null => {
  const t = text.trim().toLowerCase();
  if (['true', 'yes', '1', 'on', 'ja', 'oui'].includes(t)) return true;
  if (['false', 'no', '0', 'off', 'nee', 'non'].includes(t)) return false;
  return null;
};

// A wildcard pattern as AutoCAD's: * any run, ? any one character, # any digit; the rest as it is, any case.
const wildcard = (pattern: string): RegExp =>
  new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/#/g, '\\d')}$`, 'i');

// A row's value against a typed value: a number compared as numbers, a name as text.
function compare(kind: PropertyKind, actual: PropertyValue, operator: QueryOperator, typed: string): boolean {
  // 'Comment contains' (styles PRD D42): the typed text anywhere in the value, whatever its case.
  if (operator === 'contains') return String(actual).toLowerCase().includes(typed.trim().toLowerCase());
  if (operator === 'wildcard') {
    const shown = kind === 'color' ? formatColor(actual as number) : kind === 'lineweight' ? formatLineWeight(actual as number) : kind === 'transparency' ? formatTransparency(actual as number) : String(actual);
    return wildcard(typed).test(shown);
  }
  // A number there is none of (a point without a height) is found by typing nothing, and is neither less nor more.
  if (kind === 'number' && actual === '') return operator === 'equals' ? typed.trim() === '' : operator === 'notEquals' && typed.trim() !== '';
  let order: number;
  if (typeof actual === 'boolean') {
    const flag = parseFlag(typed);
    if (flag === null || (operator !== 'equals' && operator !== 'notEquals')) return false;
    order = flag === actual ? 0 : 1;
  } else if (typeof actual === 'number') {
    const wanted = kind === 'color' ? parseColor(typed) : kind === 'lineweight' ? parseLineWeight(typed) : kind === 'transparency' ? parseTransparency(typed) : decimal(typed);
    if (wanted === null) return false;
    const target = kind === 'angle' ? toRadians(wanted, 'deg') : wanted;
    order = Math.abs(actual - target) <= 1e-9 * Math.max(1, Math.abs(target)) ? 0 : actual < target ? -1 : 1;
  } else {
    const a = actual.toLowerCase();
    const b = typed.trim().toLowerCase();
    order = a === b ? 0 : a < b ? -1 : 1;
  }
  switch (operator) {
    case 'equals':
      return order === 0;
    case 'notEquals':
      return order !== 0;
    case 'greater':
      return order > 0;
    case 'less':
      return order < 0;
  }
}

/**
 * Whether an entity answers a quick select query (§5.38). An entity without the property, or an unknown one, does not. `nets` names a
 * design's nets for a board item's Net (followups PRD D7).
 */
export function matchesQuery(entity: Entity, query: QuickSelectQuery, nets: ReadonlyMap<number, string> = new Map()): boolean {
  if (query.type !== null && entity.objectName() !== query.type && pcbItemType(entity) !== query.type) return false;
  if (query.property === null) return true;
  if (query.property === STALE_NODES_PROPERTY) return hasStaleLinks(entity, GEOMETRY_TOLERANCE);
  if (query.property === PCB_NET_PROPERTY) {
    const net = entity.pcb?.net ?? 0;
    if (pcbItemType(entity) === null || net === 0) return false;
    return compare('text', nets.get(net) || `#${net}`, query.operator, query.value);
  }
  const def = definitionOf(entity, query.property);
  return def !== undefined && compare(def.kind, def.get(entity), query.operator, query.value);
}
