import proj4 from 'proj4';
import {
  BELGIAN_LAMBERT_2008,
  BELGIAN_LAMBERT_72,
  CLARKE_1866,
  dms,
  INTERNATIONAL_1924,
  lccForward,
  lccInverse,
  lccScaleFactor,
  type LambertConformal2SP,
} from './crs';

/** EPSG Guidance Note 7-2, method 9803 (Lambert Conic Conformal 2SP Belgium): the parameters of EPSG:31300. */
const BELGE_72: LambertConformal2SP = {
  ellipsoid: INTERNATIONAL_1924,
  latOrigin: 90,
  lonOrigin: dms(4, 21, 24.983),
  lat1: dms(49, 50),
  lat2: dms(51, 10),
  falseEasting: 150000.01,
  falseNorthing: 5400088.44,
  belgiumAngle: 29.2985,
};

/** EPSG Guidance Note 7-2, method 9802: NAD27 / Texas South Central (EPSG:32040), in US survey feet. */
const TEXAS_SOUTH_CENTRAL: LambertConformal2SP = {
  ellipsoid: CLARKE_1866,
  latOrigin: dms(27, 50),
  lonOrigin: -99,
  lat1: dms(28, 23),
  lat2: dms(30, 17),
  falseEasting: 2000000,
  falseNorthing: 0,
  unit: 0.3048006096012192,
};

describe('Lambert conic conformal (EPSG GN 7-2 worked examples)', () => {
  it('projects the Belgian example of method 9803 to the centimetre', () => {
    const [e, n] = lccForward(BELGE_72, dms(5, 48, 26.533), dms(50, 40, 46.461));
    expect(Math.abs(e - 251763.2)).toBeLessThan(0.01);
    expect(Math.abs(n - 153034.13)).toBeLessThan(0.01);
  });

  it('inverts the Belgian example to a millionth of a second', () => {
    const [lon, lat] = lccInverse(BELGE_72, 251763.2, 153034.13);
    // 0.01 m on the ground is about 3e-7 degrees, so compare at the precision the example gives.
    expect(Math.abs(lon - dms(5, 48, 26.533))).toBeLessThan(2e-7);
    expect(Math.abs(lat - dms(50, 40, 46.461))).toBeLessThan(2e-7);
  });

  it('projects the Texas example of method 9802 in US survey feet', () => {
    const [e, n] = lccForward(TEXAS_SOUTH_CENTRAL, -96, dms(28, 30));
    expect(Math.abs(e - 2963503.91)).toBeLessThan(0.01);
    expect(Math.abs(n - 254759.8)).toBeLessThan(0.01);
    const [lon, lat] = lccInverse(TEXAS_SOUTH_CENTRAL, e, n);
    expect(lon).toBeCloseTo(-96, 11);
    expect(lat).toBeCloseTo(28.5, 11);
  });
});

describe('Belgian CRSs', () => {
  // A spread over Belgium: De Panne, Ostend, Antwerp, Brussels, Liège, Arlon, Virton.
  const places: [number, number][] = [
    [2.55, 51.1],
    [2.92, 51.23],
    [4.4, 51.22],
    [4.35, 50.85],
    [5.57, 50.63],
    [5.81, 49.68],
    [5.53, 49.57],
  ];

  it('round-trips to well under a millimetre', () => {
    for (const crs of [BELGIAN_LAMBERT_72, BELGIAN_LAMBERT_2008]) {
      for (const [lon, lat] of places) {
        const [e, n] = lccForward(crs.projection, lon, lat);
        const [e2, n2] = lccForward(crs.projection, ...lccInverse(crs.projection, e, n));
        expect(Math.hypot(e2 - e, n2 - n)).toBeLessThan(1e-6);
      }
    }
  });

  it('projects as proj4js does, to the micrometre', () => {
    for (const crs of [BELGIAN_LAMBERT_72, BELGIAN_LAMBERT_2008]) {
      // Projection only: without +towgs84 on either side. With it, proj4js shifts to WGS 84 and back even between
      // identical datums, and its inverse Helmert (the parameters negated) is approximate: 0.29 mm east and north on
      // BD72, measured for S6 (PRD §5.1). Without it the two agree to 26 nm.
      const projected = crs.proj4.replace(/ \+towgs84=\S+/, '');
      const ellipsoid = projected.split(' ').find((p) => p.startsWith('+ellps='));
      const converter = proj4(`+proj=longlat ${ellipsoid} +no_defs`, projected);
      for (const [lon, lat] of places) {
        const [e, n] = lccForward(crs.projection, lon, lat);
        const [pe, pn] = converter.forward([lon, lat]);
        expect(Math.hypot(pe - e, pn - n)).toBeLessThan(1e-6);
      }
    }
  });

  it('keeps Lambert 72 within centimetres of the rotated 1972 definition it replaced', () => {
    // EPSG:31370 turns 31300's 29.2985" rotation into a shift of the central meridian (29.2985" / n = 37.96956"), but
    // writes it as 37.969" (0.00056", about 1 cm at Belgium's 5,200 km from the cone's apex) and moves both parallels
    // by 0.00204".
    // Measured over the places: up to 4.1 cm apart. Mercator uses 31370, as NGI and the GRB do.
    let most = 0;
    for (const [lon, lat] of places) {
      const [e, n] = lccForward(BELGIAN_LAMBERT_72.projection, lon, lat);
      const [e0, n0] = lccForward(BELGE_72, lon, lat);
      most = Math.max(most, Math.hypot(e - e0, n - n0));
    }
    expect(most).toBeGreaterThan(0.01);
    expect(most).toBeLessThan(0.05);
  });

  it('has no scale error on the standard parallels and the least between them', () => {
    const p = BELGIAN_LAMBERT_2008.projection;
    expect(lccScaleFactor(p, p.lat1)).toBeCloseTo(1, 12);
    expect(lccScaleFactor(p, p.lat2)).toBeCloseTo(1, 12);
    const middle = lccScaleFactor(p, 50.5);
    expect(middle).toBeLessThan(1);
    expect(middle).toBeGreaterThan(0.9999);
  });
});
