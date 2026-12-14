import { describe, expect, it } from 'vitest';
import {
  BlockRecord,
  codeMark,
  Insert,
  keptSurvey,
  leaveSurvey,
  lineMarkOf,
  LwPolyline,
  LwPolylineVertex,
  HandleSeed,
  numberParts,
  PartEncoder,
  Polyline3D,
  polyline3D,
  pointMarksOf,
  PointIndex,
  readKeyValues,
  setLineMark,
  setPointMarks,
  setPointQuality,
  SURVEY_APP,
  surveyCodesCommand,
  surveyCodesOf,
  surveyOfCell,
  surveyToKeep,
  withSurveyCodes,
  XY,
  type ExtendedDataRecord,
  type Operation,
  type RecordObject,
  type SurveyCodes,
} from './index';
import { AppId, ExtendedData } from './generated/cadobject';
import { XYZ } from './generated/math/points';

const space = Object.assign(new BlockRecord('*Model_Space'), { handle: 0x1f });

/** A line with a link at its first vertex, as libs/mercator/snap's nodes.ts writes it, and a junction at its second. */
function codedLine(handle: number): LwPolyline {
  const line = new LwPolyline();
  line.handle = handle;
  line.owner = space;
  line.isClosed = true;
  line.vertices = [[1, 2], [3, 0], [5, 5]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
  line.vertices[0].bulge = 0.5;
  const links: ExtendedDataRecord[] = [
    { tag: 'ExtendedDataInteger16', value: 0 },
    { tag: 'ExtendedDataHandle', handle: 0x2a },
    { tag: 'ExtendedDataCoordinate', value: new XYZ(1, 2, 0) },
    { tag: 'ExtendedDataInteger16', value: 1 },
    { tag: 'ExtendedDataString', value: 'J2B' },
    { tag: 'ExtendedDataCoordinate', value: new XYZ(3, 0, 0) },
  ];
  line.extendedData = [new ExtendedData(new AppId('MERCATOR'), links)];
  setLineMark(line, { code: 'gb', form: '3c', beside: null });
  return line;
}
const recordsOf = (line: LwPolyline): [string, RecordObject][] => new PartEncoder().entity(line, 1);
const textOf = (...records: [string, RecordObject][]): string => records.map((record) => JSON.stringify(record)).join('\n') + '\n';
const EXPECTED = { handle: '100', owner: '1F', cell: 'a', layer: '', code: 'gb', form: '3c', beside: null, closed: true, vertices: [[1, 2, 0.5], [3, 0, 0], [5, 5, 0]], heights: [0, 0, 0], solid: false, links: [['2A', 1, 2], null, null] };

/** The same line as a 3D polyline: its corners are records of their own, with handles from 0x300 on. */
function solidLine(handle: number, heights: readonly number[]): Polyline3D {
  const line = polyline3D(
    [[1, 2], [3, 0], [5, 5]].map(([x, y], i) => new XYZ(x, y, heights[i])),
    true,
  );
  line.handle = handle;
  line.owner = space;
  line.extendedData = [new ExtendedData(new AppId('MERCATOR'), [{ tag: 'ExtendedDataInteger16', value: 0 }, { tag: 'ExtendedDataHandle', handle: 0x2a }, { tag: 'ExtendedDataCoordinate', value: new XYZ(1, 2, 0) }])];
  setLineMark(line, { code: 'gb', form: '3c', beside: null });
  numberParts(line, new HandleSeed(0x300));
  return line;
}
const solidRecords = (line: Polyline3D): [string, RecordObject][] => new PartEncoder().entity(line, 1);

describe('a line drawn from codes', () => {
  it('says from which code, and beside which line', () => {
    const line = codedLine(0x100);
    expect(lineMarkOf(line)).toEqual({ code: 'gb', form: '3c', beside: null });
    setLineMark(line, { code: 'gb', form: '2', beside: { metres: -0.2, line: '100' } });
    expect(lineMarkOf(line)).toEqual({ code: 'gb', form: '2', beside: { metres: -0.2, line: '100' } });
    expect(lineMarkOf(new LwPolyline())).toBeNull();
  });

  it('is read from a cell with its points, and is in what is kept of it', () => {
    const plain = new LwPolyline();
    plain.handle = 0x200;
    plain.owner = space;
    const survey = surveyOfCell(textOf(...recordsOf(codedLine(0x100)), ...recordsOf(plain)), 'a');
    expect(survey).toEqual({ points: [], lines: [EXPECTED] });
    expect(keptSurvey(surveyToKeep(survey), 'a')).toEqual(survey);
  });

  it('is followed by the index through an edit, an erase and its undo', () => {
    const index = new PointIndex();
    index.load('a', 1, surveyOfCell(textOf(...recordsOf(codedLine(0x100))), 'a'));
    const putting = (line: LwPolyline): Operation[] => recordsOf(line).map(([handle, record]) => ({ op: 'put', handle, record }));
    const moved = codedLine(0x100);
    moved.vertices[2].location = new XY(6, 6);
    index.note([...putting(moved), ...putting(codedLine(0x101))]);
    expect(index.lines.all().map((line) => [line.handle, line.cell, line.vertices[2][0]])).toEqual([['100', 'a', 6], ['101', null, 5]]);
    index.note([{ op: 'remove', handle: '100' }]);
    expect(index.lines.get('100')).toBeUndefined();
    // What the cell says of it is older than the edits.
    index.load('a', 2, surveyOfCell(textOf(...recordsOf(codedLine(0x100))), 'a'));
    expect(index.lines.all().map((line) => line.handle)).toEqual(['101']);
    // A line that lost its mark (exploded, or joined by another program) is an ordinary one.
    const plain = codedLine(0x101);
    plain.extendedData = null;
    index.note(putting(plain));
    expect(index.lines.all()).toEqual([]);
  });
});

describe('a line drawn from codes that is a 3D polyline (D32)', () => {
  it('is read from a cell with its corners, and keeps the heights of them', () => {
    const survey = surveyOfCell(textOf(...solidRecords(solidLine(0x100, [1, 2, 3]))), 'a');
    expect(survey.lines).toEqual([{ ...EXPECTED, vertices: [[1, 2, 0], [3, 0, 0], [5, 5, 0]], heights: [1, 2, 3], solid: true }]);
    expect(keptSurvey(surveyToKeep(survey), 'a')).toEqual(survey);
    // What an older version kept has no heights: a flat line at 0.
    const old = JSON.parse(surveyToKeep(survey)) as { lines: Record<string, unknown>[] };
    for (const line of old.lines) {
      delete line['heights'];
      delete line['solid'];
    }
    expect(keptSurvey(JSON.stringify(old), 'a').lines[0]).toMatchObject({ heights: [0, 0, 0], solid: false });
  });

  it('is no coded line when a corner is missing, and a flat line has its elevation for every corner', () => {
    const all = solidRecords(solidLine(0x100, [1, 2, 3]));
    const last = all.filter(([, record]) => record.$t === 'Vertex3D').at(-1)![0];
    const records = all.filter(([handle]) => handle !== last);
    expect(surveyOfCell(textOf(...records), 'a').lines).toEqual([]);
    const flat = codedLine(0x101);
    flat.elevation = 7;
    expect(surveyOfCell(textOf(...recordsOf(flat)), 'a').lines[0]).toMatchObject({ heights: [7, 7, 7], solid: false });
  });

  it('is followed by the index when a flat line becomes 3D under its handle, and when that is undone', () => {
    const index = new PointIndex();
    index.load('a', 1, surveyOfCell(textOf(...recordsOf(codedLine(0x100))), 'a'));
    const putting = (records: [string, RecordObject][]): Operation[] => records.map(([handle, record]) => ({ op: 'put', handle, record }));
    const was = recordsOf(codedLine(0x100));
    const now = solidRecords(solidLine(0x100, [1, 2, 3]));
    index.note([...putting(now), ...was.slice(1).map(([handle]): Operation => ({ op: 'remove', handle }))]);
    expect(index.lines.get('100')).toMatchObject({ solid: true, heights: [1, 2, 3], handle: '100' });
    // Undone: the flat records are back, and the corners are gone.
    index.note([...putting(was), ...now.slice(1).map(([handle]): Operation => ({ op: 'remove', handle }))]);
    expect(index.lines.get('100')).toMatchObject({ solid: false, heights: [0, 0, 0] });
    expect(index.lines.get('100')?.vertices).toHaveLength(3);
  });
});

describe('what a point remembers', () => {
  it('holds its marks beside its quality, and each is set apart', () => {
    const insert = new Insert();
    setPointQuality(insert, { fixed: true, horizontal: 0.01, vertical: null });
    setPointMarks(insert, { run: 2, drawn: 'gbs' });
    setPointMarks(insert, { checked: 'gbs' });
    expect(pointMarksOf(readKeyValues(insert, SURVEY_APP))).toEqual({ run: 2, drawn: 'gbs', checked: 'gbs' });
    setPointQuality(insert, null);
    setPointMarks(insert, { drawn: null });
    expect([...readKeyValues(insert, SURVEY_APP).keys()].sort()).toEqual(['checked', 'run']);
    expect(pointMarksOf(new Map())).toEqual({});
  });

  it('is gone from a copy, as a line’s code is, but not how well it was measured', () => {
    const insert = new Insert();
    setPointQuality(insert, { fixed: true, horizontal: null, vertical: null });
    setPointMarks(insert, { run: 2, drawn: 'gbs', checked: 'gbs' });
    leaveSurvey(insert);
    expect([...readKeyValues(insert, SURVEY_APP)]).toEqual([['fixed', true]]);
    const line = codedLine(0x100);
    leaveSurvey(line);
    expect(lineMarkOf(line)).toBeNull();
    expect(line.extendedData).toHaveLength(1);
  });

  it('takes as much of a code as a string of extended data holds', () => {
    expect(codeMark('gbs')).toBe('gbs');
    expect(codeMark('')).toBe('');
    expect(codeMark('é'.repeat(300))).toBe('é'.repeat(127));
  });
});

describe('the codes a drawing keeps (D16)', () => {
  const codes: SurveyCodes = {
    library: 'codelibraries/1',
    name: 'Ons bureau',
    writing: 'Glued',
    rows: [{ code: 'gb', kind: 'Line', name: 'gebouw met een lange naam é', layer: 'GEBOUW, muren' } as SurveyCodes['rows'][number], ...Array.from({ length: 40 }, (_, i) => ({ code: `c${i}`, kind: 'Point' as const }))],
    words: [{ word: 's', action: 'Start' }],
    runs: [1, null],
  };
  const root: [string, RecordObject] = ['50', { $t: 'CadDictionary', $h: '50' }];
  const after = (command: { operations: readonly Operation[] }, before: ReadonlyMap<string, RecordObject> = new Map([root])): Map<string, RecordObject> => {
    const records = new Map(before);
    for (const operation of command.operations) if (operation.op === 'put') records.set(operation.handle, operation.record);
    return records;
  };

  it('are read back as they were written, in pieces without a space at their ends', () => {
    const records = after(surveyCodesCommand('x', new Map([root]), root, () => 0x60, [codes])!);
    expect(surveyCodesOf(records, '50')).toEqual([codes]);
    const entries = records.get('60')!['entries'] as { code: number; value: { $o: { value: string } } }[];
    expect(entries.length).toBeGreaterThan(1);
    for (const { value } of entries) expect(value.$o.value).not.toMatch(/\s/u);
  });

  it('are changed in their place, and not at all when they are the same', () => {
    const records = after(surveyCodesCommand('x', new Map([root]), root, () => 0x60, [codes])!);
    const held: [string, RecordObject] = ['50', records.get('50')!];
    expect(surveyCodesCommand('x', records, held, () => 0x61, [codes])).toBeNull();
    const changed = surveyCodesCommand('x', records, held, () => 0x61, [{ ...codes, name: 'Ander' }])!;
    expect(changed.operations.map((operation) => operation.op === 'put' && operation.handle)).toEqual(['60']);
    expect(surveyCodesOf(after(changed, records), '50')[0].name).toBe('Ander');
  });

  it('give each survey its own: one that is drawn with others leaves the ones it had', () => {
    const other: SurveyCodes = { ...codes, name: 'Ander', runs: [2] };
    expect(withSurveyCodes([codes], other).map(({ name, runs }) => [name, runs])).toEqual([['Ons bureau', [1, null]], ['Ander', [2]]]);
    expect(withSurveyCodes([codes], { ...other, runs: [2, 1] }).map(({ name, runs }) => [name, runs])).toEqual([['Ons bureau', [null]], ['Ander', [2, 1]]]);
    expect(withSurveyCodes([codes], { ...other, runs: [null, 1] })).toHaveLength(1);
  });

  it('are none when the record is another program’s', () => {
    expect(surveyCodesOf(new Map([root]), '50')).toEqual([]);
    const broken = after(surveyCodesCommand('x', new Map([root]), root, () => 0x60, [{ ...codes, writing: 'Other' as 'Glued' }, codes])!);
    expect(surveyCodesOf(broken, '50')).toEqual([codes]);
  });
});
