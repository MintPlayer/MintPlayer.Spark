// Placing an image or a PDF page in the drawing (Stage 4 PRD D17, D26): by a world file, by the tags of a GeoTIFF, by two or more picked
// points, or by a known scale. All are pure functions that give a `Matrix` from the picture's own plane to the world, and the matrix is
// turned into what the drawing stores: an image's insertion point with its u and v vectors, or an underlay's scale, rotation and insertion.
//
// The picture's own plane ("source"): y up, in the picture's units, with (0, 0) at its lower-left corner.
//   - an image: pixels, so a pixel edge is a whole number; use `pixelToPlane` for a click on the image;
//   - a PDF page: the page as shown (rotation applied), in page units: `userToUpright` of page-geometry.ts leads there from user space.
import { adjust, type PointPair } from '@mintplayer/mercator-survey';
import { applyMatrix, type Matrix } from './page-geometry';

export type Point = readonly [x: number, y: number];

/** A click or a pixel position (columns to the right, rows downwards, edges are whole numbers) in the picture's plane. */
export const pixelToPlane = (height: number, column: number, row: number): Point => [column, height - row];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

// ---------------------------------------------------------------------------------------------------------------------------------
// What the drawing stores
// ---------------------------------------------------------------------------------------------------------------------------------

export interface ImagePlacement {
  /** The world position of the image's lower-left corner. */
  readonly insertion: Point;
  /** The world vector of one pixel to the right. */
  readonly u: Point;
  /** The world vector of one pixel up. */
  readonly v: Point;
}

export interface UnderlayPlacement {
  readonly insertion: Point;
  /** World units per page unit. */
  readonly scale: number;
  /** Radians, counter-clockwise. */
  readonly rotation: number;
}

export const imagePlacementOf = (m: Matrix): ImagePlacement => ({
  insertion: [m[4], m[5]],
  u: [m[0], m[1]],
  v: [m[2], m[3]],
});

/** The matrix of an image placement, the other way. */
export const matrixOfImagePlacement = (p: ImagePlacement): Matrix => [p.u[0], p.u[1], p.v[0], p.v[1], p.insertion[0], p.insertion[1]];

/**
 * An underlay has one scale and a rotation, nothing else: a mirrored or skewed matrix gives null, and so does one whose axes differ by
 * more than `tolerance` (a part, default 1e-6).
 */
export function underlayPlacementOf(m: Matrix, tolerance = 1e-6): UnderlayPlacement | null {
  const lengthU = Math.hypot(m[0], m[1]);
  const lengthV = Math.hypot(m[2], m[3]);
  if (lengthU === 0 || Math.abs(lengthU - lengthV) > tolerance * lengthU) return null;
  const determinant = m[0] * m[3] - m[1] * m[2];
  if (determinant <= 0) return null;
  const cosine = (m[0] * m[2] + m[1] * m[3]) / (lengthU * lengthV);
  if (Math.abs(cosine) > tolerance) return null;
  return { insertion: [m[4], m[5]], scale: lengthU, rotation: Math.atan2(m[1], m[0]) };
}

export const matrixOfUnderlayPlacement = (p: UnderlayPlacement): Matrix => [
  p.scale * Math.cos(p.rotation),
  p.scale * Math.sin(p.rotation),
  -p.scale * Math.sin(p.rotation),
  p.scale * Math.cos(p.rotation),
  p.insertion[0],
  p.insertion[1],
];

// ---------------------------------------------------------------------------------------------------------------------------------
// World files (.tfw, .jgw, .pgw, .wld)
// ---------------------------------------------------------------------------------------------------------------------------------

/** The six numbers of a world file in its own order: x = A·col + B·row + C, y = D·col + E·row + F, for a pixel's centre (row 0 on top). */
export interface WorldFile {
  readonly a: number;
  readonly d: number;
  readonly b: number;
  readonly e: number;
  readonly c: number;
  readonly f: number;
}

