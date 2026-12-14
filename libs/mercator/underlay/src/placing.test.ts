import {
  epsgOfGeoKeys,
  fitPlacement,
  geoTiffTagsOf,
  imagePlacementOf,
  matrixOfGeoTiff,
  matrixOfImagePlacement,
  matrixOfKnownScale,
  matrixOfUnderlayPlacement,
  matrixOfWorldFile,
  paperSizeOf,
  parseWorldFile,
  pixelToPlane,
  placePoint,
  scaleOfKnownScale,
  underlayPlacementOf,
  worldFileNames,
  worldFileOf,
  writeWorldFile,
} from './placing';

const close = (actual: readonly number[], expected: readonly number[], digits = 6): void => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((v, i) => expect(v).toBeCloseTo(expected[i], digits));
};

describe('world files', () => {
  const text = '0.5\n0\n0\n-0.5\n100000.25\n200000.75\n';

  it('reads six numbers, and refuses anything else', () => {
    expect(parseWorldFile(text)).toEqual({ a: 0.5, d: 0, b: 0, e: -0.5, c: 100000.25, f: 200000.75 });
    expect(parseWorldFile('0,5\r\n0\r\n0\r\n-0,5\r\n1\r\n2')?.a).toBe(0.5);
    expect(parseWorldFile('1\n2\n3')).toBeNull();
    expect(parseWorldFile('a\nb\nc\nd\ne\nf')).toBeNull();
    expect(parseWorldFile('0\n0\n0\n0\n1\n2')).toBeNull();
  });

  it('puts the pixel centre of the top-left pixel at (C, F)', () => {
    const m = matrixOfWorldFile(parseWorldFile(text)!, 100);
    // The centre of pixel (0, 0): plane (0.5, 99.5).
    close(placePoint(m, [0.5, 99.5]), [100000.25, 200000.75]);
    // One pixel to the right and one down: (+0.5, -0.5).
    close(placePoint(m, [1.5, 98.5]), [100000.75, 200000.25]);
    const placement = imagePlacementOf(m);
    close(placement.u, [0.5, 0]);
    close(placement.v, [0, 0.5]);
    // The lower-left corner of the image (plane 0, 0).
    close(placement.insertion, [100000.25 - 0.25, 200000.75 - 0.5 * 99.5]);
  });

  it('writes what it read, with a rotation, and names the files beside an image', () => {
    const file = { a: 0.3, d: 0.4, b: 0.4, e: -0.3, c: 10, f: 20 };
    const m = matrixOfWorldFile(file, 250);
    const again = worldFileOf(m, 250);
    close([again.a, again.d, again.b, again.e, again.c, again.f], [0.3, 0.4, 0.4, -0.3, 10, 20]);
    expect(parseWorldFile(writeWorldFile(file))).toEqual(file);
    expect(worldFileNames('maps/Plan 1.JPG')).toEqual(['maps/Plan 1.jgw', 'maps/Plan 1.jpgw', 'maps/Plan 1.wld']);
    expect(worldFileNames('a.tif')).toEqual(['a.tfw', 'a.wld']);
  });
});

