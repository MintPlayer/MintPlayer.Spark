/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  AttributeDefinition,
  AttributeFlags,
  Dimension,
  DimensionAligned,
  DimensionAngular2Line,
  DimensionAngular3Pt,
  DimensionArc,
  DimensionDiameter,
  DimensionLinear,
  DimensionOrdinate,
  DimensionRadius,
  Insert,
  isSurveyPoint,
  Leader,
  MLine,
  MLineFlags,
  MultiLeader,
  PdfUnderlay,
  RasterImage,
  TableEntity,
  TextVerticalAlignmentType,
  UnderlayDisplayFlags,
  Viewport,
  ViewportStatusFlags,
  XY,
  XYZ,
  ImageDisplayFlags,
  type Entity,
} from '@mintplayer/mercator-cad';
import { changeKeyValues } from '@mintplayer/mercator-cad';
import { VIEW_APP, viewportCorrection } from '@mintplayer/mercator-render';
import { fieldOf } from './attribute-fields';
import { attributeTagRefusal } from './attributes';
import { DIMENSION_EDIT_ROWS } from './dimension-edit';
import { LEADER_EDIT_ROWS, MULTILEADER_EDIT_ROWS } from './leader-edit';
import { METRES_PER_MM, setViewportScale, viewportScaleOf } from './viewport-scale';
import { layersOffOf } from './underlay-plans';
import { isPartDesignator } from './properties-pcb';
import type { PropertyKind, PropertyTables, PropertyValue } from './properties';

// The property rows of what the panel did not know (annotation PRD F1, D17): attribute definitions, an insert's attributes and
// grid, images, PDF underlays, viewports, dimensions, leaders, tables and MLINE. A row is read-only where a change is not built;
// dimensions, leaders, multileaders, tables and MLINE are read-only for now, as the builder (libs/mercator/annotate) comes later.
// Written as `properties.ts` writes its rows, in a file of its own: that one is large already.

/** A row of the panel: as `properties.ts` has them. */
export interface PropertyDef {
  readonly key: string;
  readonly kind: PropertyKind;
  readonly readOnly?: boolean;
  readonly applies?: (entity: any) => boolean;
  get(entity: any): PropertyValue;
  set?(entity: any, value: PropertyValue, tables: PropertyTables): boolean;
}

/** An entity type's rows. `dynamic` rows depend on the entity itself (an insert's attributes, one row for each tag). */
export interface RowGeometry {
  readonly name: string;
  readonly test: (entity: Entity) => boolean;
  readonly defs: readonly PropertyDef[];
  readonly dynamic?: (entity: Entity) => readonly PropertyDef[];
}

const finite = (v: PropertyValue): v is number => typeof v === 'number' && Number.isFinite(v);
const positive = (v: PropertyValue): v is number => finite(v) && v > 0;

const number = (key: string, get: (e: any) => number, set?: (e: any, v: number) => void, valid: (v: PropertyValue) => v is number = finite): PropertyDef => ({
  key,
  kind: 'number',
  readOnly: set === undefined,
  get,
  set: set === undefined ? undefined : (e, v) => (valid(v) ? (set(e, v), true) : false),
});

const text = (key: string, get: (e: any) => string, set?: (e: any, v: string) => boolean): PropertyDef => ({
  key,
  kind: 'text',
  readOnly: set === undefined,
  get,
  set: set === undefined ? undefined : (e, v) => (typeof v === 'string' ? set(e, v) : false),
});

const angle = (key: string, get: (e: any) => number, set: (e: any, v: number) => void): PropertyDef => ({
  key,
  kind: 'angle',
  get,
  set: (e, v) => (finite(v) ? (set(e, v), true) : false),
});

const flag = (key: string, get: (e: any) => boolean, set?: (e: any, v: boolean) => void): PropertyDef => ({
  key,
  kind: 'bool',
  readOnly: set === undefined,
  get,
  set: set === undefined ? undefined : (e, v) => (typeof v === 'boolean' ? (set(e, v), true) : false),
});

