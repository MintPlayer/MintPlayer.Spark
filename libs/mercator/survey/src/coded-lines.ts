import { angleOf, arcThrough, bulgeOf, normalizeAngle, offsetPolyline, sub, type Polyline, type PolylineVertex, type Vec2 } from '@mintplayer/mercator-core';
import type { CodeReader, CodeRow } from './survey-codes';

// The lines a survey's codes ask for, and what the codes leave open (docs/mercator_surveying_PRD.md D15, D18). The rules were
// measured on real lists against what Trimble and the offices drew from them (F2, F7):
//
// - every code has an open line of its own, so two lines can be measured in turns;
// - a point of a line code without an open line starts one, also right after an end;
// - a start while a line of that code is open begins a new one, and the old one ends where it was;
// - a line that is never ended is drawn all the same;
// - three arc points in a row are an arc, six are two, and two take the point before them.

/** A point of a survey. They are read in the order of measurement. */
export interface CodedPoint {
  readonly x: number;
  readonly y: number;
  readonly code: string;
  /** Which survey it belongs to: a line never goes from one into another. */
  readonly run?: number;
}

export interface CodedLine<P extends CodedPoint = CodedPoint, R extends CodeRow = CodeRow> {
  readonly row: R;
  /** At least two: a corner of the line each. */
  readonly points: readonly P[];
  /** Per point the bulge of the piece of line that starts there; 0 is straight. */
  readonly bulges: readonly number[];
  readonly closed: boolean;
  /** How far to its right a parallel line runs, in metres. */
  readonly parallels: readonly number[];
}

export type CodeProblemKind =
  /** A code the library doesn't hold. */
  | 'unknown'
  /** A second start right after the first: one line, or two? */
  | 'startAgain'
  /** A start in a line that goes on: its end was forgotten, and a new line starts. */
  | 'startLater'
  /** An end or a close without a line: the line starts there. */
  | 'endAlone'
  | 'neverEnded'
  /** Arc points that make no arc: they are joined by straight lines. */
  | 'arc';

/** A code to change, and what into. */
export interface CodeFix<P extends CodedPoint = CodedPoint> {
  readonly point: P;
  readonly code: string;
}

export interface CodeProblem<P extends CodedPoint = CodedPoint> {
  readonly kind: CodeProblemKind;
  readonly point: P;
  /** What would take the problem away, the likeliest first. Nothing is done with it until the surveyor says so. */
  readonly fixes: readonly CodeFix<P>[];
}

export interface CodedSurvey<P extends CodedPoint = CodedPoint, R extends CodeRow = CodeRow> {
  readonly lines: readonly CodedLine<P, R>[];
  /** In the order of their points. */
  readonly problems: readonly CodeProblem<P>[];
}

/** What an arc's word says at a corner: a point of it, or one of its ends. */
type ArcMark = 'point' | 'start' | 'end' | null;

interface OpenLine<P, R> {
  readonly row: R;
  readonly points: P[];
  readonly marks: ArcMark[];
  /** Whether a start began it. */
  readonly started: boolean;
  /** Its first point is a problem already. */
  readonly reported: boolean;
  readonly parallels: readonly number[];
}

