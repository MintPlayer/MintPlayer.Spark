import { describe, expect, it } from 'vitest';
import { finding, findShapes, randomOf, type FoundShape } from './find';
import { circleOf, circleThrough, lineThrough, type Place } from './fit';
import { columnsOf, PLAN, scanned, type Truth } from './testing';

// Lines and arcs in the points of a strip (docs/mercator_3d_views_PRD.md D48). The numbers are those of S25, and the faults those of S27.

/** The found shape that is this one, and how far beside it, in millimetres. */
function hitOf(truth: Truth, found: readonly FoundShape[]): { readonly shape: FoundShape; readonly off: number } | null {
  for (const shape of found) {
    if (truth.kind === 'arc') {
      if (shape.arc === undefined || Math.hypot(shape.arc.center[0] - truth.c[0], shape.arc.center[1] - truth.c[1]) > 0.03) continue;
      const off = Math.abs(shape.arc.radius - truth.r);
      if (off < 0.03) return { shape, off: 1000 * off };
      continue;
    }
    if (shape.kind !== 'line') continue;
    const long = Math.hypot(truth.b[0] - truth.a[0], truth.b[1] - truth.a[1]);
    const [dx, dy] = [(truth.b[0] - truth.a[0]) / long, (truth.b[1] - truth.a[1]) / long];
    const turn = Math.abs(((shape.to[0] - shape.from[0]) * dy - (shape.to[1] - shape.from[1]) * dx) / shape.length);
    const [mx, my] = [(shape.from[0] + shape.to[0] - truth.a[0] - truth.b[0]) / 2, (shape.from[1] + shape.to[1] - truth.a[1] - truth.b[1]) / 2];
    const off = Math.abs(my * dx - mx * dy);
    if (turn < 0.05 && off < 0.03 && Math.abs(mx * dx + my * dy) < long / 2) return { shape, off: 1000 * off };
  }
  return null;
}

const wall = (from: number, to: number, spacing: number, seed = 5): Place[] => {
  const random = randomOf(seed);
  return Array.from({ length: Math.round((to - from) / spacing) }, () => [from + random() * (to - from), (random() - 0.5) * 0.006]);
};