describe('GeoTIFF tags', () => {
  it('places by pixel scale and tiepoint (pixel is area)', () => {
    const m = matrixOfGeoTiff({ width: 200, height: 100, modelPixelScale: [2, 2, 0], modelTiepoint: [0, 0, 0, 1000, 5000, 0] })!;
    // The top-left corner (plane 0, 100) is the tiepoint; one pixel right and down is (+2, -2).
    close(placePoint(m, [0, 100]), [1000, 5000]);
    close(placePoint(m, [1, 99]), [1002, 4998]);
    close(placePoint(m, [200, 0]), [1400, 4800]);
  });

  it('shifts half a pixel when a pixel is a point', () => {
    const area = matrixOfGeoTiff({ width: 10, height: 10, modelPixelScale: [1, 1, 0], modelTiepoint: [0, 0, 0, 50, 50, 0], rasterType: 1 })!;
    const point = matrixOfGeoTiff({ width: 10, height: 10, modelPixelScale: [1, 1, 0], modelTiepoint: [0, 0, 0, 50, 50, 0], rasterType: 2 })!;
    // In a point raster the tiepoint is the centre of the first pixel: its corner is half a pixel north-west of it.
    close(placePoint(point, [0, 10]), [49.5, 50.5]);
    close(placePoint(area, [0, 10]), [50, 50]);
  });

  it('places by a transformation matrix, with rotation', () => {
    const t = [0, -1, 0, 100, -1, 0, 0, 200, 0, 0, 0, 0, 0, 0, 0, 1];
    const m = matrixOfGeoTiff({ width: 10, height: 20, modelTransformation: t })!;
    // Raster (i, j): X = -j + 100, Y = -i + 200. Raster (0, 0) is plane (0, 20).
    close(placePoint(m, [0, 20]), [100, 200]);
    close(placePoint(m, [3, 20 - 5]), [95, 197]);
  });

  it('reads the model tags the way geotiff.js 3 keeps them: loaded later, when the file has them', async () => {
    const values: Record<string, number[]> = { ModelPixelScale: [2, 2, 0], ModelTiepoint: [0, 0, 0, 5, 6, 0] };
    const loaded: string[] = [];
    const directory = {
      hasTag: (name: string): boolean => name in values,
      loadValue: async (name: string): Promise<unknown> => {
        loaded.push(name);
        return values[name];
      },
    };
    const tags = await geoTiffTagsOf({ getWidth: () => 4, getHeight: () => 3, getFileDirectory: () => directory, getGeoKeys: () => null });
    expect(loaded).toEqual(['ModelPixelScale', 'ModelTiepoint']);
    expect(tags.modelTransformation).toBeNull();
    close(placePoint(matrixOfGeoTiff(tags)!, [0, 3]), [5, 6]);
  });

  it('gives null without tags, and reads a geotiff.js image', async () => {
    expect(matrixOfGeoTiff({ width: 1, height: 1 })).toBeNull();
    const image = {
      getWidth: () => 4,
      getHeight: () => 3,
      getFileDirectory: () => ({ ModelPixelScale: [1, 1, 0], ModelTiepoint: new Float64Array([0, 0, 0, 7, 8, 0]) }),
      getGeoKeys: () => ({ GTRasterTypeGeoKey: 1, ProjectedCSTypeGeoKey: 31370 }),
    };
    const tags = await geoTiffTagsOf(image);
    expect(tags).toMatchObject({ width: 4, height: 3, rasterType: 1 });
    close(placePoint(matrixOfGeoTiff(tags)!, [0, 3]), [7, 8]);
    expect(epsgOfGeoKeys(image.getGeoKeys())).toBe(31370);
    expect(epsgOfGeoKeys({ ProjectedCSTypeGeoKey: 32767, GeographicTypeGeoKey: 4326 })).toBe(4326);
    expect(epsgOfGeoKeys(null)).toBeNull();
  });
});

