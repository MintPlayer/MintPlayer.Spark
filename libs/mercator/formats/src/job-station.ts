import { lambert72Parameters, type LambertParameters } from './job-system';

// What a total station's reading becomes (docs/mercator_surveying_PRD.md D34, F15): the instrument's own computation, repeated. A
// reading is a circle angle, a zenith angle and a slope distance from a station with a position, a height, and an orientation. The
// numbers were found against 31,901 readings of 104 real jobs, and agree with the JobXML's grid positions to 1.2 mm.

/** The earth's radius for the sea level correction and for the curvature of the height. */
const EARTH_RADIUS = 6371000;
/** The SX10's EDM sits beside its telescope's axis: a prism's reading gets this much on its vertical angle, and this much off its distance (rule S1). */
const SX10_OFFSET = 0.02013;
const SX10_DISTANCE = 0.01481;
/** The prism constant that tells such a prism: the corrections of the SX10 apply to it and to no other target. */
const SX10_PRISM = 0.002;

/** A place on the grid. Its height is null when the job doesn't give it: a keyed point without one, or a prism's height not filled in. */
export interface GridPlace {
  readonly x: number;
  readonly y: number;
  readonly z: number | null;
}

/** What a reading is made with, from its records. */
export interface ReadingSetup {
  /** Metres from the station's mark to the instrument's axis. */
  readonly instrumentHeight: number;
  /** The target's height above its point; null when it wasn't filled in, which leaves the point without a height. */
  readonly targetHeight: number | null;
  readonly prismConstant: number;
  /** The weather correction of the distance, in parts per million. */
  readonly ppm: number;
  /** The coefficient of refraction. */
  readonly refraction: number;
}

/** A reading as the instrument stored it. */
export interface RawReading {
  /** The horizontal circle, in radians. */
  readonly circle: number;
  /** The zenith angle, in radians. */
  readonly zenith: number;
  /** The slope distance. */
  readonly distance: number;
  /** Face 2 is the telescope turned over: the circle is half a turn off and the zenith angle is a whole turn minus the real one. */
  readonly face: 1 | 2;
}

/** A reading whose angles are of face 1, with its corrections of the EDM and the weather applied. */
export interface ReducedReading {
  readonly azimuthOffset: number;
  readonly zenith: number;
  readonly distance: number;
  readonly horizontalDistance: number;
}

/** The corrections of a reading before the position: face, the SX10's offset, the weather, and the prism constant. */
export function correctedReading(raw: RawReading, setup: ReadingSetup, isSx10: boolean): ReducedReading {
  let zenith = raw.zenith;
  let slope = raw.distance;
  if (isSx10 && Math.abs(setup.prismConstant - SX10_PRISM) < 1e-9) {
    const cos = Math.cos(zenith);
    zenith += (SX10_OFFSET * cos) / slope;
    slope -= SX10_DISTANCE * cos * cos;
  }
  const full = slope * (1 + setup.ppm * 1e-6) + setup.prismConstant;
  let circle = raw.circle;
  if (raw.face === 2) {
    circle = (circle + Math.PI) % (2 * Math.PI);
    zenith = 2 * Math.PI - zenith;
  }
  return { azimuthOffset: circle, zenith, distance: full, horizontalDistance: full * Math.sin(zenith) };
}

/** How the grid's distances differ from the ground's at a place: the projection's scale, and sea level. Null for the plain system. */
export interface GridScale {
  readonly scale: (north: number, east: number) => number;
}

/** The point's place from a station's, along an azimuth (radians from north, clockwise). */
export function placeOf(station: GridPlace, reading: ReducedReading, azimuth: number, setup: ReadingSetup, grid: GridScale | null): GridPlace {
  return placeAlong(station, reading.horizontalDistance, reading.distance * Math.cos(reading.zenith), Math.sin(azimuth), Math.cos(azimuth), setup, grid);
}