/** The lines and the problems of a survey. A point without a code takes no part. */
export function codedSurvey<P extends CodedPoint, R extends CodeRow>(points: Iterable<P>, reader: CodeReader<R>): CodedSurvey<P, R> {
  const lines: CodedLine<P, R>[] = [];
  const problems: { at: number; problem: CodeProblem<P> }[] = [];
  const places = new Map<P, number>();
  const used = new Map<string, number>();
  const unknown: P[] = [];
  const open = new Map<string, OpenLine<P, R>>();

  const tell = (kind: CodeProblemKind, point: P, fixes: (CodeFix<P> | null)[] = []): void => {
    problems.push({ at: places.get(point)!, problem: { kind, point, fixes: fixes.filter((fix) => fix !== null) } });
  };
  const fix = (point: P, actions: Parameters<CodeReader<R>['withActions']>[1]): CodeFix<P> | null => {
    const code = reader.withActions(point.code, actions);
    return code === null ? null : { point, code };
  };
  /** The point's own actions with one more. */
  const withEnd = (point: P): CodeFix<P> | null => fix(point, [...reader.read(point.code).actions, 'End']);

  const finish = (line: OpenLine<P, R>, closed: boolean): void => {
    if (line.points.length < 2) return;
    const { bulges, wrong } = arcs(line.points, line.marks);
    for (const point of wrong) tell('arc', point);
    lines.push({ row: line.row, points: line.points, bulges, closed: closed && line.points.length > 2, parallels: line.parallels });
  };

  for (const point of points) {
    places.set(point, places.size);
    if (point.code.trim() === '') continue;
    const { row, actions, parallels } = reader.read(point.code);
    if (row === null) {
      unknown.push(point);
      continue;
    }
    const code = row.code.toLowerCase();
    used.set(code, (used.get(code) ?? 0) + 1);
    if (row.kind === 'Point') continue;

    const id = `${point.run ?? ''} ${code}`;
    let line = open.get(id);
    const starts = actions.includes('Start');
    const ends = actions.includes('End') || actions.includes('Close');
    if (starts && line !== undefined) {
      if (line.points.length > 1) tell('startLater', point, [withEnd(line.points.at(-1)!)]);
      else if (line.started) tell('startAgain', point, [fix(point, actions.filter((action) => action !== 'Start'))]);
      finish(line, row.kind === 'Area');
      line = undefined;
    }
    const alone = line === undefined && ends && !starts;
    if (alone) tell('endAlone', point, [fix(point, ['Start'])]);
    if (line === undefined) open.set(id, (line = { row, points: [], marks: [], started: starts, reported: alone, parallels }));
    line.points.push(point);
    line.marks.push(actions.includes('ArcPoint') ? 'point' : actions.includes('ArcStart') ? 'start' : actions.includes('ArcEnd') ? 'end' : null);
    if (ends && !alone) {
      finish(line, row.kind === 'Area' || actions.includes('Close'));
      open.delete(id);
    }
  }
  for (const line of open.values()) {
    // One point of a line code by itself draws nothing, and is seldom a mistake.
    const last = line.points.at(-1)!;
    if (!line.reported && (line.started || line.points.length > 1)) tell('neverEnded', last, line.points.length > 1 ? [withEnd(last)] : []);
    finish(line, line.row.kind === 'Area');
  }
  // Last, when it is known which codes the survey uses.
  const suggested = new Map<string, string[]>();
  for (const point of unknown) {
    let codes = suggested.get(point.code);
    if (codes === undefined) suggested.set(point.code, (codes = reader.suggest(point.code, used)));
    tell('unknown', point, codes.map((code) => ({ point, code })));
  }
  return { lines, problems: problems.sort((a, b) => a.at - b.at).map(({ problem }) => problem) };
}

/** The bulges of the line's pieces, and the first point of every row of arc points that makes no arc. */
function arcs<P extends CodedPoint>(points: readonly P[], marks: readonly ArcMark[]): { bulges: number[]; wrong: P[] } {
  const bulges = points.map(() => 0);
  const wrong: P[] = [];
  // Worked out from its first point: survey coordinates are too large to square.
  const arc = (first: number): void => {
    const [a, b, c] = points.slice(first, first + 3).map(({ x, y }): Vec2 => [x - points[first].x, y - points[first].y]);
    [bulges[first], bulges[first + 1]] = bulgesThrough(a, b, c);
  };
  for (let i = 0; i < marks.length; i++) {
    if (marks[i] === 'point') {
      let end = i;
      while (marks[end + 1] === 'point') end++;
      const count = end - i + 1;
      if (count === 3 || count === 6) for (let first = i; first < end; first += 3) arc(first);
      else if (count === 2 && i > 0) arc(i - 1);
      else wrong.push(points[i]);
      i = end;
    } else if (marks[i] === 'start') {
      const end = marks.indexOf('end', i);
      if (end === i + 2) arc(i);
      else wrong.push(points[i]);
      if (end !== -1) i = end;
    } else if (marks[i] === 'end') wrong.push(points[i]);
  }
  return { bulges, wrong };
}

/** The bulges from `a` to `b` and from `b` to `c` on the arc through the three; straight when they lie on one line. */
function bulgesThrough(a: Vec2, b: Vec2, c: Vec2): [number, number] {
  const through = arcThrough(a, b, c);
  if (through === null) return [0, 0];
  const [from, mid, to] = [a, b, c].map((point) => angleOf(sub(point, through.center)));
  const bulge = (start: number, end: number): number => bulgeOf(normalizeAngle(through.ccw ? end - start : start - end), through.ccw);
  return [bulge(from, mid), bulge(mid, to)];
}

/** The line as it is drawn. */
export const codedPolyline = ({ points, bulges, closed }: Pick<CodedLine, 'points' | 'bulges' | 'closed'>): Polyline => ({
  vertices: points.map(({ x, y }, i): PolylineVertex => [x, y, bulges[i]]),
  closed,
});

/** The parallel lines beside it, corners mitred; `perMetre` is how many drawing units a metre is. */
export function parallelLines(line: CodedLine, perMetre: number): { readonly metres: number; readonly polyline: Polyline }[] {
  const measured = codedPolyline(line);
  return line.parallels.flatMap((metres) => offsetPolyline(measured, -metres * perMetre, { join: 'sharp' }).map((polyline) => ({ metres, polyline })));
}
