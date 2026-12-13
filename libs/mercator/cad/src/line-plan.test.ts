import { codedPolyline, codedSurvey, CodeReader, parallelLines, type CodeRow } from '@mintplayer/mercator-survey';
import { describe, expect, it } from 'vitest';
import { codeMark, lineForm, MOST_LINKED_VERTICES, planLines, type DrawnPoint, type IndexedLine, type LinePlan, type LineToDraw } from './index';

// What a redraw does with the lines that stand there (docs/mercator_surveying_PRD.md D17).

const reader = new CodeReader({
  writing: 'Glued',
  rows: [
    { code: 'gb', kind: 'Line' },
    { code: 'ml', kind: 'Line' },
    { code: 'bo', kind: 'Point' },
  ],
  words: [
    { word: 's', action: 'Start' },
    { word: 'e', action: 'End' },
    { word: 'b', action: 'ArcPoint' },
  ],
});

type Survey = readonly DrawnPoint[];

/** Points along a staircase, 10 apart, with handles `1`, `2`, …, that were drawn with their codes already. */
const survey = (codes: string): DrawnPoint[] =>
  codes.split(',').map((text, i) => {
    const code = text.trim();
    return { handle: String(i + 1), x: 1000 + Math.ceil(i / 2) * 10, y: 2000 + Math.floor(i / 2) * 10, code, drawn: codeMark(code) };
  });

const linesOf = (points: Survey) => codedSurvey(points, reader).lines;
const plan = (points: Survey, standing: readonly IndexedLine[], options: { all?: boolean; drewLines?: () => boolean } = {}): LinePlan =>
  planLines(points, linesOf(points), standing, { perMetre: 1, tolerance: 0.0005, drewLines: () => true, all: false, ...options });

/** The lines as they stand after a redraw: handles `L1`, `L2`, … */
function drawn(points: Survey): IndexedLine[] {
  const lines: IndexedLine[] = [];
  const stand = (line: Omit<IndexedLine, 'handle' | 'owner' | 'cell' | 'layer' | 'form'>): IndexedLine => {
    const standing = { ...line, handle: `L${lines.length + 1}`, owner: '1F', cell: null, layer: '10', form: lineForm(line.vertices, line.closed, line.beside !== null) };
    lines.push(standing);
    return standing;
  };
  for (const line of linesOf(points)) {
    const { vertices, closed } = codedPolyline(line);
    const measured = stand({ code: line.row.code, beside: null, closed, vertices, links: line.points.map(({ handle, x, y }) => [handle, x, y]) });
    for (const { metres, polyline } of parallelLines(line, 1)) stand({ code: line.row.code, beside: { metres, line: measured.handle }, closed: polyline.closed, vertices: polyline.vertices, links: polyline.vertices.map(() => null) });
  }
  return lines;
}

const pointsOf = (line: LineToDraw): string => (line.beside === null ? `${line.row.code} ${line.points.join('-')}` : `${line.row.code} beside ${'handle' in line.beside.line ? line.beside.line.handle : 'a new one'}`);
const told = ({ add, change, remove, same, byHand, erased }: LinePlan): unknown => ({
  add: add.map(pointsOf),
  change: change.map(({ line, to }) => `${line.handle} to ${pointsOf(to)}`),
  remove: remove.map((line) => line.handle),
  same: same.length,
  byHand: byHand.map((line) => line.handle),
  erased: erased.map(pointsOf),
});
const NOTHING = { add: [], change: [], remove: [], same: 0, byHand: [], erased: [] };

const recoded = (points: Survey, n: number, code: string): DrawnPoint[] => points.map((point) => (point.handle === String(n) ? { ...point, code } : point));
const without = (points: Survey): DrawnPoint[] => points.map(({ drawn: _, ...point }) => point);
const typed = (row: CodeRow): string => row.kind;

