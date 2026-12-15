import { buildLineIndex } from './line-index';
import { extractLines, type OperatorListLike, type OpsTable } from './lines';

const ops: OpsTable = {
  save: 10,
  restore: 11,
  transform: 12,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  clip: 29,
  eoClip: 30,
  constructPath: 91,
  beginMarkedContent: 69,
  beginMarkedContentProps: 70,
  endMarkedContent: 71,
  setGState: 9,
};
const STROKE = 20;
const FILL = 22;
const END = 28;

const move = (x: number, y: number): number[] => [0, x, y];
const line = (x: number, y: number): number[] => [1, x, y];

/** Builds an operator list from [op, args] pairs. */
const list = (items: readonly (readonly [number, unknown])[]): OperatorListLike => ({
  fnArray: items.map((i) => i[0]),
  argsArray: items.map((i) => i[1]),
});
const path = (paint: number, ...parts: number[][]): readonly [number, unknown] => [ops['constructPath'], [paint, [parts.flat()], null]];
const box = [0, 0, 1000, 1000] as const;
const rows = (lines: Float32Array): number[][] => [...Array(lines.length / 4).keys()].map((i) => Array.from(lines.subarray(i * 4, i * 4 + 4)));

describe('extractLines', () => {
  it('cuts by a polygon clip (a triangle) and a rectangle clip', () => {
    const triangle = [ops['save'], null] as const;
    const result = extractLines(
      list([
        triangle,
        [ops['clip'], null],
        path(END, move(0, 0), line(100, 0), line(0, 100), [4]),
        path(STROKE, move(-10, 20), line(200, 20)),
        [ops['restore'], null],
        [ops['save'], null],
        [ops['clip'], null],
        path(END, move(500, 500), line(600, 500), line(600, 600), line(500, 600), [4]),
        path(STROKE, move(0, 550), line(1000, 550)),
        [ops['restore'], null],
      ]),
      { ops, box },
    );
    const found = rows(result.lines);
    expect(found).toHaveLength(2);
    // At y = 20 the triangle spans x from 0 to 80.
    expect(found[0][0]).toBeCloseTo(0, 4);
    expect(found[0][2]).toBeCloseTo(80, 4);
    expect(found[1]).toEqual([500, 550, 600, 550]);
  });

  it('applies the form matrix and its box, and restores after the form', () => {
    const result = extractLines(
      list([
        [ops['paintFormXObjectBegin'], [[2, 0, 0, 2, 100, 100], [0, 0, 10, 10]]],
        path(STROKE, move(0, 5), line(50, 5)),
        [ops['paintFormXObjectEnd'], null],
        path(STROKE, move(0, 0), line(5, 0)),
      ]),
      { ops, box },
    );
    // Inside the form: y = 5 → 110, x from 0 to 10 (the form box) → 100 to 120.
    expect(rows(result.lines)).toEqual([
      [100, 110, 120, 110],
      [0, 0, 5, 0],
    ]);
  });

  it('leaves out a layer that is off, nested inside another', () => {
    const result = extractLines(
      list([
        [ops['beginMarkedContentProps'], ['OC', { id: 'off' }]],
        [ops['beginMarkedContent'], ['Span']],
        path(STROKE, move(0, 0), line(10, 0)),
        [ops['endMarkedContent'], null],
        [ops['endMarkedContent'], null],
        path(STROKE, move(0, 5), line(10, 5)),
      ]),
      { ops, box, isVisible: (p) => (p as { id: string }).id !== 'off' },
    );
    expect(rows(result.lines)).toEqual([[0, 5, 10, 5]]);
    expect(result.stats.hidden).toBe(1);
  });

  it('leaves out a fill that is transparent and a stroke that is not', () => {
    const result = extractLines(
      list([
        [ops['setGState'], [[['ca', 0]]]],
        path(FILL, move(0, 0), line(10, 0), line(10, 10), [4]),
        path(STROKE, move(0, 50), line(10, 50)),
      ]),
      { ops, box },
    );
    expect(rows(result.lines)).toEqual([[0, 50, 10, 50]]);
  });

  it('closes a fill and keeps the outline', () => {
    const result = extractLines(list([path(FILL, move(0, 0), line(10, 0), line(10, 10))]), { ops, box });
    expect(result.count).toBe(3);
  });

  it('limits hatching: tiny segments of one cell stop at the cap', () => {
    const items: (readonly [number, unknown])[] = [];
    for (let i = 0; i < 500; i++) items.push(path(STROKE, move(10 + (i % 5) * 0.01, 10), line(10 + (i % 5) * 0.01, 10.2)));
    const result = extractLines(list(items), { ops, box }, { maxTinyPerCell: 100 });
    expect(result.count).toBe(100);
    expect(result.stats.limited).toBe(400);
  });

  it('stops at maxLines and says so', () => {
    const items = Array.from({ length: 50 }, (_, i) => path(STROKE, move(0, i), line(100, i)));
    const result = extractLines(list(items), { ops, box }, { maxLines: 10 });
    expect(result.count).toBe(10);
    expect(result.stats.truncated).toBe(true);
  });

  it('flattens quadratic and cubic curves within the tolerance', () => {
    const result = extractLines(list([path(STROKE, move(0, 0), [2, 0, 100, 100, 100, 100, 0])]), { ops, box }, { curveTolerance: 0.1 });
    const found = rows(result.lines);
    expect(found.length).toBeGreaterThan(10);
    // The middle of the curve (t = 0.5) is at (50, 75): it is on the chords within the tolerance.
    const near = buildLineIndex(result.lines).near(50, 75, 0.2);
    expect(near.length).toBeGreaterThan(0);
  });
});

