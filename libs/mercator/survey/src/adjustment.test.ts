import { describe, expect, it } from 'vitest';
import { adjust, type Adjustment, type AdjustmentModel, type PlaneMatrix, type PlanePoint, type PointPair } from './adjustment';

const pair = (number: string, from: PlanePoint, to: PlanePoint, used = true): PointPair => ({ number, from, to, used });

function fitted(model: AdjustmentModel, pairs: readonly PointPair[], tolerance?: number): Adjustment {
  const result = adjust(pairs, model, { tolerance });
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result;
}

const apply = ([a, b, c, d, e, f]: PlaneMatrix, [x, y]: PlanePoint): PlanePoint => [a * x + c * y + e, b * x + d * y + f];
const gon = (radians: number): number => (radians * 200) / Math.PI;

describe('Helmert, a published example with the scale free', () => {
  // Gargula and Gawronek, "The Helmert transformation: a proposal for the problem of post-transformation corrections", Advances in
  // Geodesy and Geoinformation 72 (2023), e34, Tables 1 and 6, the classical method: three reference points and five more.
  // https://czasopisma.pan.pl/Content/127688/PDF/art_e34_internet.pdf (doi 10.24425/agg.2022.141920)
  // The paper prints the scale to 6 decimals, the rotation to 4 decimals of a gon and the coordinates and corrections to 3 decimals.
  const pairs = [
    pair('1', [1000, 1000], [5552693.25, 6583648.165]),
    pair('2', [998.301, 1074.615], [5552689.79, 6583573.59]),
    pair('3', [917.26, 1117.813], [5552767.584, 6583524.86]),
  ];
  const others: readonly (readonly [string, PlanePoint, PlanePoint])[] = [
    ['101', [1000, 1024.949], [5552691.526, 6583623.263]],
    ['102', [1000.968, 1049.891], [5552688.823, 6583598.449]],
    ['103', [988.87, 1097.184], [5552697.599, 6583550.429]],
    ['104', [965.361, 1104.535], [5552720.539, 6583541.459]],
    ['105', [941.15, 1110.333], [5552744.288, 6583533.989]],
  ];

  it('reproduces the scale, the rotation and the corrections of the reference points', () => {
    const result = fitted({ kind: 'helmert', scale: 'free' }, pairs);
    expect(result.parameters.kind === 'helmert' && result.parameters.scale).toBeCloseTo(0.999997, 6);
    // The paper's 204.4363 gon is counted the other way round: 400 − 204.4363 here.
    expect(gon(result.parameters.rotation)).toBeCloseTo(195.5637, 4);
    expect(result.redundancy).toBe(2);
    const [r1, r2, r3] = result.residuals;
    expect([r1.dx, r1.dy]).toEqual([expect.closeTo(0.013, 3), expect.closeTo(-0.013, 3)]);
    expect([r2.dx, r2.dy]).toEqual([expect.closeTo(-0.028, 3), expect.closeTo(0.01, 3)]);
    expect([r3.dx, r3.dy]).toEqual([expect.closeTo(0.015, 3), expect.closeTo(0.004, 3)]);
  });

  it('transforms the other points to the printed coordinates', () => {
    const result = fitted({ kind: 'helmert', scale: 'free' }, pairs);
    const sources: Record<string, PlanePoint> = { '101': [1000, 1024.949], '102': [1000.968, 1049.891], '103': [988.87, 1097.184], '104': [965.361, 1104.535], '105': [941.15, 1110.333] };
    for (const [number, , expected] of others) {
      const [x, y] = apply(result.matrix, sources[number]);
      expect(x).toBeCloseTo(expected[0], 3);
      expect(y).toBeCloseTo(expected[1], 3);
    }
  });
});