/** A level between 0 and 100 as a whole number, as AutoCAD's brightness, contrast and fade are. */
const percent = (key: string, get: (e: any) => number, set: (e: any, v: number) => void, [low, high]: readonly [number, number] = [0, 100]): PropertyDef =>
  number(key, get, (e, v) => set(e, Math.round(v)), (v): v is number => finite(v) && v >= low && v <= high);

const withBit = (value: number, bit: number, on: boolean): number => (on ? value | bit : value & ~bit);

// ---- Attribute definitions ----

const attributeFlag = (key: string, bit: number): PropertyDef => flag(key, (e: AttributeDefinition) => (e.flags & bit) !== 0, (e: AttributeDefinition, v) => (e.flags = withBit(e.flags, bit, v)));

const HORIZONTAL = ['Left', 'Center', 'Right', 'Aligned', 'Middle', 'Fit'];
const VERTICAL = ['Baseline', 'Bottom', 'Middle', 'Top'];

const ATTRIBUTE_DEFINITION: RowGeometry = {
  name: 'ATTDEF',
  test: (e) => e instanceof AttributeDefinition,
  defs: [
    // A new tag may have no space; that the block has no other with it is for the command, which knows the block.
    text('attributeTag', (e: AttributeDefinition) => e.tagName, (e: AttributeDefinition, v) => (attributeTagRefusal(v, []) === null ? ((e.tagName = v), true) : false)),
    text('attributePrompt', (e: AttributeDefinition) => e.prompt, (e: AttributeDefinition, v) => ((e.prompt = v), true)),
    text('attributeDefault', (e: AttributeDefinition) => e.value, (e: AttributeDefinition, v) => ((e.value = v), true)),
    { key: 'attributeStyle', kind: 'textStyle', get: (e: AttributeDefinition) => e.style?.name ?? 'Standard', set: (e: AttributeDefinition, v, tables) => setStyle(e, v, tables) },
    number('height', (e: AttributeDefinition) => e.height, (e: AttributeDefinition, v) => (e.height = v), positive),
    angle('rotation', (e: AttributeDefinition) => e.rotation, (e: AttributeDefinition, v) => (e.rotation = v)),
    text(
      'justification',
      (e: AttributeDefinition) => (e.verticalAlignment === TextVerticalAlignmentType.Baseline ? HORIZONTAL[e.horizontalAlignment] ?? '' : `${VERTICAL[e.verticalAlignment] ?? ''} ${HORIZONTAL[e.horizontalAlignment] ?? ''}`),
    ),
    attributeFlag('attributeInvisible', AttributeFlags.Hidden),
    attributeFlag('attributeConstant', AttributeFlags.Constant),
    attributeFlag('attributeVerify', AttributeFlags.Verify),
    attributeFlag('attributePreset', AttributeFlags.Preset),
    flag('attributeLocked', (e: AttributeDefinition) => e.isLocked, (e: AttributeDefinition, v) => (e.isLocked = v)),
    flag('attributeMultiline', (e: AttributeDefinition) => e.mText !== null),
    text('attributeField', (e: AttributeDefinition) => fieldOf(e)?.kind ?? ''),
    number('positionX', (e: AttributeDefinition) => e.insertPoint.x, (e: AttributeDefinition, v) => (e.insertPoint = new XYZ(v, e.insertPoint.y, e.insertPoint.z))),
    number('positionY', (e: AttributeDefinition) => e.insertPoint.y, (e: AttributeDefinition, v) => (e.insertPoint = new XYZ(e.insertPoint.x, v, e.insertPoint.z))),
  ],
};

function setStyle(e: { style: any }, v: PropertyValue, tables: PropertyTables): boolean {
  const style = typeof v === 'string' ? tables.textStyle?.(v) ?? null : null;
  if (style === null) return false;
  e.style = style;
  return true;
}