describe('the budget', () => {
  const synthetic = (n: number): OperatorListLike => {
    const fnArray = new Uint8Array(n);
    const argsArray: unknown[] = new Array(n);
    for (let i = 0; i < n; i++) {
      fnArray[i] = ops['constructPath'];
      const x = (i % 2000) * 0.45;
      const y = Math.floor(i / 2000) * 0.9;
      argsArray[i] = [STROKE, [new Float32Array([0, x, y, 1, x + 0.4, y + 0.8])], null];
    }
    return { fnArray, argsArray };
  };

  it('walks and indexes 100,000 lines', () => {
    const input = synthetic(100_000);
    const t0 = performance.now();
    const result = extractLines(input, { ops, box: [0, 0, 100000, 100000] }, { tinyLength: 0 });
    const walk = performance.now() - t0;
    const t1 = performance.now();
    const index = buildLineIndex(result.lines);
    const build = performance.now() - t1;
    expect(result.count).toBe(100_000);
    expect(index.near(0.2, 0.4, 0.1).length).toBeGreaterThan(0);
    console.info(`100,000 lines: walk ${walk.toFixed(0)} ms, index ${build.toFixed(0)} ms`);
    expect(walk + build).toBeLessThan(5000);
  });

  it('walks and indexes 1.1 million lines without falling over', () => {
    const input = synthetic(1_100_000);
    const t0 = performance.now();
    const result = extractLines(input, { ops, box: [0, 0, 1_000_000, 1_000_000] }, { tinyLength: 0 });
    const walk = performance.now() - t0;
    const t1 = performance.now();
    const index = buildLineIndex(result.lines);
    const build = performance.now() - t1;
    expect(result.count).toBe(1_100_000);
    const t2 = performance.now();
    for (let i = 0; i < 1000; i++) index.near(i * 0.45, 100, 0.5);
    const queries = performance.now() - t2;
    console.info(`1.1 million lines: walk ${walk.toFixed(0)} ms, index ${build.toFixed(0)} ms, 1000 queries ${queries.toFixed(0)} ms, lines ${(result.lines.byteLength / 1e6).toFixed(1)} MB`);
    expect(walk + build).toBeLessThan(30_000);
  }, 60_000);

  it('answers an empty page', () => {
    const result = extractLines(list([]), { ops, box });
    const index = buildLineIndex(result.lines);
    expect(index.count).toBe(0);
    expect(index.near(0, 0, 10)).toEqual([]);
  });
});
