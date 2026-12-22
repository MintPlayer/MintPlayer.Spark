import { describe, expect, it } from 'vitest';
import { cameraDesignFrame, cameraFrame, panoramaFrame, photographFrame, scanFrame, type BuiltFrame } from './job-builder.testing';
import type { JobFrame } from './job-frames';
import { photographAxis, photographProjector, readPhotographs, type PhotoCamera, type ScanPhotograph } from './job-photographs';
import { JobRecords } from './job-records';
import { readScans } from './job-scans';

// docs/mercator_field_scans_PRD.md D31, F18: the photographs of the SX10's scans out of a `.job`, and where a scan's point falls in one of them. The
// records are built from invented values. The proof against the real jobs is a local script that prints counts only (M11).

const records = (frames: readonly BuiltFrame[]): JobRecords =>
  new JobRecords(frames.map(({ type, seq, body }, index): JobFrame => ({ type, seq, owner: 0, index, body: Uint8Array.from(body), time: 0, zone: 0 })));

/** A scan 400 with its panorama 500, stored first without the scan; the overview camera 600 of design 610, and the telescope camera 620. */
const job = (photographs: readonly BuiltFrame[]): BuiltFrame[] => [
  cameraDesignFrame(610),
  cameraFrame(600, 610, { distortion: [0.01, 0, 0], offset: [0.03, 0.07, -0.04], turn: [0, 0, 0.1] }),
  cameraDesignFrame(611, 'Camera: Primary', 0),
  cameraFrame(620, 611, { kind: 6 }),
  scanFrame(400, 34, 'SdeDatabase.rwi\\Station1 Scan1.rwcx', { kind: 3 }),
  panoramaFrame(500, 0, 3),
  panoramaFrame(510, 0, 1),
  ...photographs,
  panoramaFrame(500, 400, 3),
];

describe('the photographs of a job', () => {
  it('gives each scan its overview photographs, in the order they were taken, through the last version of their panorama', () => {
    const found = readPhotographs(
      records(
        job([
          photographFrame(700, 500, 600, 'OverviewCamera_00001.JPG', { turn: [0, 0, 0.5] }),
          photographFrame(701, 500, 600, 'OverviewCamera_00002.JPG', { upsideDown: true, turn: [0.1, 0.2, 0.3] }),
          // The telescope camera's photograph: no f-theta lens.
          photographFrame(702, 500, 620, 'IMG00001.JPG'),
          // A panorama that no scan names.
          photographFrame(703, 510, 600, 'OverviewCamera_00003.JPG'),
        ]),
      ),
    );
    const camera: PhotoCamera = { distortion: [0.01, 0, 0], decentering: [0, 0], main: { column: 1296, row: 972 }, focal: 2600, offset: [0.03, 0.07, -0.04], turn: [0, 0, 0.1] };
    expect([...found]).toEqual([
      [
        400,
        [
          { record: 700, file: 'OverviewCamera_00001.JPG', width: 2592, height: 1944, upsideDown: false, turn: [0, 0, 0.5], camera },
          { record: 701, file: 'OverviewCamera_00002.JPG', width: 2592, height: 1944, upsideDown: true, turn: [0.1, 0.2, 0.3], camera },
        ],
      ],
    ]);
    expect(readScans(records(job([photographFrame(700, 500, 600, 'a.JPG')]))).scans.map(({ photographs }) => photographs.map(({ file }) => file))).toEqual([['a.JPG']]);
  });

  it('leaves out a photograph whose record is cut short, whose camera is not there or whose size is none', () => {
    const cut = photographFrame(704, 500, 600, 'b.JPG');
    const found = readPhotographs(
      records(job([{ ...cut, body: cut.body.slice(0, -1) }, photographFrame(705, 500, 999, 'c.JPG'), photographFrame(706, 500, 600, 'd.JPG')])),
    );
    expect(found.get(400)!.map(({ file }) => file)).toEqual(['d.JPG']);
    expect(readScans(records(job([]))).scans[0].photographs).toEqual([]);
  });
});

/** An overview photograph of 2592 by 1944, of a camera without distortion that looks straight down, unless it is turned. */
const photograph = (more: Partial<ScanPhotograph> = {}, camera: Partial<PhotoCamera> = {}): ScanPhotograph => ({
  record: 1,
  file: 'a.JPG',
  width: 2592,
  height: 1944,
  upsideDown: false,
  turn: [0, 0, 0],
  camera: { distortion: [0, 0, 0], decentering: [0, 0], main: { column: 1296, row: 972 }, focal: 2600, offset: [0, 0, 0], turn: [0, 0, 0], ...camera },
  ...more,
});

describe('where a point falls in a photograph', () => {
  it('puts the point on the camera\'s axis on the main point, and one beside it as far out as its angle times the focal length', () => {
    const project = photographProjector(photograph());
    expect(project(0, 0, -3)).toEqual({ column: 1295.5, row: 971.5, off: 0 });
    // 0.1 rad towards the camera's x, which is the rows, and then towards its y, the columns.
    const row = project(Math.tan(0.1) * 3, 0, -3)!;
    expect([row.column, row.row, row.off]).toEqual([1295.5, expect.closeTo(971.5 + 260, 9), expect.closeTo(0.1, 12)]);
    expect(project(0, Math.tan(0.1) * 3, -3)!.column).toBeCloseTo(1295.5 + 260, 9);
    // Behind the camera, and outside the picture.
    expect([project(0, 0, 3), project(3, 0, -3)]).toEqual([null, null]);
  });

  it('takes the angle from t = t₀ (1 + k3 t₀²) back to t₀', () => {
    const k3 = 0.05;
    const t0 = 0.3;
    const t = t0 * (1 + k3 * t0 * t0);
    const pixel = photographProjector(photograph({}, { distortion: [k3, 0, 0] }))(Math.tan(t), 0, -1)!;
    expect(pixel.row).toBeCloseTo(971.5 + 2600 * t0, 6);
  });

  it('turns the picture over in face 2', () => {
    const project = photographProjector(photograph({ upsideDown: true }, { main: { column: 1300, row: 970 } }));
    expect(project(0, 0, -3)).toEqual({ column: 2591 - 1299.5, row: 1943 - 969.5, off: 0 });
    expect(project(Math.tan(0.1) * 3, 0, -3)!.row).toBeCloseTo(1943 - 969.5 - 260, 9);
  });

  it('turns the camera, then the telescope, and moves the camera\'s place with the telescope', () => {
    // A quarter turn about the east: the axis, down, comes to the north.
    const telescope = [Math.PI / 2, 0, 0] as const;
    const rounded = (vector: readonly number[]): number[] => vector.map((value) => Math.round(value * 1e12) / 1e12 + 0);
    expect(rounded(photographAxis(photograph({ turn: telescope })))).toEqual([0, 1, 0]);
    // The camera turned by a quarter about the north first: down comes to the west, and stays there under the telescope's turn about the east.
    expect(rounded(photographAxis(photograph({ turn: telescope }, { turn: [0, Math.PI / 2, 0] })))).toEqual([-1, 0, 0]);
    // The camera 0.1 m east of the axis: a point 2 m north of the axis is off its axis, and one 2 m north of the camera is on it.
    const project = photographProjector(photograph({ turn: telescope }, { offset: [0.1, 0, 0] }));
    expect(project(0, 2, 0)!.off).toBeCloseTo(Math.atan(0.1 / 2), 12);
    expect(project(0.1, 2, 0)).toEqual({ column: 1295.5, row: 971.5, off: 0 });
  });
});
