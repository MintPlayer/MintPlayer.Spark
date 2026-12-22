import type { ImportedPoint } from '@mintplayer/mercator-cad';
import { crsKnown, crsOfOrigin, crsOfPoints, fromUcs, isWorldUcs, PROJECTED_CRS, transformPoint, type LengthScale, type Ucs, type Vec2 } from '@mintplayer/mercator-core';
import type { FilePoint, JobXml } from '@mintplayer/mercator-formats';

// What the import of survey points asks of a file (docs/mercator_surveying_PRD.md D8 to D10): which system its points are in, and
// where they are in the drawing. Pure functions; the dialog holds the choices.

/**
 * Where a file's coordinates go: they are the drawing's own (`drawing`), those of the active coordinate system (`ucs`), or
 * those of another CRS, by its code, which are converted.
 */
export type PointPlacement = 'drawing' | 'ucs' | `EPSG:${number}`;

/** The CRS's name without its datum: `Belgian Lambert 72`. */
export const crsName = (code: string): string => PROJECTED_CRS[code]?.name.split(' / ').at(-1) ?? code;

/** Where a survey's points go when they say no system: Lambert 72, which keeps coordinates of their own as they are (the survey upload's Q2). */
const LAMBERT_72 = 'EPSG:31370';

/**
 * The CRS of a survey's drawing: the one its points are in, else Lambert 72. The cloud of its scans takes the same, because their places come
 * from the same stations: so the two always stand in one frame (docs/mercator_field_scans_PRD.md D22).
 */
export const surveySystem = (survey: Pick<JobXml, 'points' | 'projection'>): string => systemOf(survey.points, survey) ?? LAMBERT_72;

/** The CRS the points are in: the one the instrument's job names, else the one they lie in; null for a system of their own. */
export function systemOf(points: readonly FilePoint[], job: Pick<JobXml, 'projection'> | null): string | null {
  const projection = job?.projection ?? null;
  return (projection === null ? null : crsOfOrigin(projection.falseEasting, projection.falseNorthing)) ?? crsOfPoints(points.map(({ x, y }): Vec2 => [x, y]));
}

/** The places a file's coordinates can go in this drawing. */
export function placementsIn(crs: string, ucs: Ucs): PointPlacement[] {
  const others = crsKnown(crs) ? Object.keys(PROJECTED_CRS).filter((code) => code !== crs) : [];
  return ['drawing', ...(isWorldUcs(ucs) ? [] : (['ucs'] as const)), ...(others as PointPlacement[])];
}

/** The place offered first: a known system's points are the drawing's or are converted; others go in the active system. */
export function placementFor(system: string | null, crs: string, ucs: Ucs): PointPlacement {
  if (system !== null) return system !== crs && crsKnown(crs) ? (system as PointPlacement) : 'drawing';
  return isWorldUcs(ucs) ? 'drawing' : 'ucs';
}

/** What is wrong, or worth saying, about a placement; null when it fits. */
export type PlacementNote = 'converted' | 'otherSystem' | 'noSystem';

export function placementNote(placement: PointPlacement, system: string | null, crs: string): PlacementNote | null {
  if (placement !== 'drawing') return placement === 'ucs' ? null : 'converted';
  if (!crsKnown(crs) || system === crs) return null;
  return system === null ? 'noSystem' : 'otherSystem';
}

export interface PlacedPoints {
  readonly points: readonly ImportedPoint[];
  /** How many were converted without NGI's grid, because they lie outside it: those are up to 30 cm off. */
  readonly approximate: number;
}

/**
 * The file's points as the drawing's. Each is converted by itself (D26): a similarity over the whole file would be off by
 * centimetres. A file is in metres, and a height is the same one in both Belgian systems.
 */
/** The kept source a job's points were read from, and each point's record in it, in the order of the points (docs/mercator_field_notes_PRD.md D42). */
export interface PointsSource {
  readonly source: string;
  readonly records: readonly number[];
}

export function placePoints(points: readonly FilePoint[], placement: PointPlacement, crs: string, ucs: Ucs, scale: LengthScale, from?: PointsSource): PlacedPoints {
  const factor = 1 / scale.metresPerDrawingUnit;
  let approximate = 0;
  const at = (x: number, y: number): Vec2 => {
    if (placement === 'drawing') return [x * factor, y * factor];
    if (placement === 'ucs') return fromUcs(ucs, [x * factor, y * factor]);
    const converted = transformPoint(placement, crs, [x, y]);
    if (converted.approximate) approximate++;
    return [converted.point[0] * factor, converted.point[1] * factor];
  };
  const placed = points.map(({ number, x, y, z, code, quality, doubts }, i): ImportedPoint => {
    const [px, py] = at(x, y);
    const record = from?.records[i];
    return {
      number,
      code,
      height: z === null ? null : z * factor,
      x: px,
      y: py,
      ...(quality === null ? {} : { quality }),
      ...(doubts === undefined || doubts.length === 0 ? {} : { doubts }),
      ...(from === undefined || record === undefined ? {} : { source: { source: from.source, record } }),
    };
  });
  return { points: placed, approximate };
}

export type PointBox = readonly [minX: number, minY: number, maxX: number, maxY: number];

/** The box around points; null without any. */
export function boxOfPoints(points: readonly { readonly x: number; readonly y: number }[]): PointBox | null {
  if (points.length === 0) return null;
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return [minX, minY, maxX, maxY];
}

/** How far two boxes stand apart; 0 when they touch. */
export const distanceBetween = (a: PointBox, b: PointBox): number => Math.hypot(Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]));

/** A survey this far from the drawing, in metres, is seldom meant. */
const FAR = 10_000;

/**
 * How far the points lie from what is drawn, in metres, when that is suspiciously far; null otherwise, and for an empty
 * drawing. `exchanged` says that they would lie in it with X and Y the other way round, as a list that starts with the north
 * and has no header comes in.
 */
export function strayed(points: readonly { readonly x: number; readonly y: number }[], drawn: PointBox | null, scale: LengthScale): { readonly metres: number; readonly exchanged: boolean } | null {
  const box = boxOfPoints(points);
  if (box === null || drawn === null) return null;
  const metres = distanceBetween(box, drawn) * scale.metresPerDrawingUnit;
  if (metres < FAR) return null;
  const turned: PointBox = [box[1], box[0], box[3], box[2]];
  return { metres, exchanged: distanceBetween(turned, drawn) * scale.metresPerDrawingUnit < FAR };
}
