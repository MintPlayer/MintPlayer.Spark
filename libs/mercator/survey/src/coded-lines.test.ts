import { arcOf } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { codedPolyline, codedSurvey, parallelLines, type CodedLine, type CodedPoint } from './coded-lines';
import { CodeReader } from './survey-codes';

// Invented surveys with the patterns that were counted in the real ones (docs/mercator_surveying_PRD.md F2, F7, S1, S4).

const reader = new CodeReader({
  writing: 'Glued',
  rows: [
    { code: 'gb', kind: 'Line' },
    { code: 'ml', kind: 'Line' },
    { code: 'vy', kind: 'Area' },
    { code: 'bo', kind: 'Point' },
  ],
  words: [
    { word: 's', action: 'Start' },
    { word: 'e', action: 'End' },
    { word: 'c', action: 'Close' },
    { word: 'b', action: 'ArcPoint' },
    { word: 'x', action: 'ArcStart' },
    { word: 'y', action: 'ArcEnd' },
  ],
});

interface Numbered extends CodedPoint {
  readonly n: number;
}
/** A survey along a staircase, so no three points are on one line. */
const survey = (codes: string, run?: number): Numbered[] => codes.split(',').map((code, i) => ({ n: i + 1, x: Math.ceil(i / 2) * 10, y: Math.floor(i / 2) * 10, code: code.trim(), ...(run === undefined ? {} : { run }) }));

const read = (points: readonly Numbered[]): { lines: string[]; problems: string[] } => {
  const { lines, problems } = codedSurvey(points, reader);
  return {
    lines: lines.map((line) => `${line.row.code} ${line.points.map((p) => p.n).join('-')}${line.closed ? ' closed' : ''}`),
    problems: problems.map(({ kind, point, fixes }) => `${kind} ${point.n}${fixes.map((fix) => ` ${fix.point.n}:${fix.code}`).join('')}`),
  };
};

describe('codedSurvey', () => {
  it('draws lines that are measured in turns, each by its own code', () => {
    expect(read(survey('gbs, mls, gb, bo, ml, gbe, mle'))).toEqual({ lines: ['gb 1-3-6', 'ml 2-5-7'], problems: [] });
  });

  it('closes a line to its first point, and an area always', () => {
    expect(read(survey('gbs, gb, gbc, gbs, gb, gbc, vys, vy, vye'))).toEqual({ lines: ['gb 1-2-3 closed', 'gb 4-5-6 closed', 'vy 7-8-9 closed'], problems: [] });
    expect(read(survey('gbs, gbc')).lines).toEqual(['gb 1-2']);
  });

  it('starts a line at a point that has none, also after an end', () => {
    expect(read(survey('gbs, gbe, gb, gb, gbe'))).toEqual({ lines: ['gb 1-2', 'gb 3-4-5'], problems: [] });
    // One by itself draws nothing, and is no problem.
    expect(read(survey('gb, bo'))).toEqual({ lines: [], problems: [] });
  });

  it('asks about a second start right after the first', () => {
    expect(read(survey('gbs, gbs, gb, gbe'))).toEqual({ lines: ['gb 2-3-4'], problems: ['startAgain 2 2:gb'] });
  });

  it('takes a later second start for a new line, whose end was forgotten', () => {
    expect(read(survey('gbs, gb, gbs, gbe'))).toEqual({ lines: ['gb 1-2', 'gb 3-4'], problems: ['startLater 3 2:gbe'] });
  });

  it('goes on from an end that has no line', () => {
    expect(read(survey('gbe, gb, gbe'))).toEqual({ lines: ['gb 1-2-3'], problems: ['endAlone 1 1:gbs'] });
    expect(read(survey('gbs, gbe, gbe'))).toEqual({ lines: ['gb 1-2'], problems: ['endAlone 3 3:gbs'] });
  });

  it('draws a line that is never ended', () => {
    expect(read(survey('gbs, gb, ml, ml, bo'))).toEqual({ lines: ['gb 1-2', 'ml 3-4'], problems: ['neverEnded 2 2:gbe', 'neverEnded 4 4:mle'] });
    expect(read(survey('gbs, bo'))).toEqual({ lines: [], problems: ['neverEnded 1'] });
  });

  it('names an unknown code with what the survey makes likely, and goes on past it', () => {
    expect(read(survey('gbs, gbb, hbs, piket, , gbe'))).toEqual({ lines: ['gb 1-2-6'], problems: ['arc 2', 'unknown 3 3:gbs', 'unknown 4'] });
  });

  it('keeps two surveys apart', () => {
    const second = survey('gb, gbe', 2).map((p) => ({ ...p, n: p.n + 10 }));
    expect(read([...survey('gbs, gb', 1), ...second])).toEqual({ lines: ['gb 11-12', 'gb 1-2'], problems: ['neverEnded 2 2:gbe'] });
  });
});