/** The text style row of TEXT, MTEXT: a choice among the drawing's styles. */
export const textStyleRow = (): PropertyDef => ({ key: 'style', kind: 'textStyle', get: (e: { style: { name: string } | null }) => e.style?.name ?? 'Standard', set: (e, v, tables) => setStyle(e, v, tables) });

// ---- Inserts: the attributes' values, and a grid ----

/** The rows of an insert's attributes are `attr.<TAG>`. */
export const ATTRIBUTE_ROW_PREFIX = 'attr.';

/** One row for each attribute an insert holds (not a survey point's labels, which have their own rows): its value, editable. */
export function insertAttributeRows(entity: Entity): PropertyDef[] {
  if (!(entity instanceof Insert) || isSurveyPoint(entity)) return [];
  return entity.attributes.filter((attribute) => !isPartDesignator(entity, attribute.tagName)).map(
    (attribute): PropertyDef => {
      const tag = attribute.tagName;
      const find = (e: Insert) => e.attributes.find((a) => a.tagName.toUpperCase() === tag.toUpperCase());
      return {
        key: `${ATTRIBUTE_ROW_PREFIX}${tag}`,
        kind: 'text',
        applies: (e: Entity) => e instanceof Insert && find(e) !== undefined,
        get: (e: Insert) => find(e)?.value ?? '',
        set: (e: Insert, v) => {
          const target = find(e);
          if (target === undefined || typeof v !== 'string') return false;
          target.value = v;
          if (target.mText !== null) target.mText.value = v;
          return true;
        },
      };
    },
  );
}

/** The rows of an array of inserts (MINSERT), which an ordinary insert shows as 1 and 0. */
export const INSERT_GRID_ROWS: readonly PropertyDef[] = [
  number('insertRows', (e: Insert) => e.rowCount, (e: Insert, v) => (e.rowCount = Math.round(v)), (v): v is number => finite(v) && v >= 1 && v <= 10000),
  number('insertColumns', (e: Insert) => e.columnCount, (e: Insert, v) => (e.columnCount = Math.round(v)), (v): v is number => finite(v) && v >= 1 && v <= 10000),
  number('insertRowSpacing', (e: Insert) => e.rowSpacing, (e: Insert, v) => (e.rowSpacing = v)),
  number('insertColumnSpacing', (e: Insert) => e.columnSpacing, (e: Insert, v) => (e.columnSpacing = v)),
];

// ---- Images ----

const length = (x: number, y: number): number => Math.hypot(x, y);

/** The image's turn: the direction of its pixel row. */
const imageTurn = (e: RasterImage): number => Math.atan2(e.uVector.y, e.uVector.x);

/** Turns both pixel vectors by `delta` about the image's own insertion point. */
function turnImage(e: RasterImage, delta: number): void {
  const [c, s] = [Math.cos(delta), Math.sin(delta)];
  const turn = (v: XYZ): XYZ => new XYZ(v.x * c - v.y * s, v.x * s + v.y * c, v.z);
  e.uVector = turn(e.uVector);
  e.vVector = turn(e.vVector);
}

/** Resizes the image about its insertion point, its pixels staying square (the aspect is kept, as AutoCAD's image grips keep it). */
function scaleImage(e: RasterImage, k: number): void {
  e.uVector = new XYZ(e.uVector.x * k, e.uVector.y * k, e.uVector.z * k);
  e.vVector = new XYZ(e.vVector.x * k, e.vVector.y * k, e.vVector.z * k);
}

const imageWidth = (e: RasterImage): number => length(e.uVector.x, e.uVector.y) * e.size.x;
const imageHeight = (e: RasterImage): number => length(e.vVector.x, e.vVector.y) * e.size.y;