/** The extensions of the world file of an image file name: its own kind first, then the general `.wld`. */
export function worldFileNames(imageName: string): string[] {
  const dot = imageName.lastIndexOf('.');
  const stem = dot < 0 ? imageName : imageName.slice(0, dot);
  const ext = (dot < 0 ? '' : imageName.slice(dot + 1)).toLowerCase();
  const own: Record<string, string[]> = {
    tif: ['tfw'],
    tiff: ['tfw', 'tifw'],
    jpg: ['jgw', 'jpgw'],
    jpeg: ['jgw', 'jpgw', 'jpegw'],
    png: ['pgw', 'pngw'],
    gif: ['gfw', 'gifw'],
    bmp: ['bpw', 'bmpw'],
    webp: ['wpw', 'webpw'],
  };
  return [...(own[ext] ?? []), 'wld'].map((e) => `${stem}.${e}`);
}

/** Reads six numbers, one per line (a comma as the decimal sign is read as well). Null when it is not a world file. */
export function parseWorldFile(text: string): WorldFile | null {
  const numbers = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => Number(line.split(/\s+/)[0].replace(',', '.')));
  if (numbers.length < 6 || numbers.slice(0, 6).some((n) => !Number.isFinite(n))) return null;
  const [a, d, b, e, c, f] = numbers;
  // A world file with no pixel size is no world file.
  if (a * e - b * d === 0) return null;
  return { a, d, b, e, c, f };
}

/** The text of a world file: six lines. */
export const writeWorldFile = (w: WorldFile): string => [w.a, w.d, w.b, w.e, w.c, w.f].map((n) => String(n)).join('\n') + '\n';

/** The matrix from the image's plane (edges, y up) to the world, for an image `height` pixels high. */
export function matrixOfWorldFile(w: WorldFile, height: number): Matrix {
  // col = x - 0.5, row = height - y - 0.5
  return [
    w.a,
    w.d,
    -w.b,
    -w.e,
    w.c + w.a * -0.5 + w.b * (height - 0.5),
    w.f + w.d * -0.5 + w.e * (height - 0.5),
  ];
}

