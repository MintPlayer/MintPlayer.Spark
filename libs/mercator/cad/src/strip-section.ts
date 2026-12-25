import { arcOf, segmentsOf } from '@mintplayer/mercator-core';
import { polyline3D } from './edits';
import type { BlockRecord } from './generated/blocks/blockrecord';
import type { CadDocument } from './generated/document';
import type { Entity } from './generated/entities/entity';
import { RasterImage } from './generated/entities/image';
import { Arc, Circle, Line, Point } from './generated/entities/line';
import { LwPolyline } from './generated/entities/lwpolyline';
import type { Polyline3D } from './generated/entities/polyline';
import { XYZ } from './generated/math/points';
import { Layer } from './generated/tables/layer';
import { Color } from './generated/color';
import { setDrawingScale } from './drawing-scale';
import { arcSegments } from './pat';
import { jsonOf, recordIn, textRecord } from './xrecord-json';

// The drawing of a strip through a point cloud (docs/mercator_3d_views_PRD.md D44, D45): the points in it as ordinary points on a layer that can be snapped
// to and not selected, and where the strip stood. That is kept as an XRecord in the root dictionary, so a DXF or DWG has it too.

/** The name of the XRecord. */
export const STRIP_RECORD = 'MERCATOR_STRIP';

type Triple = readonly [number, number, number];

/** Where a strip stands, in metres and in the coordinates of its project. */
export interface StripPlane {
  /** Its corner at the left, below, nearest to who looks at it. */
  readonly origin: Triple;
  /** Both of length 1. */
  readonly right: Triple;
  readonly up: Triple;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  /** It lies level, as a floor plan, and its drawing has the coordinates of the project. Else x is the distance along the line, and y the height. */
  readonly level: boolean;
  /** The project's system; null: it has none. */
  readonly crs: string | null;
}

/** The layers that hold what was collected; all others are the user's. */
export interface StripLayers {
  readonly points: string;
  readonly picture: string;
}

/**
 * The handles that are kept for what is collected: the lowest of the drawing's own. An entity is drawn in the order of its handle, so the points of a strip
 * that is made again still lie under what was drawn over the first ones, and the picture between the two.
 */
export interface StripHandles {
  readonly points: number;
  /** The first free one for a picture and what it needs. */
  readonly picture: number;
  readonly end: number;
}

/** Points on a strip, in metres. */
export interface StripPlaces {
  readonly x: ArrayLike<number>;
  readonly y: ArrayLike<number>;
  readonly depth?: ArrayLike<number>;
}

export interface KeptStrip {
  readonly plane: StripPlane;
  readonly layers: StripLayers;
  readonly handles: StripHandles;
}

/** The most points that a strip's drawing takes: more are thinned further. */
export const MOST_STRIP_POINTS = 200_000;
/** For the pictures of all the times that it is made again: each takes some five. */
const PICTURE_HANDLES = 10_000;

/** Where a place on the strip, so far from its left and its bottom, is in its drawing. */
export function stripInDrawing({ origin, right, up, level }: StripPlane, x: number, y: number): readonly [number, number] {
  return level ? [origin[0] + right[0] * x + up[0] * y, origin[1] + right[1] * x + up[1] * y] : [x, origin[2] + y];
}