describe('planLines', () => {
  it('draws everything where nothing was drawn, and nothing where all is right', () => {
    const points = survey('gbs -20, gb, gbe, mls, mle');
    expect(told(plan(without(points), []))).toEqual({ ...NOTHING, add: ['gb 1-2-3', 'gb beside a new one', 'ml 4-5'] });
    expect(told(plan(points, drawn(points)))).toEqual({ ...NOTHING, same: 3 });
    expect(reader.read('gb').row).toSatisfy((row: CodeRow) => typed(row) === 'Line');
  });

  it('changes a line in its place when a point leaves it or comes to it', () => {
    const points = survey('gbs, gb, gb, gbe');
    expect(told(plan(recoded(points, 2, 'bo'), drawn(points)))).toEqual({ ...NOTHING, change: ['L1 to gb 1-3-4'] });
    const before = survey('gbs, bo, gbe');
    expect(told(plan(recoded(before, 2, 'gb'), drawn(before)))).toEqual({ ...NOTHING, change: ['L1 to gb 1-2-3'] });
  });

  it('follows a point that was moved without its line', () => {
    const points = survey('gbs, gb, gbe');
    const moved = points.map((point) => (point.handle === '2' ? { ...point, x: point.x + 1 } : point));
    expect(told(plan(moved, drawn(points)))).toEqual({ ...NOTHING, change: ['L1 to gb 1-2-3'] });
  });

  it('splits a line in two, and joins two', () => {
    const points = survey('gbs, gb, gb, gbe');
    expect(told(plan(recoded(points, 3, 'gbs'), drawn(points)))).toEqual({ ...NOTHING, add: ['gb 3-4'], change: ['L1 to gb 1-2'] });
    // Ending it at the second does the same, though no code of the other two has changed.
    expect(told(plan(recoded(points, 2, 'gbe'), drawn(points)))).toEqual({ ...NOTHING, add: ['gb 3-4'], change: ['L1 to gb 1-2'] });
    const two = survey('gbs, gb, gbs, gbe');
    expect(told(plan(recoded(two, 3, 'gb'), drawn(two)))).toEqual({ ...NOTHING, change: ['L1 to gb 1-2-3-4'], remove: ['L2'] });
  });

  it('draws a line anew when its code became another', () => {
    const points = survey('gbs, gbe');
    const other = recoded(recoded(points, 1, 'mls'), 2, 'mle');
    expect(told(plan(other, drawn(points)))).toEqual({ ...NOTHING, add: ['ml 1-2'], remove: ['L1'] });
    const none = recoded(recoded(points, 1, 'bo'), 2, 'bo');
    expect(told(plan(none, drawn(points)))).toEqual({ ...NOTHING, remove: ['L1'] });
  });

  it('keeps the lines beside a measured one with it', () => {
    const points = survey('gbs -20 30, gb, gbe');
    const standing = drawn(points);
    expect(standing).toHaveLength(3);
    expect(told(plan(recoded(points, 1, 'gbs 30 50'), standing))).toEqual({ ...NOTHING, same: 2, add: ['gb beside L1'], remove: ['L2'] });
    expect(told(plan(recoded(points, 3, 'bo'), standing))).toEqual({ ...NOTHING, change: ['L1 to gb 1-2', 'L2 to gb beside L1', 'L3 to gb beside L1'] });
    expect(told(plan(recoded(recoded(points, 1, 'bo'), 2, 'bo'), standing))).toEqual({ ...NOTHING, remove: ['L1', 'L2', 'L3'] });
  });

  describe('a line that a hand has changed', () => {
    const points = survey('gbs -20, gb, gb, gbe');
    const [measured, beside] = drawn(points);
    const freed: IndexedLine = { ...measured, vertices: measured.vertices.map((v, i) => (i === 1 ? [v[0] + 2, v[1], v[2]] : v)), links: measured.links.map((link, i) => (i === 1 ? null : link)) };

    it('is left alone, with what lies beside it, and named', () => {
      expect(told(plan(points, [freed, beside]))).toEqual({ ...NOTHING, byHand: ['L1'] });
      const longer: IndexedLine = { ...measured, vertices: [...measured.vertices, [0, 0, 0]], links: [...measured.links, null] };
      expect(told(plan(points, [longer, beside]))).toEqual({ ...NOTHING, byHand: ['L1'] });
      const bent: IndexedLine = { ...measured, vertices: measured.vertices.map((v, i) => (i === 0 ? [v[0], v[1], 0.5] : v)) };
      expect(told(plan(points, [bent, beside]))).toEqual({ ...NOTHING, byHand: ['L1'] });
      const pushed: IndexedLine = { ...beside, vertices: beside.vertices.map((v, i) => (i === 1 ? [v[0] + 1, v[1], 0] : v)) };
      expect(told(plan(points, [measured, pushed]))).toEqual({ ...NOTHING, same: 1, byHand: ['L2'] });
    });

    it('is redrawn when that is asked for', () => {
      expect(told(plan(points, [freed, beside], { all: true }))).toEqual({ ...NOTHING, change: ['L1 to gb 1-2-3-4'], same: 1 });
    });

    it('is no such line while it still lies as the codes ask', () => {
      const detached: IndexedLine = { ...measured, links: measured.links.map(() => null) };
      expect(told(plan(points, [detached, beside]))).toEqual({ ...NOTHING, same: 2 });
    });
  });

  it('leaves a line out that a hand erased, unless its codes changed or all is asked for', () => {
    const points = survey('gbs, gbe, mls, mle');
    const [, ml] = drawn(points);
    expect(told(plan(points, [ml]))).toEqual({ ...NOTHING, same: 1, erased: ['gb 1-2'] });
    expect(told(plan(points, [ml], { all: true }))).toEqual({ ...NOTHING, same: 1, add: ['gb 1-2'] });
    const changed = points.map((point) => (point.handle === '1' ? { ...point, drawn: 'bo' } : point));
    expect(told(plan(changed, [ml]))).toEqual({ ...NOTHING, same: 1, add: ['gb 1-2'] });
    // Another library: its code drew a symbol until now.
    expect(told(plan(points, [ml], { drewLines: () => false }))).toEqual({ ...NOTHING, same: 1, add: ['gb 1-2'] });
  });

  it('has nothing to do with a copy of a line, nor with a line whose points are gone', () => {
    const points = survey('gbs, gb, gbe');
    const [line] = drawn(points);
    const copy: IndexedLine = { ...line, handle: 'C1', vertices: line.vertices.map(([x, y, bulge]) => [x + 500, y, bulge]), links: line.links.map(() => null) };
    expect(told(plan(points, [line, copy]))).toEqual({ ...NOTHING, same: 1 });
    expect(told(plan([], [line]))).toEqual(NOTHING);
  });

  it('draws nothing for points that stand at one place', () => {
    const points = survey('gbs, gbe').map((point) => ({ ...point, x: 5, y: 5 }));
    expect(told(plan(without(points), []))).toEqual(NOTHING);
  });
});

