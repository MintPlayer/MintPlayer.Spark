/**
 * The drawing model (docs/mercator_PRD.md D13): what the editor keeps in memory and the server stores in chunks. It
 * follows DXF where a concept exists there, so a DWG or DXF opened through ACadSharp round-trips (D9).
 *
 * Coordinates are in the drawing's CRS units (metres for EPSG:31370), as doubles. Angles are radians, counter-clockwise
 * from the +X axis, as in DXF; the surveying units of D10 are a matter of display (see `angles.ts`).
 */

export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];
/** A position with an optional height. */
export type Position = Vec2 | Vec3;

/**
 * A colour as DXF knows it: an AutoCAD Color Index (`aci`, 1-255; 0 is by block, 256 by layer) or a true colour
 * (`rgb`, 0xRRGGBB). An entity without one is by layer.
 */
export interface Color {
  aci?: number;
  rgb?: number;
}

/** What every entity has. Absent values mean "by layer". */
export interface EntityBase {
  type: string;
  layer: string;
  color?: Color;
  linetype?: string;
  /** Linetype scale of this entity. */
  ltscale?: number;
  /** Lineweight in hundredths of a millimetre, as DXF; -1 by layer, -2 by block, -3 default. */
  lineweight?: number;
  /** Entity data Mercator does not understand, kept for the round trip (D9): the reader's raw group codes. */
  opaque?: unknown;
}

/** A survey point (Stage 3) or a plain DXF POINT. */
export interface PointEntity extends EntityBase {
  type: 'point';
  at: Position;
  /** The point number, unique per drawing when set (Stage 3). */
  number?: string;
  /** The field code, which drives symbols and automatic linework (D22). */
  code?: string;
  /** The point style; by layer when absent. */
  style?: string;
}

export interface LineEntity extends EntityBase {
  type: 'line';
  a: Position;
  b: Position;
}

/** A vertex of a polyline: x, y and the bulge of the segment that starts here (0 is straight). */
export type PolylineVertex = readonly [x: number, y: number, bulge: number];

/** A 2D polyline (DXF LWPOLYLINE): straight and arc segments, an arc's bulge being tan(sweep / 4). */
export interface PolylineEntity extends EntityBase {
  type: 'polyline';
  vertices: PolylineVertex[];
  closed?: boolean;
  elevation?: number;
  /** Constant width, in drawing units. */
  width?: number;
}

export interface ArcEntity extends EntityBase {
  type: 'arc';
  center: Position;
  radius: number;
  /** Start and end angle; the arc runs counter-clockwise from start to end. */
  start: number;
  end: number;
}

export interface CircleEntity extends EntityBase {
  type: 'circle';
  center: Position;
  radius: number;
}

export type TextAlign = 'left' | 'center' | 'right' | 'aligned' | 'middle' | 'fit';
export type TextBaseline = 'baseline' | 'bottom' | 'middle' | 'top';

/** A single-line text (DXF TEXT). Multiline text (MTEXT) comes with Stage 4. */
export interface TextEntity extends EntityBase {
  type: 'text';
  at: Position;
  value: string;
  height: number;
  rotation?: number;
  style?: string;
  align?: TextAlign;
  baseline?: TextBaseline;
  /** Width factor (DXF 41). */
  widthFactor?: number;
}

/** A hatch (S7): boundary loops as polylines, filled solid or with a pattern. */
export interface HatchEntity extends EntityBase {
  type: 'hatch';
  loops: PolylineVertex[][];
  pattern: string;
  solid?: boolean;
  scale?: number;
  angle?: number;
}

/** An entity type Mercator does not draw yet: kept whole, with its extents, so it survives a save and an export. */
export interface UnknownEntity extends EntityBase {
  type: 'unknown';
  dxfType: string;
  extents?: [min: Vec2, max: Vec2];
}

export type Entity =
  | PointEntity
  | LineEntity
  | PolylineEntity
  | ArcEntity
  | CircleEntity
  | TextEntity
  | HatchEntity
  | UnknownEntity;

export type EntityType = Entity['type'];

export interface Layer {
  color: Color;
  linetype: string;
  lineweight?: number;
  off?: boolean;
  frozen?: boolean;
  locked?: boolean;
  /** Whether it plots; true when absent. */
  plot?: boolean;
  description?: string;
}

/**
 * A linetype (DXF LTYPE, `.lin`): the dash pattern in drawing units, positive a dash, negative a gap, zero a dot.
 * Complex linetypes with symbols come in Stage 4.
 */
export interface Linetype {
  description?: string;
  pattern: number[];
}

export interface TextStyle {
  font: string;
  /** A fixed height, or 0 to take the height from each text. */
  height?: number;
  widthFactor?: number;
  oblique?: number;
}

/** A saved view: the centre and the drawing units across the view's height. */
export interface NamedView {
  center: Vec2;
  height: number;
  rotation?: number;
}

/** The drawing's tables, each keyed by name. The server stores them as one JSON document beside the chunks. */
export interface Tables {
  layers: Record<string, Layer>;
  linetypes: Record<string, Linetype>;
  textStyles: Record<string, TextStyle>;
  views: Record<string, NamedView>;
  /** The DXF header variables Mercator keeps but does not interpret, for the round trip. */
  header?: Record<string, unknown>;
}

/** The tables of a new drawing: layer 0 and the linetypes every DXF has. */
export function emptyTables(): Tables {
  return {
    layers: { '0': { color: { aci: 7 }, linetype: 'Continuous' } },
    linetypes: {
      ByLayer: { pattern: [] },
      ByBlock: { pattern: [] },
      Continuous: { description: 'Solid line', pattern: [] },
    },
    textStyles: { Standard: { font: 'txt' } },
    views: {},
  };
}

/** A drawing's content as the editor holds it. */
export interface Content {
  tables: Tables;
  entities: Map<string, Entity>;
}
