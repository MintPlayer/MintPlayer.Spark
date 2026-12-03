/**
 * Coordinate reference systems (D6, D20, S6). The projections Belgium uses are Lambert conic conformal, written here
 * from EPSG Guidance Note 7-2 and checked against its worked examples, so a coordinate readout or a scale factor needs
 * no library. Datum shifts (BD72 to ETRS89) go through proj4js (`transforms.ts`).
 */

const DEG = Math.PI / 180;

/** Degrees, minutes and seconds as decimal degrees. */
export const dms = (d: number, m = 0, s = 0): number => Math.sign(d || 1) * (Math.abs(d) + m / 60 + s / 3600);

export interface Ellipsoid {
  /** Semi-major axis in metres. */
  a: number;
  /** Inverse flattening. */
  invF: number;
}

export const INTERNATIONAL_1924: Ellipsoid = { a: 6378388, invF: 297 };
export const GRS80: Ellipsoid = { a: 6378137, invF: 298.257222101 };
export const CLARKE_1866: Ellipsoid = { a: 6378206.4, invF: 294.978698213898 };

/**
 * Lambert conic conformal with two standard parallels: EPSG method 9802, or 9803 ("2SP Belgium") when `belgiumAngle`
 * is set, the 29.2985" rotation of the 1972 definition. Angles in degrees, false easting and northing in the CRS's
 * linear unit (`unit` metres each).
 */
export interface LambertConformal2SP {
  ellipsoid: Ellipsoid;
  latOrigin: number;
  lonOrigin: number;
  lat1: number;
  lat2: number;
  falseEasting: number;
  falseNorthing: number;
  /** Metres per unit of the easting and northing (1 for metres, 0.3048006096 for the US survey foot). */
  unit?: number;
  /** EPSG 9803's angle, in seconds of arc. */
  belgiumAngle?: number;
}

interface LccConstants {
  e: number;
  n: number;
  aF: number;
  rF: number;
  lon0: number;
  rotation: number;
  unit: number;
  p: LambertConformal2SP;
}

const cache = new WeakMap<LambertConformal2SP, LccConstants>();

function constants(p: LambertConformal2SP): LccConstants {
  let c = cache.get(p);
  if (c) return c;
  const f = 1 / p.ellipsoid.invF;
  const e = Math.sqrt(2 * f - f * f);
  const m = (phi: number) => Math.cos(phi) / Math.sqrt(1 - e * e * Math.sin(phi) ** 2);
  const t = (phi: number) => Math.tan(Math.PI / 4 - phi / 2) / ((1 - e * Math.sin(phi)) / (1 + e * Math.sin(phi))) ** (e / 2);
  const phi1 = p.lat1 * DEG;
  const phi2 = p.lat2 * DEG;
  const phiF = p.latOrigin * DEG;
  const n = (Math.log(m(phi1)) - Math.log(m(phi2))) / (Math.log(t(phi1)) - Math.log(t(phi2)));
  const F = m(phi1) / (n * t(phi1) ** n);
  const aF = p.ellipsoid.a * F;
  // At the pole (Belgium's false origin is 90°N) t is 0 and so is r.
  const rF = Math.abs(phiF - Math.PI / 2) < 1e-15 ? 0 : aF * t(phiF) ** n;
  c = { e, n, aF, rF, lon0: p.lonOrigin * DEG, rotation: ((p.belgiumAngle ?? 0) / 3600) * DEG, unit: p.unit ?? 1, p };
  cache.set(p, c);
  return c;
}

/** Geographic degrees (longitude, latitude) to projected (easting, northing). */
export function lccForward(p: LambertConformal2SP, lon: number, lat: number): [number, number] {
  const c = constants(p);
  const phi = lat * DEG;
  const t = Math.tan(Math.PI / 4 - phi / 2) / ((1 - c.e * Math.sin(phi)) / (1 + c.e * Math.sin(phi))) ** (c.e / 2);
  const r = c.aF * t ** c.n;
  const theta = c.n * (lon * DEG - c.lon0) - c.rotation;
  return [p.falseEasting + (r * Math.sin(theta)) / c.unit, p.falseNorthing + (c.rF - r * Math.cos(theta)) / c.unit];
}

