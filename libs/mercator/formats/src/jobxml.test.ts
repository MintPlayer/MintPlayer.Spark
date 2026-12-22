// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { fieldTimeUtc, JOB_RECORD } from './job-field';
import { isJobXml, isJobXmlVersionOf, isNetworkBase, readJobXml, readJobXmlField } from './jobxml';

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
    const { points, records, references, without, projection } = readJobXml(text)!;
    expect(points.map((p) => [p.line, p.number, p.x, p.y, p.z, p.code, p.quality])).toEqual([
      [1, '1', 150000.5, 170000.25, null, 'ml & s', null],
      [2, '2', 150001.5, 170001.25, 12.5, 'ml e', null],
      [3, '3', 1.5, 2.5, 3.5, '', null],
    ]);
    // Each point's record, by which its field data is read (field notes PRD D42, D53).
    expect(records).toEqual([9, 10, 16]);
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

describe('isJobXmlVersionOf (field notes PRD D53)', () => {
  const one = { id: '00000009', name: '1' };
  const two = { id: '0000000a', name: '2' };

  it('takes the same job, and the job measured further, but not another job', () => {
    expect(isJobXmlVersionOf(job([one]), job([one]))).toBe(true);
    expect(isJobXmlVersionOf(job([one]), job([one, two]))).toBe(true);
    expect(isJobXmlVersionOf(job([one, two]), job([one]))).toBe(false);
    // The same ids at another time: another job.
    expect(isJobXmlVersionOf(job([one]), job([one]).replace('2026-01-02T10:00:00', '2026-01-03T10:00:00'))).toBe(false);
  });

  it('takes nothing for a job without records, or what is no JobXML', () => {
    expect(isJobXmlVersionOf(job([]), job([one]))).toBe(false);
    expect(isJobXmlVersionOf(job([one]), '<other/>')).toBe(false);
    expect(isJobXmlVersionOf(job([one]), job([one]).slice(0, 60))).toBe(false);
  });
});

