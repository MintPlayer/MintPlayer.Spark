import { describe, expect, it } from 'vitest';
import { buildJob, f64, pointRecord, type BuiltFrame } from './job-builder.testing';
import { isNewerJobVersion } from './job-versions';

// A job measured further is a newer version of its earlier file (docs/mercator_field_notes_PRD.md D42, S31). Made-up jobs.

const point = (seq: number, name: string): BuiltFrame[] => [
  pointRecord(seq, name, ['wall'], [0x46, 0x31, 0x27, 0, 0x03, 0, 4]),
  { type: 0x11, seq: seq + 1, body: [0, ...f64(1000 + seq), ...f64(2000), ...f64(10)] },
];
const state = (n: number): BuiltFrame => ({ type: 0x33, seq: 16, body: [0, n] });

describe('a newer version of a job', () => {
  const earlier = buildJob([state(1), ...point(100, 'P1'), ...point(110, 'P2')]);

  it('holds every record of the earlier file and adds its own; the state record may change', () => {
    expect(isNewerJobVersion(earlier, buildJob([state(2), ...point(100, 'P1'), ...point(110, 'P2'), ...point(120, 'P3')]))).toBe(true);
  });

  it('is not the same job again', () => {
    expect(isNewerJobVersion(earlier, earlier)).toBe(false);
  });

  it('is not a job in which an earlier record changed or is gone', () => {
    const moved: BuiltFrame = { type: 0x11, seq: 111, body: [0, ...f64(1111), ...f64(2000), ...f64(10)] };
    expect(isNewerJobVersion(earlier, buildJob([state(2), ...point(100, 'P1'), point(110, 'P2')[0], moved, ...point(120, 'P3')]))).toBe(false);
    expect(isNewerJobVersion(earlier, buildJob([state(2), ...point(100, 'P1'), ...point(120, 'P3')]))).toBe(false);
  });

  it('is not another job', () => {
    expect(isNewerJobVersion(earlier, buildJob([state(1), ...point(200, 'Q1'), ...point(210, 'Q2')]))).toBe(false);
  });

  it('is not a file that is no job', () => {
    expect(isNewerJobVersion(earlier, new Uint8Array([1, 2, 3]))).toBe(false);
  });
});
