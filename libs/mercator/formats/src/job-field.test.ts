import { describe, expect, it } from 'vitest';
import { attributesFrame, buildJob, f64, noteFrame, pointRecord, text, type BuiltFrame } from './job-builder.testing';
import { fieldTimeUtc, JOB_RECORD, readAttributes, readField, type JobField } from './job-field';
import { readJobFrames } from './job-frames';
import { JobRecords } from './job-records';

// What the surveyor noted in the field (docs/mercator_field_notes_PRD.md F22 to F28, M1). The records are built from invented values; the
// proof against the archive's JobXML is a local script that prints counts only (§8).

const fieldOf = (frames: readonly BuiltFrame[]): JobField => {
  const read = readJobFrames(buildJob(frames));
  if (read.frames === undefined) throw new Error(read.refusal.reason);
  return readField(new JobRecords(read.frames));
};

const point = (seq: number, name: string, extra: Partial<BuiltFrame> = {}): BuiltFrame => ({ ...pointRecord(seq, name, ['tree'], [0x46, 0x31, 0x27, 0, 0x03, 0, 4]), ...extra });

describe('the attributes of a point (F22)', () => {
  it('reads a number, a text, a list item and a photograph under the names the record gives', () => {
    const field = fieldOf([
      point(100, 'P1'),
      attributesFrame(101, 100, [
        {
          code: 'tree',
          attributes: [
            { name: 'Diameter', number: 0.45 },
            { name: 'Kind', item: 2, text: 'Oak' },
            { name: 'Remark', text: 'leaning' },
            { name: 'Height', number: null },
            { name: 'Picture', photo: true },
          ],
        },
      ]),
    ]);
    expect(field.points.get(100)?.attributes).toEqual([
      { code: 'tree', name: 'Diameter', kind: 'number', value: 0.45 },
      { code: 'tree', name: 'Kind', kind: 'list', value: 'Oak', item: 2 },
      { code: 'tree', name: 'Remark', kind: 'text', value: 'leaning' },
      { code: 'tree', name: 'Height', kind: 'number', value: null },
      { code: 'tree', name: 'Picture', kind: 'photo', value: null },
    ]);
    expect(field.points.get(100)?.attributesByName).toBe(false);
  });

  it('keeps the codes apart when a point has two', () => {
    const field = fieldOf([
      point(100, 'P1'),
      attributesFrame(101, 100, [
        { code: 'tree', attributes: [{ name: 'Diameter', number: 0.3 }] },
        { code: 'lamp', attributes: [{ name: 'Diameter', number: 0.1 }] },
      ]),
    ]);
    expect(field.points.get(100)?.attributes.map(({ code, value }) => `${code} ${value}`)).toEqual(['tree 0.3', 'lamp 0.1']);
  });

  it('takes the last record of a point, as for every record', () => {
    const field = fieldOf([
      point(100, 'P1'),
      attributesFrame(101, 100, [{ code: 'tree', attributes: [{ name: 'Diameter', number: 0.3 }] }]),
      attributesFrame(102, 100, [{ code: 'tree', attributes: [{ name: 'Diameter', number: 0.4 }] }]),
    ]);
    expect(field.points.get(100)?.attributes[0].value).toBe(0.4);
  });

  it('gives a point without a record of its own the last one of any point with its name, earlier or later (D45)', () => {
    const field = fieldOf([
      point(100, 'P1'),
      point(110, 'P1'),
      attributesFrame(111, 110, [{ code: 'tree', attributes: [{ name: 'Diameter', number: 0.5 }] }]),
      point(120, 'P2'),
    ]);
    expect(field.points.get(100)).toMatchObject({ attributes: [{ name: 'Diameter', value: 0.5 }], attributesByName: true });
    expect(field.points.get(110)?.attributesByName).toBe(false);
    expect(field.points.get(120)?.attributes).toEqual([]);
  });

  it('reads a code without the 0 before it, which has a second text (S23)', () => {
    const field = fieldOf([point(100, 'P1'), { type: 0xd1, seq: 101, owner: 100, body: [0, 1, 0, 0, 0, ...text('42'), 0, ...text('x'), 0, 0, 0, 0, 0] }]);
    expect(field.unreadAttributes).toBe(0);
    expect(field.points.get(100)?.attributes).toEqual([]);
  });

  it('counts a record of another shape, and leaves its values out', () => {
    const field = fieldOf([point(100, 'P1'), { type: 0xd1, seq: 101, owner: 100, body: [0, 1, 0, 0, 0, 0, ...text('tree'), 0, 1, 0, 0, 0, 9, 0] }]);
    expect(field.unreadAttributes).toBe(1);
    expect(field.points.get(100)?.attributes).toEqual([]);
  });

  it('refuses a record that runs on past its values, rather than guessing', () => {
    const body = attributesFrame(1, 0, [{ code: 'tree', attributes: [{ name: 'Diameter', number: 0.3 }] }]).body;
    expect(readAttributes(Uint8Array.from(body))).not.toBeNull();
    expect(readAttributes(Uint8Array.from([...body, 0]))).toBeNull();
    expect(readAttributes(Uint8Array.from(body.slice(0, -3)))).toBeNull();
  });
});