const IMAGE: RowGeometry = {
  name: 'IMAGE',
  test: (e) => e instanceof RasterImage,
  defs: [
    text('imageFile', (e: RasterImage) => e.definition?.fileName ?? ''),
    number('imageWidth', imageWidth, (e: RasterImage, v) => scaleImage(e, v / imageWidth(e)), (v): v is number => positive(v)),
    number('imageHeight', imageHeight, (e: RasterImage, v) => scaleImage(e, v / imageHeight(e)), (v): v is number => positive(v)),
    number('positionX', (e: RasterImage) => e.insertPoint.x, (e: RasterImage, v) => (e.insertPoint = new XYZ(v, e.insertPoint.y, e.insertPoint.z))),
    number('positionY', (e: RasterImage) => e.insertPoint.y, (e: RasterImage, v) => (e.insertPoint = new XYZ(e.insertPoint.x, v, e.insertPoint.z))),
    angle('rotation', imageTurn, (e: RasterImage, v) => turnImage(e, v - imageTurn(e))),
    percent('imageBrightness', (e: RasterImage) => e.brightness, (e: RasterImage, v) => (e.brightness = v)),
    percent('imageContrast', (e: RasterImage) => e.contrast, (e: RasterImage, v) => (e.contrast = v)),
    percent('imageFade', (e: RasterImage) => e.fade, (e: RasterImage, v) => (e.fade = v)),
    flag('imageVisible', (e: RasterImage) => (e.flags & ImageDisplayFlags.ShowImage) !== 0, (e: RasterImage, v) => (e.flags = withBit(e.flags, ImageDisplayFlags.ShowImage, v))),
    flag('imageTransparent', (e: RasterImage) => (e.flags & ImageDisplayFlags.TransparencyIsOn) !== 0, (e: RasterImage, v) => (e.flags = withBit(e.flags, ImageDisplayFlags.TransparencyIsOn, v))),
    // A frame is a setting of the whole drawing (RASTERVARIABLES), not of an image: it has no row here.
    flag(
      'imageClipped',
      (e: RasterImage) => e.clippingState,
      (e: RasterImage, v) => {
        e.clippingState = v;
        e.flags = withBit(e.flags, ImageDisplayFlags.UseClippingBoundary, v);
      },
    ),
  ],
};

// ---- PDF underlays ----

const UNDERLAY: RowGeometry = {
  name: 'PDFUNDERLAY',
  test: (e) => e instanceof PdfUnderlay,
  defs: [
    text('underlayFile', (e: PdfUnderlay) => e.definition?.file ?? ''),
    // The PDF layers switched off (the pdfLayers command changes them).
    text('underlayLayersOff', (e: PdfUnderlay) => layersOffOf(e).join(', ')),
    // The page is the definition's, which every underlay of the same page shares: it is changed by placing another underlay.
    text('underlayPage', (e: PdfUnderlay) => (e.definition as { page?: string } | null)?.page ?? ''),
    number(
      'underlayScale',
      (e: PdfUnderlay) => e.xScale,
      (e: PdfUnderlay, v) => {
        e.xScale = v;
        e.yScale = v;
        e.zScale = v;
      },
      positive,
    ),
    angle('rotation', (e: PdfUnderlay) => e.rotation, (e: PdfUnderlay, v) => (e.rotation = v)),
    number('positionX', (e: PdfUnderlay) => e.insertPoint.x, (e: PdfUnderlay, v) => (e.insertPoint = new XYZ(v, e.insertPoint.y, e.insertPoint.z))),
    number('positionY', (e: PdfUnderlay) => e.insertPoint.y, (e: PdfUnderlay, v) => (e.insertPoint = new XYZ(e.insertPoint.x, v, e.insertPoint.z))),
    // AutoCAD's ranges: fade 0 to 80, contrast 20 to 100.
    percent('underlayFade', (e: PdfUnderlay) => e.fade, (e: PdfUnderlay, v) => (e.fade = v), [0, 80]),
    percent('underlayContrast', (e: PdfUnderlay) => e.contrast, (e: PdfUnderlay, v) => (e.contrast = v), [20, 100]),
    flag('underlayMonochrome', (e: PdfUnderlay) => (e.flags & UnderlayDisplayFlags.Monochrome) !== 0, (e: PdfUnderlay, v) => (e.flags = withBit(e.flags, UnderlayDisplayFlags.Monochrome, v))),
    flag('underlayAdjustForBackground', (e: PdfUnderlay) => (e.flags & UnderlayDisplayFlags.AdjustForBackground) !== 0, (e: PdfUnderlay, v) => (e.flags = withBit(e.flags, UnderlayDisplayFlags.AdjustForBackground, v))),
    flag('underlayVisible', (e: PdfUnderlay) => (e.flags & UnderlayDisplayFlags.ShowUnderlay) !== 0, (e: PdfUnderlay, v) => (e.flags = withBit(e.flags, UnderlayDisplayFlags.ShowUnderlay, v))),
    flag('underlayClipped', (e: PdfUnderlay) => (e.flags & UnderlayDisplayFlags.ClippingOn) !== 0, (e: PdfUnderlay, v) => (e.flags = withBit(e.flags, UnderlayDisplayFlags.ClippingOn, v))),
  ],
};