/** Projected (easting, northing) to geographic degrees (longitude, latitude). */
export function lccInverse(p: LambertConformal2SP, easting: number, northing: number): [number, number] {
  const c = constants(p);
  const dx = (easting - p.falseEasting) * c.unit;
  const dy = c.rF - (northing - p.falseNorthing) * c.unit;
  const r = Math.sign(c.n) * Math.hypot(dx, dy);
  const t = (r / c.aF) ** (1 / c.n);
  const theta = Math.atan2(Math.sign(c.n) * dx, Math.sign(c.n) * dy);
  let phi = Math.PI / 2 - 2 * Math.atan(t);
  for (let i = 0; i < 15; i++) {
    const next = Math.PI / 2 - 2 * Math.atan(t * ((1 - c.e * Math.sin(phi)) / (1 + c.e * Math.sin(phi))) ** (c.e / 2));
    if (Math.abs(next - phi) < 1e-14) {
      phi = next;
      break;
    }
    phi = next;
  }
  const lambda = (theta + c.rotation) / c.n + c.lon0;
  return [lambda / DEG, phi / DEG];
}

/**
 * The point scale factor k at a latitude: how much a grid distance differs from the same distance on the ellipsoid,
 * which grid-to-ground conversion needs (D10).
 */
export function lccScaleFactor(p: LambertConformal2SP, lat: number): number {
  const c = constants(p);
  const phi = lat * DEG;
  const m = Math.cos(phi) / Math.sqrt(1 - c.e * c.e * Math.sin(phi) ** 2);
  const t = Math.tan(Math.PI / 4 - phi / 2) / ((1 - c.e * Math.sin(phi)) / (1 + c.e * Math.sin(phi))) ** (c.e / 2);
  return (c.aF * c.n * t ** c.n) / (p.ellipsoid.a * m);
}

/** A projected CRS Mercator knows by EPSG code. */
export interface ProjectedCrs {
  code: string;
  name: string;
  /** The datum, for the transformations between CRSs. */
  datum: 'BD72' | 'ETRS89';
  projection: LambertConformal2SP;
  /** The proj4 definition, for the datum shift. */
  proj4: string;
  /** The proj4 definition through NGI's grid, once it has loaded (D20, `loadBd72Grid`): BD72's CRSs only. */
  proj4Grid?: string;
  /** Where it is valid, as geographic degrees [west, south, east, north]. */
  bounds: [number, number, number, number];
}

/** Belgian Lambert 72 (EPSG:31370): the projection of almost every Belgian survey since 1972. */
export const BELGIAN_LAMBERT_72: ProjectedCrs = {
  code: 'EPSG:31370',
  name: 'BD72 / Belgian Lambert 72',
  datum: 'BD72',
  projection: {
    ellipsoid: INTERNATIONAL_1924,
    latOrigin: 90,
    lonOrigin: dms(4, 22, 2.952),
    lat1: dms(51, 10, 0.00204),
    lat2: dms(49, 50, 0.00204),
    falseEasting: 150000.013,
    falseNorthing: 5400088.438,
  },
  proj4:
    '+proj=lcc +lat_0=90 +lon_0=4.36748666666667 +lat_1=51.1666672333333 +lat_2=49.8333339 +x_0=150000.013 +y_0=5400088.438 +ellps=intl +towgs84=-106.8686,52.2978,-103.7239,0.3366,-0.457,1.8422,-1.2747 +units=m +no_defs',
  proj4Grid:
    '+proj=lcc +lat_0=90 +lon_0=4.36748666666667 +lat_1=51.1666672333333 +lat_2=49.8333339 +x_0=150000.013 +y_0=5400088.438 +ellps=intl +nadgrids=@be_ign_bd72lb72_etrs89lb08 +units=m +no_defs',
  bounds: [2.5, 49.5, 6.4, 51.51],
};

/** Belgian Lambert 2008 (EPSG:3812), on ETRS89: NGI's successor of Lambert 72. */
export const BELGIAN_LAMBERT_2008: ProjectedCrs = {
  code: 'EPSG:3812',
  name: 'ETRS89 / Belgian Lambert 2008',
  datum: 'ETRS89',
  projection: {
    ellipsoid: GRS80,
    latOrigin: dms(50, 47, 52.134),
    lonOrigin: dms(4, 21, 33.177),
    lat1: dms(49, 50),
    lat2: dms(51, 10),
    falseEasting: 649328,
    falseNorthing: 665262,
  },
  proj4:
    '+proj=lcc +lat_0=50.797815 +lon_0=4.35921583333333 +lat_1=49.8333333333333 +lat_2=51.1666666666667 +x_0=649328 +y_0=665262 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
  bounds: [2.5, 49.5, 6.4, 51.51],
};

/** The projected CRSs of the regional packs (D6); Belgium first. */
export const PROJECTED_CRS: Readonly<Record<string, ProjectedCrs>> = {
  [BELGIAN_LAMBERT_72.code]: BELGIAN_LAMBERT_72,
  [BELGIAN_LAMBERT_2008.code]: BELGIAN_LAMBERT_2008,
};