describe('notes (F24, D47)', () => {
  it('puts a note on the record it hangs on, a line a note, as the JobXML gives them', () => {
    const field = fieldOf([point(100, 'P1'), noteFrame(101, 100, 'cracked\nkerb  \n\n'), { type: 0x1d, seq: 200, body: [0] }, noteFrame(201, 200, 'set up twice')]);
    expect(field.points.get(100)?.notes).toEqual(['cracked', 'kerb']);
    expect(field.notes.get(200)).toEqual(['set up twice']);
  });

  it("takes a point's newest note, which holds the whole of it, and each of the job's own", () => {
    const field = fieldOf([
      point(100, 'P1'),
      noteFrame(101, 100, 'kerb'),
      noteFrame(102, JOB_RECORD, 'rain after noon'),
      noteFrame(103, 100, 'cracked\nkerb'),
      noteFrame(104, JOB_RECORD, 'wind'),
    ]);
    expect(field.points.get(100)?.notes).toEqual(['cracked', 'kerb']);
    expect(field.notes.get(JOB_RECORD)).toEqual(['rain after noon', 'wind']);
  });

  it("keeps the job's own notes under the job (S24)", () => {
    const field = fieldOf([{ type: 0xd0, seq: 0, owner: 0, body: [0, 2, ...text('Made up street'), 0] }, point(100, 'P1'), noteFrame(101, JOB_RECORD, 'rain after noon')]);
    expect(field.notes.get(JOB_RECORD)).toEqual(['rain after noon']);
    expect(field.points.get(100)?.notes).toEqual([]);
  });

  it('reads a note beyond ASCII as UTF-8, and bytes that are no UTF-8 as Windows-1252 (S24)', () => {
    const field = fieldOf([point(100, 'P1'), { type: 0x01, seq: 101, owner: 100, body: [0x50, 0xc3, 0xab, 0] }, point(110, 'P2'), { type: 0x01, seq: 111, owner: 110, body: [0x50, 0xeb, 0] }]);
    expect(field.points.get(100)?.notes).toEqual(['Pë']);
    expect(field.points.get(110)?.notes).toEqual(['Pë']);
  });
});

describe('when a point was measured (F25, D46)', () => {
  it("is when its record was first stored, on the controller's clock with its zone", () => {
    const field = fieldOf([point(100, 'P1', { time: 1_400_000_000, zone: -120 }), point(100, 'P1', { time: 1_400_009_999, zone: -120 })]);
    const measured = field.points.get(100)?.measured;
    expect(measured).toEqual({ local: 1_400_000_000, zone: -120 });
    // Local is UTC+2: the moment is two hours earlier than the clock says.
    expect(fieldTimeUtc(measured!)).toBe(Date.UTC(1980, 0, 1) + (1_400_000_000 - 7200) * 1000);
  });
});

describe('GPS quality (F26, D48)', () => {
  it('reads the DOPs, the RMS, the satellites and how long the point was observed', () => {
    const dops = new Array<number>(174).fill(0);
    const put = (offset: number, bytes: readonly number[]): void => bytes.forEach((byte, i) => (dops[offset + i] = byte));
    put(30, f64(1.6));
    put(38, f64(1.9));
    put(46, f64(0.9));
    put(54, f64(1.3));
    put(94, f64(0.012));
    put(122, [0x10, 0x08]);
    put(124, f64(300_000));
    put(132, [0x10, 0x08]);
    put(134, f64(300_005));
    const satellites = new Array<number>(67).fill(0);
    satellites[1] = 21;
    const field = fieldOf([point(100, 'G1'), { type: 0x20, seq: 103, owner: 100, body: dops }, { type: 0x21, seq: 104, owner: 100, body: satellites }]);
    expect(field.points.get(100)?.gps).toEqual({ pdop: 1.6, gdop: 1.9, hdop: 0.9, vdop: 1.3, rms: 0.012, satellites: 21, observed: 5 });
  });

  it('has none on a point the total station measured', () => {
    expect(fieldOf([point(100, 'P1')]).points.get(100)?.gps).toBeNull();
  });
});

describe('setting out (F27, D49)', () => {
  it('reads how far off the point was, and on which line', () => {
    const line = [0, 0, 0, 0, 0, 0, ...text('Kerb A'), 0, ...f64(12.5), ...new Array<number>(50).fill(0), ...f64(40)];
    const field = fieldOf([
      point(100, 'S1'),
      { type: 0x1f, seq: 105, owner: 100, body: [0] },
      { type: 0x5e, seq: 106, owner: 105, body: [0, ...f64(0.012), ...f64(-0.004), ...f64(1e308)] },
      { type: 0x5f, seq: 107, owner: 105, body: [0, ...f64(1e308), ...f64(0.006), ...f64(0.002), ...f64(1e308)] },
      { type: 0x62, seq: 108, owner: 105, body: line },
    ]);
    expect(field.points.get(100)?.setOut).toEqual({
      north: 0.012,
      east: -0.004,
      height: null,
      line: { name: 'Kerb A', station: 12.5, length: 40, sideways: 0.006, height: 0.002 },
    });
  });
});

describe("a point's photographs (F28, S25)", () => {
  it('names the files of the photographs of a point, which name the point by its record', () => {
    const photo = [0, 100, 0, 0, 0, ...text('P1 0001.jpg'), 0];
    const field = fieldOf([point(100, 'P1'), point(110, 'P2'), { type: 0xab, seq: 120, owner: 0, body: [...photo, ...new Array<number>(41 - photo.length).fill(0)] }]);
    expect(field.points.get(100)?.photographs).toEqual(['P1 0001.jpg']);
    expect(field.points.get(110)?.photographs).toEqual([]);
  });
});