/** What placing a point needs of its reading's setup. */
export type PlacingSetup = Pick<ReadingSetup, 'instrumentHeight' | 'targetHeight' | 'refraction'>;

/**
 * The point's place from a station's, `horizontal` metres away and `vertical` metres above the instrument's axis, in the direction whose sine
 * is `east` and cosine `north`. `placeOf` is this for a reading; a scan's points have their east and north, and an azimuth would cost them
 * two angles and back (docs/mercator_field_scans_PRD.md D21). The same order of operations, so a reading gives the same place to the bit.
 */
export function placeAlong(station: GridPlace, horizontal: number, vertical: number, east: number, north: number, setup: PlacingSetup, grid: GridScale | null): GridPlace {
  let factor = 1;
  let seaLevel = 1;
  if (grid !== null) {
    // The scale is taken half way along the line, and the distance is brought to sea level at the station's height.
    factor = grid.scale(station.y + 0.5 * horizontal * north, station.x + 0.5 * horizontal * east);
    seaLevel = EARTH_RADIUS / (EARTH_RADIUS + (station.z ?? 0));
  }
  const ground = horizontal * factor * seaLevel;
  const rise = setup.instrumentHeight + vertical + ((1 - setup.refraction) * horizontal ** 2) / (2 * EARTH_RADIUS);
  const z = station.z === null || setup.targetHeight === null ? null : station.z + rise - setup.targetHeight;
  return { x: station.x + ground * east, y: station.y + ground * north, z };
}

/**
 * A grid's scale made linear round a place, for the many points of a scan: the projection's own costs twelve steps a point. Within 300 m of
 * the place it differs from Lambert 72's by less than 2e-9, and within a kilometre by less than 2e-8: 0.02 mm on a line of a kilometre,
 * where a scan's points are kept to 0.1 mm (docs/mercator_field_scans_PRD.md D38; a test measures it).
 */
export function linearScale(grid: GridScale, north: number, east: number): GridScale {
  const step = 100;
  const scale = grid.scale(north, east);
  const byNorth = (grid.scale(north + step, east) - grid.scale(north - step, east)) / (2 * step);
  const byEast = (grid.scale(north, east + step) - grid.scale(north, east - step)) / (2 * step);
  return { scale: (n, e) => scale + byNorth * (n - north) + byEast * (e - east) };
}

/** The scale of a Lambert conformal conic projection with two standard parallels, on an ellipsoid, at a grid position. */
export function lambertScale(p: LambertParameters): GridScale {
  const e2 = p.f * (2 - p.f);
  const e = Math.sqrt(e2);
  const m = (phi: number): number => Math.cos(phi) / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const t = (phi: number): number => Math.tan(Math.PI / 4 - phi / 2) / ((1 - e * Math.sin(phi)) / (1 + e * Math.sin(phi))) ** (e / 2);
  const phi1 = p.parallel1;
  const phi2 = p.parallel2;
  const n = (Math.log(m(phi1)) - Math.log(m(phi2))) / (Math.log(t(phi1)) - Math.log(t(phi2)));
  const bigF = m(phi1) / (n * t(phi1) ** n);
  // The cone's apex is at the pole in Lambert 72, so the origin's own radius is zero.
  const rho0 = 0;
  return {
    scale(north, east) {
      const x = east - p.falseEasting;
      const y = rho0 - (north - p.falseNorthing);
      const rho = Math.hypot(x, y);
      const tt = (rho / (p.a * bigF)) ** (1 / n);
      let phi = Math.PI / 2 - 2 * Math.atan(tt);
      for (let i = 0; i < 12; i++) phi = Math.PI / 2 - 2 * Math.atan(tt * ((1 - e * Math.sin(phi)) / (1 + e * Math.sin(phi))) ** (e / 2));
      return (n * rho) / (p.a * m(phi));
    },
  };
}

/** The scale of Belgian Lambert 72. */
export const lambert72Scale = (): GridScale => lambertScale(lambert72Parameters());