// ---- Viewports ----

const statusFlag = (key: string, bit: number, inverted = false): PropertyDef =>
  flag(
    key,
    (e: Viewport) => ((e.status & bit) !== 0) !== inverted,
    (e: Viewport, v) => (e.status = withBit(e.status, bit, v !== inverted)),
  );

const VIEWPORT: RowGeometry = {
  name: 'VIEWPORT',
  test: (e) => e instanceof Viewport,
  defs: [
    // 1:n, as the surveyor says it. The paper is in mm and the model in metres unless the page says otherwise (`tables.paperUnit`).
    {
      key: 'viewportScale',
      kind: 'number',
      get: (e: Viewport) => viewportScaleOf(e) ?? '',
      set: (e: Viewport, v, tables) => finite(v) && setViewportScale(e, v, tables.paperUnit ?? METRES_PER_MM, tables.paperMmPerUnit ?? 1),
    },
    number('positionX', (e: Viewport) => e.center.x, (e: Viewport, v) => (e.center = new XYZ(v, e.center.y, e.center.z))),
    number('positionY', (e: Viewport) => e.center.y, (e: Viewport, v) => (e.center = new XYZ(e.center.x, v, e.center.z))),
    number('viewportWidth', (e: Viewport) => e.width, (e: Viewport, v) => (e.width = v), positive),
    // A taller frame at the same scale shows more of the model: the model height follows.
    number(
      'viewportHeight',
      (e: Viewport) => e.height,
      (e: Viewport, v) => {
        if (e.height > 0) e.viewHeight *= v / e.height;
        e.height = v;
      },
      positive,
    ),
    number('viewCenterX', (e: Viewport) => e.viewCenter.x, (e: Viewport, v) => (e.viewCenter = new XY(v, e.viewCenter.y))),
    number('viewCenterY', (e: Viewport) => e.viewCenter.y, (e: Viewport, v) => (e.viewCenter = new XY(e.viewCenter.x, v))),
    angle('rotation', (e: Viewport) => e.twistAngle, (e: Viewport, v) => (e.twistAngle = v)),
    statusFlag('viewportLocked', ViewportStatusFlags.ViewportZoomLocking),
    statusFlag('viewportOn', ViewportStatusFlags.ViewportOff, true),
    // The factor that corrects texts and line weights in this view (D22); 1 is none. The export registers VIEW_APP.
    number('viewportCorrection', (e: Viewport) => viewportCorrection(e), (e: Viewport, v) => changeKeyValues(e, VIEW_APP, { correction: v === 1 ? null : v }), positive),
    // The layers frozen in this view only (changed by the viewFreeze command).
    text('viewportFrozenLayers', (e: Viewport) => e.frozenLayers.map((layer) => layer.name).join(', ')),
    flag('viewportClipped', (e: Viewport) => e.boundary !== null || (e.status & ViewportStatusFlags.NonRectangularClipping) !== 0),
  ],
};

// ---- Dimensions, leaders, tables, MLINE: read-only for now ----

