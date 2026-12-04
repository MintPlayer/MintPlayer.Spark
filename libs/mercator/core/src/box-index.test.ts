import { arcSegment, type Polyline } from './curves';
import { BoxGrid, segmentBox, type Box } from './box-index';
import type { PolylineVertex } from './geometry';
import { offsetPolyline } from './offset';

/** A deterministic pseudo-random sequence, so a failure repeats. */
function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

describe('segmentBox', () => {
  it('is the ends for a line', () => {
    expect(segmentBox({ a: [3, 1], b: [-1, 5], bulge: 0 })).toEqual([-1, 1, 3, 5]);
  });

  it('includes the quadrant extreme an arc passes', () => {
    // A quarter circle from (1, 0) to (0, 1) around the origin; its ends alone give the box [0, 0, 1, 1].
    const quarter = arcSegment([0, 0], 1, 0, Math.PI / 2);
    const [minX, minY, maxX, maxY] = segmentBox(quarter);
    expect([minX, minY]).toEqual([expect.closeTo(0, 9), expect.closeTo(0, 9)]);
    expect([maxX, maxY]).toEqual([expect.closeTo(1, 9), expect.closeTo(1, 9)]);
    // A half circle over the top reaches y = 1 between its ends.
    const half = arcSegment([0, 0], 1, 0, Math.PI);
    expect(segmentBox(half)[3]).toBeCloseTo(1, 9);
    // A clockwise arc through the bottom.
    const down = arcSegment([0, 0], 1, 0, -Math.PI);
    expect(segmentBox(down)[1]).toBeCloseTo(-1, 9);
  });
});

describe('BoxGrid', () => {
  it('reports exactly the touching pairs, each once', () => {
    const next = random(7);
    const boxes: Box[] = [];
    for (let i = 0; i < 400; i++) {
      const x = next() * 100;
      const y = next() * 100;
      boxes.push([x, y, x + next() * 12, y + next() * 12]);
    }
    boxes.push([0, 0, 100, 0.5]); // one long box, across many cells
    for (const margin of [0, 0.7]) {
      const expected = new Set<string>();
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i];
          const b = boxes[j];
          const m = 2 * margin;
          if (a[0] <= b[2] + m && b[0] <= a[2] + m && a[1] <= b[3] + m && b[1] <= a[3] + m) expected.add(`${i},${j}`);
        }
      }
      const found: string[] = [];
      new BoxGrid(boxes, margin).pairs((i, j) => found.push(`${i},${j}`));
      expect(found).toHaveLength(expected.size);
      expect(new Set(found)).toEqual(expected);
    }
  });

  it('answers a query with the boxes that touch it', () => {
    const boxes: Box[] = [[0, 0, 1, 1], [5, 5, 6, 6], [0.5, 0.5, 5.5, 5.5]];
    const found: number[] = [];
    new BoxGrid(boxes).query([0.9, 0.9, 1.2, 1.2], (i) => found.push(i));
    expect(found.sort()).toEqual([0, 2]);
  });

  it('answers every query afresh: a box one query visited is visited by the next', () => {
    // The grid marks the boxes a query has visited (a box in several cells is visited once); a mark must not outlive it.
    const boxes: Box[] = [[0, 0, 10, 10], [2, 2, 3, 3]];
    const grid = new BoxGrid(boxes);
    for (let round = 0; round < 3; round++) {
      const found: number[] = [];
      grid.query([1, 1, 9, 9], (i) => found.push(i));
      expect(found.sort()).toEqual([0, 1]);
    }
  });

  it('copes with no boxes', () => {
    const grid = new BoxGrid([]);
    grid.pairs(() => expect.unreachable());
    grid.query([0, 0, 1, 1], () => expect.unreachable());
  });
});

/** A closed contour of `n` vertices about 1 m apart, wobbling so it is not a circle, at Lambert 72 distances. */
function contour(n: number): Polyline {
  const radius = n / (2 * Math.PI);
  const vertices: PolylineVertex[] = [];
  for (let i = 0; i < n; i++) {
    const angle = (2 * Math.PI * i) / n;
    const r = radius * (1 + 0.02 * Math.sin(7 * angle));
    vertices.push([152_000 + r * Math.cos(angle), 168_000 + r * Math.sin(angle), 0]);
  }
  return { vertices, closed: true };
}

describe('the offset with a box index', () => {
  it('gives the quadratic search\'s result on a contour of 1000 vertices', () => {
    const line = contour(1000);
    for (const d of [-0.4, 0.4]) {
      const t0 = performance.now();
      const quadratic = offsetPolyline(line, d, { boxIndexFrom: Infinity });
      const t1 = performance.now();
      const indexed = offsetPolyline(line, d, { boxIndexFrom: 0 });
      const t2 = performance.now();
      console.log(`offset ${d} of 1000 vertices: quadratic ${((t1 - t0) / 1000).toFixed(2)} s, indexed ${((t2 - t1) / 1000).toFixed(2)} s`);
      expect(indexed).toEqual(quadratic);
    }
  }, 120_000);

  it('gives the quadratic search\'s result where the offset cuts itself', () => {
    // A tight inner bend: an offset wider than the bend's radius cuts itself many times.
    const spiky: PolylineVertex[] = [];
    for (let i = 0; i < 400; i++) {
      const angle = (2 * Math.PI * i) / 400;
      const r = 50 + (i % 2 === 0 ? 3 : -3);
      spiky.push([152_000 + r * Math.cos(angle), 168_000 + r * Math.sin(angle), 0]);
    }
    const line: Polyline = { vertices: spiky, closed: true };
    const quadratic = offsetPolyline(line, 2, { boxIndexFrom: Infinity });
    const indexed = offsetPolyline(line, 2, { boxIndexFrom: 0 });
    expect(quadratic.length).toBeGreaterThan(0);
    expect(indexed).toEqual(quadratic);
  }, 60_000); // the quadratic search: 5.3 s on a CI runner, past vitest's default 5 s

  it('offsets a contour line of 10^5 vertices', () => {
    const line = contour(100_000);
    const started = performance.now();
    const out = offsetPolyline(line, -0.4);
    const seconds = (performance.now() - started) / 1000;
    console.log(`offset of 10^5 vertices: ${seconds.toFixed(2)} s, ${out.length} polyline(s)`);
    expect(out.length).toBeGreaterThan(0);
  }, 120_000);
});