describe('a line with more points than can be linked', () => {
  it('is not taken for one that was changed by hand', () => {
    const points = survey(['mls', ...Array.from({ length: MOST_LINKED_VERTICES + 5 }, () => 'ml')].join(','));
    const [line] = drawn(points);
    const stored = { ...line, links: line.links.map((link, i) => (i < MOST_LINKED_VERTICES ? link : null)) };
    expect(told(plan(points, [stored]))).toEqual({ ...NOTHING, same: 1 });
    expect(plan(points.slice(0, -1), [stored]).change).toHaveLength(1);
    expect(plan(points.slice(0, -1), [{ ...stored, links: stored.links.map((link, i) => (i === 3 ? null : link)) }]).byHand).toHaveLength(1);
  });
});

describe('lineForm', () => {
  it('stays the same for a line beside that was moved or turned, and changes when a piece does', () => {
    const line = [[0, 0, 0], [10, 0, 0.4], [10, 10, 0]] as const;
    const form = lineForm(line, false, true);
    expect(lineForm(line.map(([x, y, b]) => [150000 - y, 200000 + x, b]), false, true)).toBe(form);
    expect(lineForm([[0, 0, 0], [10.01, 0, 0.4], [10, 10, 0]], false, true)).not.toBe(form);
    expect(lineForm(line, true, true)).not.toBe(form);
  });

  it('holds the number of vertices and the arcs of a measured line, not where they are', () => {
    expect(lineForm([[0, 0, 0], [10, 0, 0]], false, false)).toBe('2');
    expect(lineForm([[0, 0, 0], [10, 0, 0], [5, 5, 0]], true, false)).toBe('3c');
    expect(lineForm([[0, 0, 0.5], [10, 0, 0]], false, false)).toBe(lineForm([[7, 7, 0.5], [1, 0, 0]], false, false));
  });
});