describe('findShapes', () => {
  it.each([
    [0.003, 0.1, 1],
    [0.003, 0.3, 1],
    [0.006, 0.1, 2],
  ])('finds every wall, the bay and the column of a plan with a roughness of %d m and %d stray points a point', (noise, stray, most) => {
    const found = findShapes(columnsOf(scanned(PLAN, { noise, stray, seed: 1077 })));
    const hits = PLAN.map((truth) => hitOf(truth, found));
    expect(hits.filter((hit) => hit === null)).toEqual([]);
    const offs = hits.map((hit) => hit!.off).sort((a, b) => a - b);
    expect(offs[8]).toBeLessThan(most);
    expect(offs[offs.length - 1]).toBeLessThan(5);
    expect(found.length).toBeLessThanOrEqual(PLAN.length + 1);
  });

  it('gives the corner where two walls cross, and leaves the door open', () => {
    const found = findShapes(columnsOf(scanned(PLAN, { noise: 0.003, seed: 1000 })));
    const ends = found.flatMap(({ from, to }) => [from, to]);
    const nearest = (x: number, y: number): number => Math.min(...ends.map((end) => Math.hypot(end[0] - x, end[1] - y)));
    expect(nearest(6, 0)).toBeLessThan(0.002);
    expect(nearest(0, 4)).toBeLessThan(0.002);
    const across = found.filter(({ kind, from, to }) => kind === 'line' && Math.abs(from[1]) < 0.01 && Math.abs(to[1]) < 0.01);
    expect(across.some(({ from, to }) => Math.min(from[0], to[0]) < 2.6 && Math.max(from[0], to[0]) > 3.3)).toBe(false);
  });

  it('gives the same lines every time', () => {
    const points = columnsOf(scanned(PLAN, { noise: 0.003, stray: 0.1 }));
    expect(findShapes(points)).toEqual(findShapes(points));
  });

  it('follows a wall whose points lie further apart than the gap that ends a near one', () => {
    const found = findShapes(columnsOf(wall(0, 6, 0.03)));
    expect(found).toHaveLength(1);
    expect(found[0].length).toBeGreaterThan(5.7);
    expect(findShapes(columnsOf([...wall(0, 2, 0.004), ...wall(2.1, 4, 0.004, 7)]))).toHaveLength(1);
    // Near by, a gap of 0.2 m is one.
    expect(findShapes(columnsOf([...wall(0, 2, 0.004), ...wall(2.2, 4, 0.004, 7)]))).toHaveLength(2);
  });

  it('is not sure of a line in a plant', () => {
    const random = randomOf(3);
    const heap = Array.from({ length: 1500 }, (): Place => [2 + random() * 0.8, 1 + random() * 0.8]);
    const found = findShapes(columnsOf([...wall(0, 4, 0.004), ...heap]));
    expect(found.filter(({ doubtful }) => !doubtful)).toHaveLength(1);
  });

  it('puts a wall that crosses the strip at an angle halfway the strip', () => {
    // 40 degrees askew in a strip of 6 cm: seen flat it is a band of 5 cm.
    const random = randomOf(9);
    const [x, y, depth] = [new Float64Array(3000), new Float64Array(3000), new Float64Array(3000)];
    for (let i = 0; i < 3000; i++) {
      x[i] = random() * 3;
      depth[i] = random() * 0.06;
      y[i] = (depth[i] - 0.03) * Math.tan((40 * Math.PI) / 180) + (random() - 0.5) * 0.004;
    }
    const [first] = findShapes({ x, y, depth });
    expect(first.kind).toBe('line');
    expect(first.length).toBeGreaterThan(2.8);
    expect(Math.max(Math.abs(first.from[1]), Math.abs(first.to[1]))).toBeLessThan(0.003);
    expect(first.rms).toBeLessThan(0.004);
  });

  it('keeps a flat ceiling a line, and finds a shallow arch', () => {
    expect(findShapes(columnsOf(wall(0, 5, 0.004))).map(({ kind }) => kind)).toEqual(['line']);
    // 2.4 m wide and 0.3 m high.
    const arch = circleOf([0, 0], [1.2, 0.3], [2.4, 0])!;
    const turn = Math.asin(1.2 / arch.r);
    const found = findShapes(columnsOf(scanned([{ kind: 'arc', c: arch.c, r: arch.r, from: Math.PI / 2 - turn, to: Math.PI / 2 + turn }], { noise: 0.003 })));
    expect(found.map(({ kind }) => kind)).toEqual(['arc']);
    expect(Math.abs(found[0].arc!.radius - arch.r)).toBeLessThan(0.02);
    expect(found[0].from[0]).toBeGreaterThan(found[0].to[0]);
  });

  it('gives up a filled area, as a facade is, in little time', () => {
    const random = randomOf(2);
    const found = findShapes(columnsOf(Array.from({ length: 60_000 }, (): Place => [random() * 2, random() * 1])));
    expect(found.filter(({ doubtful }) => !doubtful)).toEqual([]);
  });

  it('stops when it is told to, and finds nothing in nothing', () => {
    expect(findShapes({ x: [], y: [] })).toEqual([]);
    expect(findShapes(columnsOf(wall(0, 4, 0.004)), { signal: { aborted: true } })).toEqual([]);
    const told = [...finding(columnsOf(wall(0, 4, 0.004)))];
    expect([told[0], told[1]]).toEqual([0, 0.5]);
    expect(told).toEqual([...told].sort((a, b) => a - b));
  });
});

describe('fitting', () => {
  it('fits a line square to it, upright or level, and a circle from one that is near', () => {
    expect(lineThrough([[1, 0], [1, 1], [1, 2]])!.d.map(Math.abs)).toEqual([expect.closeTo(0, 9), expect.closeTo(1, 9)]);
    expect(lineThrough([[2, 2], [2, 2]])).toBeNull();
    const round = Array.from({ length: 40 }, (_, i): Place => [5 + 2 * Math.cos(i / 12), 7 + 2 * Math.sin(i / 12)]);
    const fitted = circleThrough(round, { c: [5.2, 6.9], r: 1.8 })!;
    expect([fitted.c[0], fitted.c[1], fitted.r]).toEqual([expect.closeTo(5, 6), expect.closeTo(7, 6), expect.closeTo(2, 6)]);
    expect(circleOf([0, 0], [1, 1], [2, 2])).toBeNull();
    expect(circleOf([1, 0], [0, 1], [-1, 0])).toEqual({ c: [expect.closeTo(0, 9), expect.closeTo(0, 9)], r: expect.closeTo(1, 9) });
  });
});