/** Where a place in the drawing of a strip is in space: in the middle of its depth. */
export function stripInSpace({ origin, right, up, depth, level }: StripPlane, x: number, y: number): Triple {
  if (level) return [x, y, origin[2] - depth / 2];
  // Away from who looks: the up and the right are level and upright, so this is their cross product, and it has no height.
  const away: readonly [number, number] = [-right[1], right[0]];
  return [origin[0] + right[0] * x + (away[0] * depth) / 2, origin[1] + right[1] * x + (away[1] * depth) / 2, y];
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isTriple = (value: unknown): value is Triple => Array.isArray(value) && value.length === 3 && value.every(isNumber);

/** An arc has no place in space of its own in every plane, so it becomes chords this near to it, in metres. */
const SAG = 0.001;

type Pair = readonly [number, number];

/** The corners of a shape that is drawn on a strip; null for one that is no line. */
function cornersOf(entity: Entity): { readonly corners: readonly Pair[]; readonly closed: boolean } | null {
  const round = (center: Pair, radius: number, start: number, end: number): Pair[] => {
    const chords = arcSegments([center[0], center[1]], radius, start, end, SAG);
    return [chords[0].from, ...chords.map(({ to }) => to)] as Pair[];
  };
  if (entity instanceof Line) return { corners: [[entity.startPoint.x, entity.startPoint.y], [entity.endPoint.x, entity.endPoint.y]], closed: false };
  if (entity instanceof Arc) return { corners: round([entity.center.x, entity.center.y], entity.radius, entity.startAngle, entity.endAngle), closed: false };
  if (entity instanceof Circle) return { corners: round([entity.center.x, entity.center.y], entity.radius, 0, 0).slice(0, -1), closed: true };
  if (!(entity instanceof LwPolyline) || entity.vertices.length < 2) return null;
  const segments = segmentsOf(entity.vertices.map(({ location, bulge }) => [location.x, location.y, bulge] as const), entity.isClosed);
  const corners: Pair[] = [[segments[0].a[0], segments[0].a[1]]];
  for (const segment of segments) {
    const arc = arcOf(segment);
    if (arc !== null) {
      const [start, end] = [arc.startAngle, arc.startAngle + arc.sweep];
      const along = arc.sweep > 0 ? round(arc.center, arc.radius, start, end) : round(arc.center, arc.radius, end, start).reverse();
      corners.push(...along.slice(1, -1));
    }
    corners.push([segment.b[0], segment.b[1]]);
  }
  return { corners: entity.isClosed ? corners.slice(0, -1) : corners, closed: entity.isClosed };
}

/** A shape that is drawn on a strip, as a 3D polyline at its place in the project (D46); null for one that is no line. */
export function shapeInSpace(plane: StripPlane, entity: Entity): Polyline3D | null {
  const drawn = cornersOf(entity);
  return drawn === null ? null : polyline3D(drawn.corners.map(([x, y]) => new XYZ(...stripInSpace(plane, x, y))), drawn.closed);
}

/** What `keepStrip` wrote; null for anything else, also when another program changed it. */
export function keptStripOf(value: unknown): KeptStrip | null {
  const { plane, layers, handles } = (value ?? {}) as { readonly plane?: Partial<StripPlane>; readonly layers?: Partial<StripLayers>; readonly handles?: Partial<StripHandles> };
  if (plane == null || layers == null || handles == null || typeof layers.points !== 'string' || typeof layers.picture !== 'string') return null;
  const { origin, right, up, width, height, depth, level, crs } = plane;
  if (![origin, right, up].every(isTriple) || ![width, height, depth].every(isNumber) || typeof level !== 'boolean' || (crs !== null && typeof crs !== 'string')) return null;
  const { points, picture, end } = handles;
  if (!Number.isSafeInteger(points) || !Number.isSafeInteger(picture) || !Number.isSafeInteger(end) || !(points! > 0 && points! <= picture! && picture! <= end!)) return null;
  return { plane: plane as StripPlane, layers: { points: layers.points, picture: layers.picture }, handles: { points: points!, picture: picture!, end: end! } };
}

/** The strip that a drawing is of. */
export function stripOfDrawing(document: CadDocument): KeptStrip | null {
  const record = recordIn(document.rootDictionary, STRIP_RECORD);
  return record === null ? null : keptStripOf(jsonOf(record));
}

/** 1:50, of a building. At the 1:500 of a site plan a pen of 0.25 mm covers 12 cm of wall, and the points under it. */
const STRIP_SCALE = 50;
const LOCKED = 4;
/** Grey: what is drawn over it stands out, on a light and on a dark background. */
const GREY = 8;

/**
 * Puts the points of a strip in a drawing, in place of those of the strip that it had: what was drawn over them stays. `x` and `y` are on the strip.
 * How deep in the strip a point lies is kept as its thickness, which no plan shows: a roof that slopes through the strip is a band without it.
 * With `picture`, that puts a picture of the strip on the layer that it is given: over the points, which can still be snapped to, and under all else.
 */
export function fillStrip(document: CadDocument, plane: StripPlane, names: StripLayers, { x, y, depth }: StripPlaces, picture?: (layer: Layer) => void): void {
  const model = document.modelSpace();
  const root = document.rootDictionary;
  if (model === null || root === null) throw new Error('The drawing has no model space.');
  if (x.length > MOST_STRIP_POINTS) throw new Error(`The drawing of a strip takes ${MOST_STRIP_POINTS} points, and these are ${x.length}.`);
  const header = document.header;
  const before = stripOfDrawing(document);
  const layers = before?.layers ?? names;
  const first = header.handleSeed;
  const kept = before?.handles ?? { points: first, picture: first + MOST_STRIP_POINTS, end: first + MOST_STRIP_POINTS + PICTURE_HANDLES };
  // The strip's own record has the last one, so whoever counts on from the highest handle leaves the others free.
  header.handleSeed = Math.max(first, kept.end + 1);
  emptied(model, layers);
  if (before === null) setDrawingScale(document, STRIP_SCALE);
  const layerOf = (name: string): Layer => {
    const known = document.layers.get(name);
    if (known !== null) return known;
    const made = new Layer(name);
    made.handle = header.handleSeed++;
    made.color = Color.fromIndex(GREY);
    made.flags = LOCKED;
    // They are to draw by, and not to print.
    made.plot = false;
    document.layers.add(made);
    return made;
  };
  const layer = layerOf(layers.points);
  for (let i = 0; i < x.length; i++) {
    const point = new Point();
    const [px, py] = stripInDrawing(plane, x[i], y[i]);
    point.location = new XYZ(px, py, 0);
    if (depth !== undefined) point.thickness = Math.round(1000 * depth[i]) / 1000;
    point.layer = layer;
    point.handle = kept.points + i;
    point.owner = model;
    model.entities.push(point);
  }
  root.remove(STRIP_RECORD);
  let next = kept.picture;
  if (picture !== undefined) {
    const layer = layerOf(layers.picture);
    const seed = header.handleSeed;
    if (next + 100 < kept.end) header.handleSeed = next;
    picture(layer);
    if (header.handleSeed < kept.end) {
      next = header.handleSeed;
      header.handleSeed = seed;
    }
  }
  const record = textRecord({ plane, layers, handles: { ...kept, picture: next } } satisfies KeptStrip);
  record.handle = kept.end;
  root.add(STRIP_RECORD, record);
}

/** The user can have drawn on these layers too: only points and pictures go. */
function emptied(model: BlockRecord, { points, picture }: StripLayers): void {
  model.entities = model.entities.filter((entity) => !isCollected(entity, { points, picture }));
}

/** Whether an entity came with the strip, and is not something that the user drew. */
export const isCollected = (entity: Entity, { points, picture }: StripLayers): boolean =>
  (entity instanceof Point && entity.layer?.name === points) || (entity instanceof RasterImage && entity.layer?.name === picture);