describe('Helmert, a published example with four points and a free scale', () => {
  // Niedersächsische Formelsammlung für Liegenschaftsvermessungen (LGLN Niedersachsen, 2012), section 7.5 and 7.6: printed output
  // of the 4-parameter and the 6-parameter transformation of the same four identical points. v is "given minus computed" there.
  // https://lgln.niedersachsen.de/download/126813
  const pairs = [
    pair('1', [56.054, 263.191], [32504989.727, 5895259.877]),
    pair('2', [237.438, 387.81], [32505415.52, 5895362.202]),
    pair('3', [302.635, 294.019], [32505468.158, 5895140.821]),
    pair('4', [409.606, 387.495], [32505733.235, 5895238.53]),
  ];
  const five: PlanePoint = [481.762, 378.895];

  it('reproduces scale, s0, the corrections and the transformed fifth point', () => {
    const result = fitted({ kind: 'helmert', scale: 'free' }, pairs);
    const parameters = result.parameters;
    if (parameters.kind !== 'helmert') throw new Error('Helmert expected');
    // The printed scales are ours divided by 0.999594 (the same for all three, so a factor of the example's UTM zone, not of the
    // fit): 1.986330, 1.983042 and 1.999533 in the affine example below.
    expect(parameters.scale / 1.98633).toBeCloseTo(0.999594, 5);
    // The sheet counts the angle of the north axis clockwise from north: 23.3902 gon is a rotation of −23.3902 here.
    expect(gon(parameters.rotation)).toBeCloseTo(-23.3902, 4);
    expect(result.sigma0).toBeCloseTo(0.643, 3);
    expect(result.redundancy).toBe(4);
    const expected = [[-0.013, -0.23], [0.795, 0.538], [-0.486, -0.549], [-0.295, 0.24]];
    result.residuals.forEach((r, i) => {
      expect(-r.dx).toBeCloseTo(expected[i][0], 3);
      expect(-r.dy).toBeCloseTo(expected[i][1], 3);
    });
    const [e, n] = apply(result.matrix, five);
    expect(e).toBeCloseTo(32505861.102, 3);
    expect(n).toBeCloseTo(5895170.892, 3);
  });

  it('reproduces the affine transformation of the same points', () => {
    const result = fitted({ kind: 'affine' }, pairs);
    const parameters = result.parameters;
    if (parameters.kind !== 'affine') throw new Error('affine expected');
    expect(parameters.scaleX / 1.983042).toBeCloseTo(0.999594, 5);
    expect(parameters.scaleY / 1.999533).toBeCloseTo(0.999594, 5);
    // The sheet's bearings of the images of the two axes, 123.5077 gon and 23.5952 gon, clockwise from north.
    expect(100 - gon(parameters.rotation)).toBeCloseTo(123.5077, 4);
    expect(-gon(parameters.rotation + parameters.skew)).toBeCloseTo(23.5952, 4);
    expect(result.sigma0).toBeCloseTo(0.226, 3);
    expect(result.redundancy).toBe(2);
    const expected = [[-0.119, 0.032], [0.146, -0.04], [0.159, -0.043], [-0.185, 0.05]];
    result.residuals.forEach((r, i) => {
      expect(-r.dx).toBeCloseTo(expected[i][0], 3);
      expect(-r.dy).toBeCloseTo(expected[i][1], 3);
    });
    // The printed easting of this point has a typing error (32055860.584), so only its northing is compared.
    expect(apply(result.matrix, five)[1]).toBeCloseTo(5895170.835, 3);
  });
});