describe('picked points', () => {
  // Truth: scale 2, rotation 30 degrees, translation (1000, 2000).
  const s = 2;
  const r = Math.PI / 6;
  const truth = (p: readonly [number, number]): [number, number] => [
    s * Math.cos(r) * p[0] - s * Math.sin(r) * p[1] + 1000,
    s * Math.sin(r) * p[0] + s * Math.cos(r) * p[1] + 2000,
  ];

  it('two points give the similarity exactly', () => {
    const fit = fitPlacement([
      { source: [0, 0], world: truth([0, 0]) },
      { source: [100, 50], world: truth([100, 50]) },
    ]);
    expect(fit.ok).toBe(true);
    if (!fit.ok) return;
    expect(fit.scale).toBeCloseTo(2, 9);
    expect(fit.rotation).toBeCloseTo(r, 9);
    expect(fit.sigma0).toBeNull();
    expect(underlayPlacementOf(fit.matrix)).toMatchObject({ scale: expect.closeTo(2, 9) as unknown as number });
  });

  it('three or more are a least-squares fit with the residual of each, and the worst is suggested', () => {
    const points = [[0, 0], [100, 0], [100, 80], [0, 80]].map((p, i) => ({ name: `P${i + 1}`, source: p as [number, number], world: truth(p as [number, number]) }));
    const bad = points.map((p, i) => (i === 2 ? { ...p, world: [p.world[0] + 0.5, p.world[1] - 0.2] as [number, number] } : p));
    const fit = fitPlacement(bad);
    expect(fit.ok).toBe(true);
    if (!fit.ok) return;
    expect(fit.residuals.map((x) => x.name)).toEqual(['P1', 'P2', 'P3', 'P4']);
    expect(Math.max(...fit.residuals.map((x) => x.length))).toBeGreaterThan(0.05);
    expect(fit.sigma0).toBeGreaterThan(0);
    expect(fit.scale).toBeCloseTo(2, 2);
    // Without the wrong point (used: false) the fit is exact and the point shows its error.
    const cleaned = fitPlacement(bad.map((p, i) => (i === 2 ? { ...p, used: false } : p)));
    expect(cleaned.ok && cleaned.residuals[2].length).toBeCloseTo(Math.hypot(0.5, 0.2), 6);
    expect(cleaned.ok && cleaned.residuals[0].length).toBeLessThan(1e-9);
  });

  it('refuses one point, equal points and an affine fit of two', () => {
    expect(fitPlacement([{ source: [0, 0], world: [1, 1] }])).toEqual({ ok: false, reason: 'too-few-points' });
    expect(fitPlacement([{ source: [5, 5], world: [1, 1] }, { source: [5, 5], world: [9, 9] }])).toEqual({ ok: false, reason: 'coincident-points' });
    expect(fitPlacement([{ source: [0, 0], world: [1, 1] }, { source: [1, 0], world: [2, 1] }], 'affine')).toEqual({ ok: false, reason: 'too-few-points' });
  });

  it('an affine fit lets the axes differ, and an underlay refuses that', () => {
    const fit = fitPlacement(
      [[0, 0], [100, 0], [0, 100], [100, 100]].map((p) => ({ source: p as [number, number], world: [p[0] * 2 + 10, p[1] * 3 + 20] as [number, number] })),
      'affine',
    );
    expect(fit.ok && fit.matrix.map((v) => Math.round(v * 1e6) / 1e6)).toEqual([2, 0, 0, 3, 10, 20]);
    expect(fit.ok && underlayPlacementOf(fit.matrix)).toBeNull();
  });

  it('turns a click on the image into the plane', () => {
    expect(pixelToPlane(100, 12.5, 30)).toEqual([12.5, 70]);
  });
});

describe('image and underlay placements', () => {
  it('goes both ways', () => {
    const image = { insertion: [10, 20] as const, u: [0.5, 0.1] as const, v: [-0.1, 0.5] as const };
    expect(imagePlacementOf(matrixOfImagePlacement(image))).toEqual(image);
    const under = { insertion: [5, 6] as const, scale: 2.5, rotation: 0.7 };
    const back = underlayPlacementOf(matrixOfUnderlayPlacement(under))!;
    expect(back.scale).toBeCloseTo(2.5, 9);
    expect(back.rotation).toBeCloseTo(0.7, 9);
    expect(underlayPlacementOf([1, 0, 0, -1, 0, 0])).toBeNull();
    expect(underlayPlacementOf([1, 0.1, 0, 1, 0, 0])).toBeNull();
  });
});

describe('a known scale', () => {
  it('turns A1 at 1:500 into metres', () => {
    // An A1 sheet is 594 x 841 mm: at 1:500 it is 297 x 420.5 m.
    const widthUnits = (594 / 25.4) * 72;
    const scale = scaleOfKnownScale({ denominator: 500 });
    expect(widthUnits * scale).toBeCloseTo(297, 6);
    expect(scaleOfKnownScale({ denominator: 500, metresPerDrawingUnit: 0.001 })).toBeCloseTo(scale * 1000, 9);
    const m = matrixOfKnownScale({ denominator: 500, insertion: [100, 200], rotation: Math.PI / 2 });
    close(placePoint(m, [10, 0]), [100, 200 + 10 * scale]);
  });

  it('names the paper', () => {
    expect(paperSizeOf((594 / 25.4) * 72, (841 / 25.4) * 72)).toEqual({ name: 'A1', landscape: false });
    expect(paperSizeOf((297 / 25.4) * 72, (210 / 25.4) * 72)).toEqual({ name: 'A4', landscape: true });
    expect(paperSizeOf(500, 500)).toBeNull();
  });
});