/** The world file of a matrix, the other way (to write one beside an image). */
export function worldFileOf(m: Matrix, height: number): WorldFile {
  const a = m[0];
  const d = m[1];
  const b = -m[2];
  const e = -m[3];
  return { a, d, b, e, c: m[4] - a * -0.5 - b * (height - 0.5), f: m[5] - d * -0.5 - e * (height - 0.5) };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// GeoTIFF tags
// ---------------------------------------------------------------------------------------------------------------------------------

/**
 * What the app gives from a geotiff.js image (`await tiff.getImage()`): `image.getFileDirectory()` has `ModelPixelScale`, `ModelTiepoint`
 * and `ModelTransformation` under those names, `image.getGeoKeys()` the keys, `image.getWidth()` and `image.getHeight()` the size. Only
 * the first page, the full-size image, is meant; an overview has the same tags with another size.
 */
export interface GeoTiffTags {
  readonly width: number;
  readonly height: number;
  /** [sx, sy, sz] */
  readonly modelPixelScale?: ArrayLike<number> | null;
  /** [i, j, k, x, y, z] groups */
  readonly modelTiepoint?: ArrayLike<number> | null;
  /** 16 numbers, row by row. */
  readonly modelTransformation?: ArrayLike<number> | null;
  /** GTRasterTypeGeoKey: 1 = a pixel is an area (default), 2 = a pixel is a point. */
  readonly rasterType?: number | null;
}

/**
 * The file directory of a geotiff.js 3 image (`ImageFileDirectory`): a tag with many numbers is not read with the directory but when
 * asked for (`hasTag`, then `loadValue`), so the three model tags are loaded here. A plain record of the tags is read as it is.
 */
export type GeoTiffDirectoryLike = object;

/** The part of a geotiff.js image that `geoTiffTagsOf` reads. */
export interface GeoTiffImageLike {
  getWidth(): number;
  getHeight(): number;
  getFileDirectory(): GeoTiffDirectoryLike;
  getGeoKeys(): Record<string, unknown> | null;
}

const numbersOf = (value: unknown): ArrayLike<number> | null =>
  value && typeof (value as ArrayLike<number>).length === 'number' ? (value as ArrayLike<number>) : null;

/** One tag of the directory, loaded when the directory keeps it for later (geotiff.js 3.0.5); null when the file has none. */
async function tagOf(directory: GeoTiffDirectoryLike, name: string): Promise<ArrayLike<number> | null> {
  const lazy = directory as { hasTag?(name: string): boolean; loadValue?(name: string): Promise<unknown> };
  if (typeof lazy.hasTag === 'function' && typeof lazy.loadValue === 'function') {
    return lazy.hasTag(name) ? numbersOf(await lazy.loadValue(name)) : null;
  }
  return numbersOf((directory as Record<string, unknown>)[name]);
}

export async function geoTiffTagsOf(image: GeoTiffImageLike): Promise<GeoTiffTags> {
  const directory = image.getFileDirectory();
  const keys = image.getGeoKeys();
  const raster = keys?.['GTRasterTypeGeoKey'];
  return {
    width: image.getWidth(),
    height: image.getHeight(),
    modelPixelScale: await tagOf(directory, 'ModelPixelScale'),
    modelTiepoint: await tagOf(directory, 'ModelTiepoint'),
    modelTransformation: await tagOf(directory, 'ModelTransformation'),
    rasterType: typeof raster === 'number' ? raster : null,
  };
}

/** The EPSG code of a GeoTIFF's geo keys: the projected one, else the geographic one; null when it is user-defined or missing. */
export function epsgOfGeoKeys(keys: Record<string, unknown> | null | undefined): number | null {
  for (const name of ['ProjectedCSTypeGeoKey', 'GeographicTypeGeoKey']) {
    const value = keys?.[name];
    if (typeof value === 'number' && value > 0 && value < 32767) return value;
  }
  return null;
}

/** The matrix from the image's plane to the world, or null when the tags do not place it. */
export function matrixOfGeoTiff(tags: GeoTiffTags): Matrix | null {
  const shift = tags.rasterType === 2 ? 0.5 : 0;
  const { height } = tags;
  const t = tags.modelTransformation;
  if (t && t.length >= 16) {
    // X = t0·i + t1·j + t3, Y = t4·i + t5·j + t7, with (i, j) in the raster; a point-type raster has its pixel's centre at (i, j).
    const i0 = shift;
    const j0 = shift;
    // A point raster counts from the pixel centre, so its edge is half a pixel before: i = x - 0.5, j = height - y - 0.5.
    const a = t[0];
    const b = t[1];
    const d = t[4];
    const e = t[5];
    return [
      a,
      d,
      -b,
      -e,
      t[3] + a * -i0 + b * (height - j0),
      t[7] + d * -i0 + e * (height - j0),
    ];
  }
  const scale = tags.modelPixelScale;
  const tie = tags.modelTiepoint;
  if (!scale || scale.length < 2 || !tie || tie.length < 6) return null;
  const [sx, sy] = [scale[0], scale[1]];
  if (!(sx > 0) || !(sy > 0)) return null;
  // Raster (I, J) -> world (X, Y); an edge coordinate of a point-type raster is half a pixel past the centre.
  const edgeI = tie[0] + shift;
  const edgeJ = tie[1] + shift;
  // x (edge) = i, y = height - j ; world X = tieX + (i - edgeI)·sx, Y = tieY - (j - edgeJ)·sy = tieY - (height - y - edgeJ)·sy
  return [sx, 0, 0, sy, tie[3] - edgeI * sx, tie[4] + (edgeJ - height) * sy];
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Picked points
// ---------------------------------------------------------------------------------------------------------------------------------

export interface PickedPoint {
  readonly name?: string;
  /** The point in the picture's plane. */
  readonly source: Point;
  /** Where it is in the world. */
  readonly world: Point;
  /** False: the point is left out of the fit, but its residual is still given. Default true. */
  readonly used?: boolean;
}

export interface PointFit {
  readonly ok: true;
  readonly matrix: Matrix;
  /** World units per source unit: for a similarity the scale, for an affine the geometric mean of both axes. */
  readonly scale: number;
  /** Radians. */
  readonly rotation: number;
  /** Per point, in the order given: what the fit leaves between the transformed source and the world point. */
  readonly residuals: readonly { readonly name: string; readonly dx: number; readonly dy: number; readonly length: number }[];
  /** The standard deviation of unit weight in world units; null with two points (no redundancy). */
  readonly sigma0: number | null;
  /** The name of the point to look at first (the largest residual), or null. */
  readonly suggestion: string | null;
}

export interface PointFitRefusal {
  readonly ok: false;
  readonly reason: 'too-few-points' | 'coincident-points' | 'collinear-points' | 'not-finite' | 'invalid-scale';
}

/**
 * Two points give a similarity exactly (scale, rotation, translation); three or more give it by least squares, with the residual of each
 * (the fit of the surveying PRD D21, `adjust` of libs/mercator/survey). `model: 'affine'` (three points at least) lets the axes differ, for
 * a scan that shrank on paper. Neither mirrors the picture.
 */
export function fitPlacement(points: readonly PickedPoint[], model: 'similarity' | 'affine' = 'similarity'): PointFit | PointFitRefusal {
  const pairs: PointPair[] = points.map((p, i) => ({ number: p.name ?? String(i + 1), from: p.source, to: p.world, used: p.used ?? true }));
  const fit = adjust(pairs, model === 'affine' ? { kind: 'affine' } : { kind: 'helmert', scale: 'free' });
  if (!fit.ok) return { ok: false, reason: fit.reason };
  const m = fit.matrix;
  return {
    ok: true,
    matrix: m,
    scale: Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])),
    rotation: Math.atan2(m[1], m[0]),
    residuals: fit.residuals.map((r) => ({ name: r.number, dx: r.dx, dy: r.dy, length: r.length })),
    sigma0: fit.sigma0,
    suggestion: fit.suggestion,
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// A known scale
// ---------------------------------------------------------------------------------------------------------------------------------

export interface KnownScale {
  /** The 500 of 1:500. */
  readonly denominator: number;
  /** The drawing's unit in metres: 1 for a drawing in metres, 0.001 for millimetres. Default 1. */
  readonly metresPerDrawingUnit?: number;
  /** The page's /UserUnit (1/72 inch each unit times it). Default 1. */
  readonly userUnit?: number;
  /** The world position of the page's lower-left corner. Default (0, 0). */
  readonly insertion?: Point;
  /** Radians. Default 0. */
  readonly rotation?: number;
}

/** Page units to drawing units for a plan drawn at 1:N: a page unit is 1/72 inch of paper, and a paper metre is N metres of ground. */
export function scaleOfKnownScale(known: KnownScale): number {
  const paperMetres = ((known.userUnit ?? 1) / 72) * 0.0254;
  return (paperMetres * known.denominator) / (known.metresPerDrawingUnit ?? 1);
}

/** The matrix of a PDF page drawn at a known scale. */
export function matrixOfKnownScale(known: KnownScale): Matrix {
  const s = scaleOfKnownScale(known);
  const r = known.rotation ?? 0;
  const [x, y] = known.insertion ?? [0, 0];
  return [s * Math.cos(r), s * Math.sin(r), -s * Math.sin(r), s * Math.cos(r), x, y];
}

const PAPERS: readonly (readonly [string, number, number])[] = [
  ['A0', 841, 1189],
  ['A1', 594, 841],
  ['A2', 420, 594],
  ['A3', 297, 420],
  ['A4', 210, 297],
  ['A5', 148, 210],
  ['ARCH D', 610, 914],
  ['ANSI E', 864, 1118],
  ['Letter', 216, 279],
];

/** The paper size that a page is, within 2 mm, in either orientation; null when it is none of them. For the dialog's text. */
export function paperSizeOf(widthUnits: number, heightUnits: number, userUnit = 1): { name: string; landscape: boolean } | null {
  const mm = (units: number): number => (units * userUnit * 25.4) / 72;
  const w = mm(widthUnits);
  const h = mm(heightUnits);
  for (const [name, pw, ph] of PAPERS) {
    if (Math.abs(w - pw) <= 2 && Math.abs(h - ph) <= 2) return { name, landscape: false };
    if (Math.abs(w - ph) <= 2 && Math.abs(h - pw) <= 2) return { name, landscape: true };
  }
  return null;
}

/** A point of the picture's plane in the world. */
export const placePoint = (m: Matrix, p: Point): Point => applyMatrix(m, p[0], p[1]);

export { IDENTITY as IDENTITY_MATRIX };