describe('affine, a published example', () => {
  // Ayman Habib, Purdue CE 59700, "Numerical Example: Comparator-to-Image Coordinate Transformation, Affine Transformation": four
  // fiducial marks, comparator coordinates to the calibrated image coordinates, left and right image. It prints the six parameters to
  // 4 decimals, the corrections as ±1e-3 · (0.4937, 0.0118, ...) and sigma0.
  // https://engineering.purdue.edu/CCE/Academics/Groups/Geomatics/DPRG/Courses_Materials/Photogrammetry_2020Fall/AKAM_CE59700_Numerical_Example_AKAM
  const given: readonly PlanePoint[] = [[-113.026, -0.02], [113.002, -0.028], [-0.006, 112.993], [-0.009, -113.045]];
  const run = (measured: readonly PlanePoint[]): Adjustment =>
    fitted(
      { kind: 'affine' },
      measured.map((from, i) => pair(String(i + 1), from, given[i])),
    );

  it('reproduces the left image', () => {
    const result = run([[7.256, 120.694], [233.322, 119.212], [121.043, 233.005], [119.542, 6.897]]);
    const [a, b, c, d, e, f] = result.matrix;
    expect([e, a, c, f, b, d].map((n) => Math.round(n * 1e4) / 1e4)).toEqual([-119.4805, 0.9998, -0.0066, -120.7187, 0.0065, 0.9996]);
    expect(result.sigma0).toBeCloseTo(6.985e-4, 7);
    expect(result.redundancy).toBe(2);
    expect(result.residuals.map((r) => Math.abs(r.dx))).toEqual(expect.arrayContaining([expect.closeTo(4.937e-4, 6)]));
    for (const r of result.residuals) {
      expect(Math.abs(r.dx)).toBeCloseTo(4.937e-4, 6);
      expect(Math.abs(r.dy)).toBeCloseTo(1.18e-5, 6);
    }
  });

  it('reproduces the right image', () => {
    const result = run([[10.964, 119.44], [237.032, 120.111], [123.676, 232.826], [124.328, 6.721]]);
    const [a, b, c, d, e, f] = result.matrix;
    expect([e, a, c, f, b, d].map((n) => Math.round(n * 1e4) / 1e4)).toEqual([-124.3337, 0.9998, 0.0029, -119.3906, -0.003, 0.9997]);
    expect(result.sigma0).toBeCloseTo(3.583e-4, 7);
  });
});

describe('invented points with a known transformation, at Lambert coordinates', () => {
  const sources: readonly PlanePoint[] = [[152340.123, 171233.456], [152398.77, 171250.01], [152410.5, 171190.9], [152361.2, 171175.3], [152322.8, 171205.05], [152375.0, 171221.4]];
  const toPairs = (matrix: PlaneMatrix): PointPair[] => sources.map((from, i) => pair(`P${i + 1}`, from, apply(matrix, from)));

  // A rotation of 0.37 rad and a scale of 1.00003 about the origin, moved by the difference of the two systems.
  const scale = 1.00003;
  const angle = 0.37;
  const helmert: PlaneMatrix = [scale * Math.cos(angle), scale * Math.sin(angle), -scale * Math.sin(angle), scale * Math.cos(angle), 25021.5, -4033.25];

  it('finds a Helmert matrix back with a free scale', () => {
    const result = fitted({ kind: 'helmert', scale: 'free' }, toPairs(helmert));
    helmert.forEach((n, i) => expect(Math.abs(result.matrix[i] - n)).toBeLessThan(i < 4 ? 1e-9 : 1e-6));
    expect(result.parameters).toMatchObject({ kind: 'helmert', scale: expect.closeTo(scale, 9), rotation: expect.closeTo(angle, 9) });
    for (const r of result.residuals) expect(r.length).toBeLessThan(1e-6);
    expect(result.sigma0).toBeLessThan(1e-6);
  });

  it('finds a Helmert matrix back with the scale fixed or 1', () => {
    const fixed = fitted({ kind: 'helmert', scale: 1.00003 }, toPairs(helmert));
    expect(fixed.redundancy).toBe(9);
    helmert.forEach((n, i) => expect(Math.abs(fixed.matrix[i] - n)).toBeLessThan(i < 4 ? 1e-9 : 1e-6));
    const turned: PlaneMatrix = [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 25021.5, -4033.25];
    const one = fitted({ kind: 'helmert', scale: 1 }, toPairs(turned));
    turned.forEach((n, i) => expect(Math.abs(one.matrix[i] - n)).toBeLessThan(i < 4 ? 1e-9 : 1e-6));
  });

  it('keeps the scale as told even when the points ask for another', () => {
    const result = fitted({ kind: 'helmert', scale: 1 }, toPairs(helmert));
    expect(result.parameters).toMatchObject({ scale: expect.closeTo(1, 12) });
    // 30 mm per km is what the true scale adds over this extent: a residual shows it.
    expect(Math.max(...result.residuals.map((r) => r.length))).toBeGreaterThan(1e-4);
  });

  it('finds an affine matrix back and reads its parameters', () => {
    const affine: PlaneMatrix = [1.0002, 0.0004, -0.0003, 0.9997, 25021.5, -4033.25];
    const result = fitted({ kind: 'affine' }, toPairs(affine));
    affine.forEach((n, i) => expect(Math.abs(result.matrix[i] - n)).toBeLessThan(i < 4 ? 1e-9 : 1e-6));
    expect(result.parameters).toMatchObject({
      kind: 'affine',
      mirrored: false,
      scaleX: expect.closeTo(Math.hypot(1.0002, 0.0004), 9),
      scaleY: expect.closeTo(Math.hypot(-0.0003, 0.9997), 9),
      rotation: expect.closeTo(Math.atan2(0.0004, 1.0002), 9),
    });
    if (result.parameters.kind === 'affine') expect(result.parameters.skew).toBeCloseTo(Math.atan2(0.9997, -0.0003) - Math.atan2(0.0004, 1.0002) - Math.PI / 2, 9);
    expect(result.redundancy).toBe(6);
  });

  it('knows a plane that is turned over', () => {
    const mirror: PlaneMatrix = [1, 0, 0, -1, 10, 20];
    const result = fitted({ kind: 'affine' }, toPairs(mirror));
    expect(result.parameters).toMatchObject({ mirrored: true, skew: expect.closeTo(0, 9) });
  });
});

