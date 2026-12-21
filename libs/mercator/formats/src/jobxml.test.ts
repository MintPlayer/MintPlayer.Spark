// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isJobXml, isNetworkBase, readJobXml } from './jobxml';

// A JobXML of the shape Trimble writes (docs/mercator_surveying_PRD.md F6), with made-up points.

interface Made {
  readonly id: string;
  readonly name: string;
  readonly code?: string;
  readonly grid?: readonly [string, string, string];
  readonly method?: string;
  readonly survey?: string;
  readonly precision?: readonly [string, string];
}

const record = ({ id, name, method = 'DirectReading', survey = 'Fix', precision }: Made): string =>
  `<PointRecord ID="${id}" TimeStamp="2026-01-02T10:00:00"><Name>${name}</Name><Method>${method}</Method><SurveyMethod>${survey}</SurveyMethod>${
    precision === undefined ? '' : `<Precision><Horizontal>${precision[0]}</Horizontal><Vertical>${precision[1]}</Vertical></Precision>`
  }</PointRecord>`;
const reduced = ({ id, name, code = '', grid = ['1.5', '2.5', '3.5'], survey = 'Fix' }: Made): string =>
  `<Point><ID>${id}</ID><Name>${name}</Name><Code>${code}</Code><SurveyMethod>${survey}</SurveyMethod><Grid><North>${grid[1]}</North><East>${grid[0]}</East><Elevation>${grid[2]}</Elevation></Grid></Point>`;
const job = (points: readonly Made[], more = ''): string =>
  `<?xml version="1.0" encoding="UTF-8"?><JOBFile jobName="a" version="5.72"><FieldBook>${more}${points.map(record).join('')}</FieldBook><Reductions>${points.map(reduced).join('')}</Reductions></JOBFile>`;

describe('readJobXml', () => {
  it('takes the points from the reductions, in the order of their hexadecimal ids', () => {
    const text = job([
      { id: '0000000a', name: '2', code: 'ml e', grid: ['150001.5', '170001.25', '12.5'] },
      { id: '00000009', name: '1', code: 'ml &amp; s', grid: ['150000.5', '170000.25', ''] },
      { id: '00000010', name: '3' },
    ]);
    expect(isJobXml(text)).toBe(true);
    const { points, references, without, projection } = readJobXml(text)!;
    expect(points.map((p) => [p.line, p.number, p.x, p.y, p.z, p.code, p.quality])).toEqual([
      [1, '1', 150000.5, 170000.25, null, 'ml & s', null],
      [2, '2', 150001.5, 170001.25, 12.5, 'ml e', null],
      [3, '3', 1.5, 2.5, 3.5, '', null],
    ]);
    expect([references, without, projection]).toEqual([[], [], null]);
  });

  it('gives a receiver its points their quality, and not those of a total station', () => {
    const { points } = readJobXml(
      job([
        { id: '1', name: '1', method: 'GpsStaticObservation', survey: 'NetworkFix', precision: ['0.012', '0.02'] },
        { id: '2', name: '2', method: 'GpsStaticObservation', survey: 'NetworkFloat', precision: ['0.4', '0.6'] },
        { id: '3', name: '3' },
      ]),
    )!;
    expect(points.map((p) => p.quality)).toEqual([{ fixed: true, horizontal: 0.012, vertical: 0.02 }, { fixed: false, horizontal: 0.4, vertical: 0.6 }, null]);
  });

  it('knows that the job logged in to a correction service by its mount point, and names the network base by that and its name', () => {
    const bases = [{ id: '1', name: 'PRS1', method: 'FromBase', survey: 'KeyedIn' }, { id: '2', name: 'MYBASE', method: 'FromBase', survey: 'KeyedIn' }];
    const without = readJobXml(job(bases))!;
    const login = readJobXml(job(bases, '<NetworkRecord><MountPoint>X</MountPoint></NetworkRecord>'))!;
    expect([without.hasLogin, login.hasLogin]).toEqual([false, true]);
    expect(without.references.map((r) => isNetworkBase(without, r))).toEqual([false, false]);
    expect(login.references.map((r) => isNetworkBase(login, r))).toEqual([true, false]);
  });

  it("keeps the network's own position apart, and a point that was typed in not", () => {
    const { points, references } = readJobXml(
      job([
        { id: '1', name: 'RTCM1', method: 'FromBase', survey: 'KeyedIn' },
        { id: '2', name: '100', method: 'Coordinates', survey: 'KeyedIn' },
      ]),
    )!;
    expect([references.map((p) => p.number), points.map((p) => p.number)]).toEqual([['RTCM1'], ['100']]);
  });

  it('names the points without a position', () => {
    const { points, without } = readJobXml(job([{ id: '1', name: '1', grid: ['', '', ''] }, { id: '2', name: '2' }]))!;
    expect([without, points.length]).toEqual([['1'], 1]);
  });

  it('tells the projection of the last system the job was given', () => {
    const projection = (east: string, north: string) => `<ProjectionRecord ID="1"><Type>Lambert2Parallel</Type><FalseEasting>${east}</FalseEasting><FalseNorthing>${north}</FalseNorthing></ProjectionRecord>`;
    expect(readJobXml(job([], projection('', '') + projection('150000.013', '5400088.438')))!.projection).toEqual({ falseEasting: 150000.013, falseNorthing: 5400088.438 });
    expect(readJobXml(job([], projection('', '')))!.projection).toBeNull();
  });

  it('names the last code file the job was given, without its folder', () => {
    const given = (...files: string[]) => files.map((file) => `<FeatureCodingRecord><LibraryName>L</LibraryName><SourceFilename>${file}</SourceFilename></FeatureCodingRecord>`).join('');
    const read = (more: string) => readJobXml(job([{ id: '1', name: '1' }], more))!.codeFile;
    // A job starts without one.
    expect(read(given('', 'Old.fxl', 'C:\\ProgramData\\Office 2.fxl'))).toBe('Office 2.fxl');
    expect(read(given('Office.fxl', ''))).toBe('Office.fxl');
    expect([read(given('')), read('')]).toEqual([null, null]);
  });

  it('refuses a file that was cut off', () => {
    expect(readJobXml('<?xml version="1.0"?><JOBFile><FieldBook>')).toBeNull();
    expect(isJobXml('1,2.5,3.5')).toBe(false);
  });
});
