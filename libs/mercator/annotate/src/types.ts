/**
 * The vocabulary of the builder (annotation PRD D4): plain data in, plain entity specs out. Nothing here knows the CAD
 * library's classes, so the library can change without the builder noticing; `cad-adapter.ts` is the one place that maps.
 *
 * Coordinates are drawing units. A dimension, a leader or a table lies in the plane z = const with the normal +Z; one in
 * another plane is not built (`BuildFlags.unsupportedPlane`).
 */
import type { TextEngine, TextStyleInfo } from '@mintplayer/mercator-text';

export type Pt = readonly [number, number];
export type Pt3 = readonly [number, number, number];

/** A colour: an AutoCAD colour index (0 = by block, 256 = by layer), or a true colour. */
export type AnnotColor = number | { readonly rgb: number };
/** A line weight in 1/100 mm; -1 by layer, -2 by block, -3 default. */
export type AnnotWeight = number;

/** What every output entity carries. `part` says what it is for, so a renderer or a test can find it. */
export interface EntityBase {
  readonly part?: string;
  readonly color?: AnnotColor;
  readonly weight?: AnnotWeight;
  readonly layer?: string;
  readonly linetype?: string;
  /** A stable key (labels, table of coordinates): the same key means the same label when made again (D7, D8). */
  readonly key?: string;
}

export interface LineEntity extends EntityBase {
  readonly kind: 'line';
  readonly a: Pt3;
  readonly b: Pt3;
}
export interface PolylineEntity extends EntityBase {
  readonly kind: 'polyline';
  readonly points: readonly Pt3[];
  readonly closed: boolean;
  /** Constant width, for a wide polyline (an arrow of the dot kind). */
  readonly width?: number;
  /** Bulge per vertex (the segment to the next one); absent = straight. */
  readonly bulges?: readonly number[];
}
/** A SOLID: four corners in the order AutoCAD stores them (1, 2, 4, 3 around). A triangle repeats the third corner. */
export interface SolidEntity extends EntityBase {
  readonly kind: 'solid';
  readonly corners: readonly [Pt3, Pt3, Pt3, Pt3];
}
export interface ArcEntity extends EntityBase {
  readonly kind: 'arc';
  readonly center: Pt3;
  readonly radius: number;
  /** Radians, counter-clockwise from start to end. */
  readonly start: number;
  readonly end: number;
}
export interface CircleEntity extends EntityBase {
  readonly kind: 'circle';
  readonly center: Pt3;
  readonly radius: number;
}
export interface InsertEntity extends EntityBase {
  readonly kind: 'insert';
  readonly block: string;
  readonly at: Pt3;
  readonly rotation: number;
  readonly scale: number;
}
export interface PointEntity extends EntityBase {
  readonly kind: 'point';
  readonly at: Pt3;
}
/** MTEXT, with its codes. `attachment` 1..9 as DXF (5 = middle centre). */
export interface MTextEntity extends EntityBase {
  readonly kind: 'mtext';
  readonly value: string;
  readonly at: Pt3;
  readonly height: number;
  readonly rotation: number;
  readonly attachment: number;
  /** The wrapping width, 0 for none. */
  readonly width: number;
  readonly style?: string;
  /** A mask behind the text (the table's fill, a dimension's text background), as an AutoCAD colour. */
  readonly background?: AnnotColor;
}
/** TEXT: one line. DXF's alignment names. */
export interface TextLineEntity extends EntityBase {
  readonly kind: 'text';
  readonly value: string;
  readonly at: Pt3;
  readonly height: number;
  readonly rotation: number;
  readonly horizontal: 'left' | 'center' | 'right' | 'middle';
  readonly vertical: 'baseline' | 'bottom' | 'middle' | 'top';
  readonly style?: string;
}
/** A hatch: a closed outline filled solid. For a legend's swatch or a north arrow's half. */
export interface FillEntity extends EntityBase {
  readonly kind: 'fill';
  readonly points: readonly Pt3[];
}

export type AnnotEntity =
  | LineEntity
  | PolylineEntity
  | SolidEntity
  | ArcEntity
  | CircleEntity
  | InsertEntity
  | PointEntity
  | MTextEntity
  | TextLineEntity
  | FillEntity;

/** A text style as the builder needs it: what the layout needs, plus the fixed height (0 = the dimension's own). */
export interface TextStyleSpec {
  readonly name: string;
  readonly info: TextStyleInfo;
  /** A style with a height ignores DIMTXT, as AutoCAD does. */
  readonly height: number;
}

/** What the builder asks the host. Everything is a function, so no store is needed (D4: no app, no Angular). */
export interface AnnotContext {
  readonly text: TextEngine;
  /** A text style by name, case-insensitive; undefined for an unknown one. */
  textStyle(name: string): TextStyleSpec | undefined;
  /** The drawing has this block (an arrow block, a user's own). When absent, `blocks` of the result carries a definition. */
  hasBlock?(name: string): boolean;
  /** The text style used when a style names none. */
  readonly defaultTextStyle?: string;
}

/** Things the builder could not do exactly, or left out on purpose. A host shows them once (D28). */
export interface BuildFlags {
  /** Tolerances, limits or a second unit are on: built plainly, not as AutoCAD lays them out (F10, D5). */
  approximateTextParts: boolean;
  /** Not built by the exact rules of the other program: radial, angular, ordinate and arc dimensions (no real drawing asks for them). */
  approximateKind: boolean;
  /** The dimension lies in a plane other than +Z. Nothing was built. */
  unsupportedPlane: boolean;
  /** The text was placed where the dimension had it (user-defined location), not where the rules put it. */
  textKept: boolean;
}

export interface BuildResult {
  readonly entities: AnnotEntity[];
  /** Definitions of the blocks the entities insert and the drawing lacks (arrow blocks), by name. */
  readonly blocks: Map<string, AnnotEntity[]>;
  /** Where the rules put the text (the dimension's group 11), and the measured value (group 42). */
  readonly textMiddlePoint: Pt3;
  readonly measurement: number;
  readonly flags: BuildFlags;
}