describe('readJobXmlField (field notes PRD D53)', () => {
  const attribute = (name: string, type: string, value?: string, index?: string): string =>
    `<Attribute><Name>${name}</Name><Type>${type}</Type>${value === undefined ? '' : `<Value>${value}</Value>`}${index === undefined ? '' : `<ItemIndex>${index}</ItemIndex>`}</Attribute>`;
  const features = (code: string, ...attributes: string[]): string => `<Features><Feature Name="${code}">${attributes.join('')}</Feature></Features>`;

  const text = `<?xml version="1.0" encoding="UTF-8"?>
<JOBFile jobName="made-up" version="5.72">
  <Environment><TimeZone><ZoneName>Made up</ZoneName><HoursToUTC>-2</HoursToUTC></TimeZone></Environment>
  <FieldBook>
    <NoteRecord ID="00000001" TimeStamp="2026-01-02T09:00:00"><Notes><Note>A note of the job</Note></Notes></NoteRecord>
    <TimeZoneRecord ID="00000002" TimeStamp="2026-01-02T09:00:00"><ZoneName>Made up</ZoneName><HoursToUTC>-1</HoursToUTC></TimeZoneRecord>
    <StationRecord ID="00000003" TimeStamp="2026-01-02T09:30:00"><Notes><Note>A station note</Note></Notes></StationRecord>
    <PointRecord ID="0000000a" TimeStamp="2026-01-02T10:00:00">
      <Name>P1</Name>
      ${features('we', attribute('Depth', 'Numeric', '1.25'), attribute('Remark', 'Text', 'deep'), attribute('Kind', 'Menu', 'Open', '0'), attribute('Picture', 'Photo'))}
      <Notes><Note>First line&#13;&#10;second</Note><Note>Another</Note></Notes>
      <QualityControl1>
        <PDOP>1.5</PDOP><GDOP>2.5</GDOP><HDOP>0.75</HDOP><VDOP>1.25</VDOP><RMS>0.01</RMS><NumberOfSatellites>14</NumberOfSatellites>
        <StartTime><GPSWeek>2300</GPSWeek><Seconds>1000</Seconds></StartTime><EndTime><GPSWeek>2300</GPSWeek><Seconds>1005.5</Seconds></EndTime>
      </QualityControl1>
      <Stakeout>
        <GridDeltas><DeltaNorth>0.5</DeltaNorth><DeltaEast>-0.25</DeltaEast><DeltaElevation>0.125</DeltaElevation></GridDeltas>
        <LineDesign><Name>L1</Name><Station>12</Station><ElementLength>40</ElementLength></LineDesign>
        <LinearDeltas><DeltaOffset>-1.5</DeltaOffset><DeltaElevation>0.75</DeltaElevation></LinearDeltas>
      </Stakeout>
    </PointRecord>
    <PointRecord ID="0000000b" TimeStamp="2026-01-02T11:00:00"><Name>P1</Name></PointRecord>
    <MediaFileRecord ID="0000000c" TimeStamp="2026-01-02T11:00:00"><RecordID>0000000a</RecordID><FileName>made-up Files\\p1.jpg</FileName></MediaFileRecord>
  </FieldBook>
  <Reductions>
    <Point><ID>0000000b</ID><Name>P1</Name>${features('we', attribute('Depth', 'Numeric', '3'))}</Point>
  </Reductions>
</JOBFile>`;

  it('reads a point by the hexadecimal id of its record, with what was noted on it', () => {
    const field = readJobXmlField(text)!;
    expect([...field.points.keys()]).toEqual([10, 11]);
    const point = field.points.get(10)!;
    expect(point.attributes).toEqual([
      { code: 'we', name: 'Depth', kind: 'number', value: 1.25 },
      { code: 'we', name: 'Remark', kind: 'text', value: 'deep' },
      { code: 'we', name: 'Kind', kind: 'list', value: 'Open', item: 0 },
      { code: 'we', name: 'Picture', kind: 'photo', value: null },
    ]);
    expect(point.attributesByName).toBe(false);
    // A line a note, as a `.job`'s are read.
    expect(point.notes).toEqual(['First line', 'second', 'Another']);
    expect(point.photographs).toEqual(['p1.jpg']);
    expect(point.gps).toEqual({ pdop: 1.5, gdop: 2.5, hdop: 0.75, vdop: 1.25, rms: 0.01, satellites: 14, observed: 5.5 });
    expect(point.setOut).toEqual({ north: 0.5, east: -0.25, height: 0.125, line: { name: 'L1', station: 12, length: 40, sideways: -1.5, height: 0.75 } });
  });

  it('gives the time as local, with the zone of the last zone record before the point', () => {
    const { measured } = readJobXmlField(text)!.points.get(10)!;
    expect(measured).not.toBeNull();
    expect(measured!.zone).toBe(-60);
    expect(fieldTimeUtc(measured!)).toBe(Date.UTC(2026, 0, 2, 9, 0, 0));
    // Without a zone record the job's own zone counts.
    const without = text.replace(/<TimeZoneRecord[\s\S]*?<\/TimeZoneRecord>/u, '');
    expect(readJobXmlField(without)!.points.get(10)!.measured!.zone).toBe(-120);
  });

  it('hangs a note on its record, and a note record on the job', () => {
    const { notes } = readJobXmlField(text)!;
    expect(notes.get(JOB_RECORD)).toEqual(['A note of the job']);
    expect(notes.get(3)).toEqual(['A station note']);
    expect(notes.get(10)).toEqual(['First line', 'second', 'Another']);
  });

  it('leaves out the note the export writes among the job’s settings (D47)', () => {
    const settings = text.replace(
      '<NoteRecord ID="00000001"',
      '<UnitsRecord ID="00000000" TimeStamp="2026-01-02T09:00:00"/><NoteRecord ID="0000000f" TimeStamp="2026-01-02T09:00:00"><Notes><Note>Made by the export</Note></Notes></NoteRecord><NoteRecord ID="00000001"',
    );
    expect(readJobXmlField(settings)!.notes.get(JOB_RECORD)).toEqual(['A note of the job']);
  });

  it("gives a point without attributes those the reductions give it, and a point without GPS or set-out none", () => {
    const point = readJobXmlField(text)!.points.get(11)!;
    expect(point.attributes).toEqual([{ code: 'we', name: 'Depth', kind: 'number', value: 3 }]);
    expect(point.attributesByName).toBe(true);
    expect([point.gps, point.setOut, point.notes, point.photographs]).toEqual([null, null, [], []]);
  });

  it('leaves an attribute that was not filled in without a value, and refuses what is no JobXML', () => {
    // A list without an item has the index 65535 in the file, and -1 here.
    const none = text.replace('<ItemIndex>0</ItemIndex>', '<ItemIndex>65535</ItemIndex>');
    expect(readJobXmlField(none)!.points.get(10)!.attributes[2]).toMatchObject({ kind: 'list', item: -1 });
    const open = text.replace('<Value>1.25</Value>', '').replace('<Value>deep</Value>', '<Value></Value>');
    const [number, string] = readJobXmlField(open)!.points.get(10)!.attributes;
    expect([number.value, string.value]).toEqual([null, null]);
    expect(readJobXmlField('<?xml version="1.0"?><JOBFile><FieldBook>')).toBeNull();
    expect(readJobXmlField('<FeatureCodingDefinitions />')).toBeNull();
  });
});