describe('residuals, tolerance and the suggestion', () => {
  const base: PlaneMatrix = [1, 0, 0, 1, 1000, 2000];
  const sources: readonly PlanePoint[] = [[0, 0], [100, 0], [100, 80], [0, 80], [50, 40]];
  const pairs = (moves: Readonly<Record<string, PlanePoint>> = {}): PointPair[] =>
    sources.map((from, i) => {
      const [x, y] = apply(base, from);
      const [dx, dy] = moves[`P${i + 1}`] ?? [0, 0];
      return pair(`P${i + 1}`, from, [x + dx, y + dy]);
    });

  it('marks what lies outside the tolerance and suggests the largest residual first', () => {
    const result = fitted({ kind: 'helmert', scale: 'free' }, pairs({ P3: [0.05, 0] }), 0.02);
    const outside = result.residuals.filter((r) => r.outside).map((r) => r.number);
    expect(outside).toContain('P3');
    expect(result.suggestion).toBe('P3');
    expect(result.residuals.every((r) => Math.abs(r.length - Math.hypot(r.dx, r.dy)) < 1e-12)).toBe(true);
  });

  it('suggests nothing when all is inside the tolerance, or when there is none', () => {
    expect(fitted({ kind: 'helmert', scale: 'free' }, pairs({ P3: [0.05, 0] }), 1).suggestion).toBeNull();
    expect(fitted({ kind: 'helmert', scale: 'free' }, pairs({ P3: [0.05, 0] })).suggestion).toBeNull();
  });

  it('computes again without a point, and still shows that point\'s residual', () => {
    const moved = pairs({ P3: [0.05, 0.02] });
    const without = moved.map((p) => (p.number === 'P3' ? { ...p, used: false } : p));
    const result = fitted({ kind: 'helmert', scale: 'free' }, without, 0.01);
    expect(result.used).toBe(4);
    expect(result.redundancy).toBe(4);
    expect(result.sigma0).toBeLessThan(1e-9);
    const p3 = result.residuals.find((r) => r.number === 'P3');
    expect(p3).toMatchObject({ used: false, outside: true });
    expect(p3?.dx).toBeCloseTo(-0.05, 9);
    expect(p3?.dy).toBeCloseTo(-0.02, 9);
  });

  it('suggests nothing when no point can be left out', () => {
    const two = [pair('A', [0, 0], [0, 0]), pair('B', [10, 0], [10.01, 0])];
    const result = fitted({ kind: 'helmert', scale: 1 }, two, 0.001);
    expect(result.residuals.some((r) => r.outside)).toBe(true);
    expect(result.suggestion).toBeNull();
  });

  it('has no sigma0 without redundancy', () => {
    const result = fitted({ kind: 'helmert', scale: 'free' }, [pair('A', [0, 0], [5, 5]), pair('B', [10, 0], [5, 15])]);
    expect(result.redundancy).toBe(0);
    expect(result.sigma0).toBeNull();
    expect(result.parameters).toMatchObject({ scale: expect.closeTo(1, 12), rotation: expect.closeTo(Math.PI / 2, 12) });
  });
});

