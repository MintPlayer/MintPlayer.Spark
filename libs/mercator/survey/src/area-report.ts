import { arcOf, segmentLength, type Segment } from '@mintplayer/mercator-core';
import { ringMeasure } from './parcel-division';
import type { Report, ReportTable } from './report';

// The area report (docs/mercator_surveying_PRD.md D23, F5): what a Belgian plan lists for each parcel, in the order the
// ministerial decree of 18 November 2013 art. 2 asks for it: every corner's name and coordinates, every side's length, the
// area. The decree rounds an area to the m2; the caller's `format` decides what is written.

export interface AreaReportCorner {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  /** The bulge of the side that starts at this corner; missing or 0 is straight. */
  readonly bulge?: number;
}

export interface AreaReportParcel {
  readonly name: string;
  readonly corners: readonly AreaReportCorner[];
}

/** The texts, in the user's language (the app translates them). */
export interface AreaReportLabels {
  readonly title: string;
  readonly parcels: string;
  readonly corners: string;
  readonly sides: string;
  readonly corner: string;
  readonly x: string;
  readonly y: string;
  readonly from: string;
  readonly to: string;
  readonly length: string;
  readonly radius: string;
  readonly arcLength: string;
  readonly area: string;
  readonly perimeter: string;
  /** Put before the sum of all parcels, e.g. "Total". */
  readonly total: string;
}

/** The written numbers, each in the caller's unit and decimals: coordinates and lengths stand in tables, areas and perimeters alone. */
export interface AreaReportFormat {
  readonly coordinate: (value: number) => string;
  readonly length: (value: number) => string;
  readonly perimeter: (value: number) => string;
  readonly area: (value: number) => string;
}

/** One side of a parcel: its length is the chord's; an arc also has its radius and its length along the arc. */
export interface ParcelSide {
  readonly from: string;
  readonly to: string;
  readonly length: number;
  readonly radius: number | null;
  readonly arcLength: number | null;
}

export function parcelSides(parcel: AreaReportParcel): ParcelSide[] {
  const { corners } = parcel;
  const [ox, oy] = corners.length > 0 ? [corners[0].x, corners[0].y] : [0, 0];
  return corners.map((corner, i) => {
    const next = corners[(i + 1) % corners.length];
    // Local coordinates, so the arithmetic keeps its digits at Lambert magnitudes.
    const segment: Segment = { a: [corner.x - ox, corner.y - oy], b: [next.x - ox, next.y - oy], bulge: corner.bulge ?? 0 };
    const arc = arcOf(segment);
    return {
      from: corner.name,
      to: next.name,
      length: Math.hypot(segment.b[0] - segment.a[0], segment.b[1] - segment.a[1]),
      radius: arc ? arc.radius : null,
      arcLength: arc ? segmentLength(segment, arc) : null,
    };
  });
}

export function areaReport(parcels: readonly AreaReportParcel[], labels: AreaReportLabels, format: AreaReportFormat): Report {
  const facts: [string, string][] = [[labels.parcels, String(parcels.length)]];
  const tables: ReportTable[] = [];
  let totalArea = 0;
  for (const parcel of parcels) {
    const { area, perimeter } = ringMeasure(parcel.corners.map((c) => ({ x: c.x, y: c.y, bulge: c.bulge ?? 0 })));
    totalArea += area;
    facts.push([`${parcel.name}: ${labels.area}`, format.area(area)], [`${parcel.name}: ${labels.perimeter}`, format.perimeter(perimeter)]);
    tables.push({
      title: `${parcel.name}: ${labels.corners}`,
      columns: [{ label: labels.corner }, { label: labels.x, right: true }, { label: labels.y, right: true }],
      rows: parcel.corners.map((c) => [c.name, format.coordinate(c.x), format.coordinate(c.y)]),
    });
    tables.push({
      title: `${parcel.name}: ${labels.sides}`,
      columns: [{ label: labels.from }, { label: labels.to }, { label: labels.length, right: true }, { label: labels.radius, right: true }, { label: labels.arcLength, right: true }],
      rows: parcelSides(parcel).map((s) => [s.from, s.to, format.length(s.length), s.radius === null ? '' : format.length(s.radius), s.arcLength === null ? '' : format.length(s.arcLength)]),
    });
  }
  // The areas alone: neighbours share a side, so a sum of perimeters says nothing.
  if (parcels.length > 1) facts.push([`${labels.total}: ${labels.area}`, format.area(totalArea)]);
  return { title: labels.title, facts, tables, remarks: [] };
}