function dimensionKind(e: Dimension): string {
  if (e instanceof DimensionLinear) return 'linear';
  if (e instanceof DimensionAligned) return 'aligned';
  if (e instanceof DimensionAngular2Line) return 'angular';
  if (e instanceof DimensionAngular3Pt) return 'angular3Point';
  if (e instanceof DimensionRadius) return 'radius';
  if (e instanceof DimensionDiameter) return 'diameter';
  if (e instanceof DimensionOrdinate) return 'ordinate';
  if (e instanceof DimensionArc) return 'arcLength';
  return 'dimension';
}

/** An angular dimension measures an angle, in radians; every other kind a length (or a coordinate). */
const measuresAngle = (e: Dimension): boolean => e instanceof DimensionAngular2Line || e instanceof DimensionAngular3Pt;

const DIMENSION: RowGeometry = {
  name: 'DIMENSION',
  test: (e) => e instanceof Dimension,
  defs: [
    text('dimensionKind', dimensionKind),
    text('dimensionStyle', (e: Dimension) => e.style?.name ?? ''),
    { ...number('dimensionMeasurement', (e: Dimension) => e.measurement), applies: (e: Dimension) => !measuresAngle(e) },
    { key: 'dimensionAngle', kind: 'angle', readOnly: true, applies: measuresAngle, get: (e: Dimension) => e.measurement },
    // The typed text ('<>' stands for the measured length, empty is the measured length: D23), the text's place, whether it was
    // moved by hand, and the arrows' flips: editable (`dimension-edit.ts`); the worker builds the block again after an edit.
    ...DIMENSION_EDIT_ROWS,
  ],
};

const LEADER: RowGeometry = {
  name: 'LEADER',
  test: (e) => e instanceof Leader,
  defs: [
    text('leaderStyle', (e: Leader) => e.style?.name ?? ''),
    number('leaderVertices', (e: Leader) => e.vertices.length),
    // Editable (`leader-edit.ts`): an old LEADER stays a LEADER when it is changed.
    ...LEADER_EDIT_ROWS,
  ],
};

const MULTILEADER: RowGeometry = {
  name: 'MULTILEADER',
  test: (e) => e instanceof MultiLeader,
  defs: [
    text('leaderStyle', (e: MultiLeader) => e.style?.name ?? ''),
    // The rows that have an operation (annotation PRD D29, M12): the text, the arrow size, the landing, the gap, the height, the frame, the curve.
    ...MULTILEADER_EDIT_ROWS,
    number('leaderLines', (e: MultiLeader) => e.contextData.leaderRoots.reduce((sum, root) => sum + root.lines.length, 0)),
    number('leaderScale', (e: MultiLeader) => e.scaleFactor),
  ],
};

const TABLE: RowGeometry = {
  name: 'TABLE',
  test: (e) => e instanceof TableEntity,
  defs: [
    text('tableStyle', (e: TableEntity) => e.style.name),
    number('tableRows', (e: TableEntity) => e.content.rows.length),
    number('tableColumns', (e: TableEntity) => e.content.columns.length),
    number('positionX', (e: TableEntity) => e.insertPoint.x),
    number('positionY', (e: TableEntity) => e.insertPoint.y),
  ],
};

const MLINE_ROWS: RowGeometry = {
  name: 'MLINE',
  test: (e) => e instanceof MLine,
  defs: [
    text('mlineStyle', (e: MLine) => e.style?.name ?? ''),
    number('mlineScale', (e: MLine) => e.scaleFactor),
    number('mlineVertices', (e: MLine) => e.vertices.length),
    flag('mlineClosed', (e: MLine) => (e.flags & MLineFlags.Closed) !== 0),
  ],
};

/** The geometry rows of the annotation entities, for `properties.ts` to list after its own. */
export const ANNOTATION_GEOMETRY: readonly RowGeometry[] = [ATTRIBUTE_DEFINITION, IMAGE, UNDERLAY, VIEWPORT, DIMENSION, LEADER, MULTILEADER, TABLE, MLINE_ROWS];