describe('refusals', () => {
  const a = pair('A', [0, 0], [0, 0]);
  const b = pair('B', [10, 0], [10, 0]);
  const c = pair('C', [20, 0], [20, 0]);
  const d = pair('D', [5, 7], [5, 7]);

  it('refuses too few points, counting only those that take part', () => {
    expect(adjust([a], { kind: 'helmert', scale: 'free' })).toEqual({ ok: false, reason: 'too-few-points', needed: 2, given: 1 });
    expect(adjust([a, { ...b, used: false }], { kind: 'helmert', scale: 1 })).toMatchObject({ ok: false, reason: 'too-few-points', given: 1 });
    expect(adjust([a, b], { kind: 'affine' })).toEqual({ ok: false, reason: 'too-few-points', needed: 3, given: 2 });
    expect(adjust([], { kind: 'affine' })).toMatchObject({ ok: false, reason: 'too-few-points', given: 0 });
  });

  it('refuses points that coincide', () => {
    expect(adjust([a, pair('A2', [0, 0], [1, 1])], { kind: 'helmert', scale: 'free' })).toMatchObject({ ok: false, reason: 'coincident-points' });
    expect(adjust([a, a, a], { kind: 'affine' })).toMatchObject({ ok: false, reason: 'coincident-points' });
  });

  it('refuses targets that coincide, which would collapse the drawing', () => {
    const onOneSpot = [pair('1', [0, 0], [5, 5]), pair('2', [10, 0], [5, 5]), pair('3', [0, 10], [5, 5])];
    expect(adjust(onOneSpot, { kind: 'helmert', scale: 'free' })).toMatchObject({ ok: false, reason: 'coincident-points' });
    expect(adjust(onOneSpot, { kind: 'affine' })).toMatchObject({ ok: false, reason: 'coincident-points' });
  });

  it('refuses an affine through points that a few millimetres keep off one line', () => {
    const along = [pair('1', [0, 0], [0, 0]), pair('2', [50, 0.004], [50, 0]), pair('3', [100, -0.003], [100, 0.002])];
    expect(adjust(along, { kind: 'affine' })).toMatchObject({ ok: false, reason: 'collinear-points' });
  });

  it('refuses collinear points for an affine, but not for a Helmert', () => {
    expect(adjust([a, b, c], { kind: 'affine' })).toMatchObject({ ok: false, reason: 'collinear-points' });
    expect(adjust([a, b, c], { kind: 'helmert', scale: 'free' })).toMatchObject({ ok: true });
    expect(adjust([a, b, c, d], { kind: 'affine' })).toMatchObject({ ok: true });
  });

  it('refuses numbers that are not numbers, and a scale that is none', () => {
    expect(adjust([a, pair('X', [Number.NaN, 0], [0, 0])], { kind: 'helmert', scale: 'free' })).toMatchObject({ ok: false, reason: 'not-finite' });
    expect(adjust([a, b], { kind: 'helmert', scale: 0 })).toMatchObject({ ok: false, reason: 'invalid-scale' });
    expect(adjust([a, b], { kind: 'helmert', scale: Number.NaN })).toMatchObject({ ok: false, reason: 'invalid-scale' });
  });

  it('ignores a pair that does not take part, even when it is not a number', () => {
    expect(adjust([a, b, { ...pair('X', [Number.NaN, 0], [0, 0]), used: false }], { kind: 'helmert', scale: 'free' })).toMatchObject({ ok: true });
  });
});