describe('arcs', () => {
  // On the circle of radius 5 around (100005, 200000): 180°, 90°, 0°, then on along a straight line.
  const at = (x: number, y: number, code: string): CodedPoint => ({ x: 100000 + x, y: 200000 + y, code });
  const arcsOf = (points: readonly CodedPoint[]): { bulges: number[]; problems: number } => {
    const { lines, problems } = codedSurvey(points, reader);
    return { bulges: lines.flatMap((line) => line.bulges), problems: problems.length };
  };
  const quarter = expect.closeTo(-Math.tan(Math.PI / 8), 6) as number;

  it('draws three arc points as one arc, through every one of them', () => {
    const points = [at(0, 0, 'gbsb'), at(5, 5, 'gbb'), at(10, 0, 'gbb'), at(20, 0, 'gbe')];
    expect(arcsOf(points)).toEqual({ bulges: [quarter, quarter, 0, 0], problems: 0 });
    const [line] = codedSurvey(points, reader).lines;
    const [a, b] = codedPolyline(line).vertices;
    const arc = arcOf({ a: [a[0], a[1]], b: [b[0], b[1]], bulge: a[2] })!;
    expect(arc.radius).toBeCloseTo(5, 6);
    expect(arc.center[0]).toBeCloseTo(100005, 6);
  });

  it('takes two arc points with the one before them, and six as two arcs', () => {
    expect(arcsOf([at(0, 0, 'gbs'), at(5, 5, 'gbb'), at(10, 0, 'gbbe')]).bulges).toEqual([quarter, quarter, 0]);
    const six = [at(0, 0, 'gbsb'), at(5, 5, 'gbb'), at(10, 0, 'gbb'), at(20, 0, 'gbb'), at(25, -5, 'gbb'), at(30, 0, 'gbbe')];
    expect(arcsOf(six)).toEqual({ bulges: [quarter, quarter, 0, expect.closeTo(Math.tan(Math.PI / 8), 6), expect.closeTo(Math.tan(Math.PI / 8), 6), 0], problems: 0 });
  });

  it('draws any other number straight, and says so', () => {
    expect(arcsOf([at(0, 0, 'gbs'), at(5, 5, 'gbb'), at(10, 0, 'gbe')])).toEqual({ bulges: [0, 0, 0], problems: 1 });
    expect(arcsOf([at(0, 0, 'gbsb'), at(5, 5, 'gbb'), at(10, 0, 'gbb'), at(20, 0, 'gbbe')])).toEqual({ bulges: [0, 0, 0, 0], problems: 1 });
    // Three on one line are a straight line, and no problem.
    expect(arcsOf([at(0, 0, 'gbsb'), at(5, 0, 'gbb'), at(10, 0, 'gbbe')])).toEqual({ bulges: [0, 0, 0], problems: 0 });
  });

  it('draws an arc between its start and its end', () => {
    expect(arcsOf([at(0, 0, 'gbsx'), at(5, 5, 'gb'), at(10, 0, 'gby'), at(20, 0, 'gbe')])).toEqual({ bulges: [quarter, quarter, 0, 0], problems: 0 });
    expect(arcsOf([at(0, 0, 'gbsx'), at(10, 0, 'gby'), at(20, 5, 'gbe')]).problems).toBe(1);
    expect(arcsOf([at(0, 0, 'gbs'), at(10, 0, 'gby'), at(20, 5, 'gbe')]).problems).toBe(1);
  });
});

describe('parallelLines', () => {
  const line = (code: string): CodedLine =>
    codedSurvey(
      [
        { x: 0, y: 0, code },
        { x: 10, y: 0, code: 'gb' },
        { x: 10, y: 10, code: 'gbe' },
      ],
      reader,
    ).lines[0];
  const corners = (code: string, perMetre = 1): unknown => parallelLines(line(code), perMetre).map(({ metres, polyline }) => [metres, polyline.vertices.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100])]);

  it('runs to the left for a minus and to the right otherwise, with mitred corners', () => {
    expect(corners('gbs -20')).toEqual([[-0.2, [[0, 0.2], [9.8, 0.2], [9.8, 10]]]]);
    expect(corners('gbs 20')).toEqual([[0.2, [[0, -0.2], [10.2, -0.2], [10.2, 10]]]]);
  });

  it('takes every number from the measured line, in the unit of the drawing', () => {
    expect(corners('gbs -12-30')).toEqual([
      [-0.12, [[0, 0.12], [9.88, 0.12], [9.88, 10]]],
      [-0.3, [[0, 0.3], [9.7, 0.3], [9.7, 10]]],
    ]);
    expect(corners('gbs 1', 100)).toEqual([[0.01, [[0, -1], [11, -1], [11, 10]]]]);
    expect(corners('gbs')).toEqual([]);
  });
});
