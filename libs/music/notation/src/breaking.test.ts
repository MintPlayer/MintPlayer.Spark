import { breakLines, layoutSystems } from './breaking';
import type { Measurement } from './geometry';
import type { StaffInfo } from './score';

const bar = (width: number): Measurement => ({ width, startExtra: 30, above: [20], below: [20], words: [0] });
const bars = (count: number, width = 100) => Array.from({ length: count }, () => bar(width));
const staff: StaffInfo = { track: 't', staff: 0, place: 0, staves: 1, tab: null, isAlone: false, clef: 'treble', transpose: 0, name: 'T' };

it('keeps the old breaks while they still fit', () => {
  const before = breakLines(bars(40), { width: 600 });
  const changed = bars(40);
  changed[13] = bar(130);
  const after = breakLines(changed, { width: 600 }, before);
  const moved = after.filter((first) => !before.includes(first));
  expect(moved.length).toBeLessThanOrEqual(1);
  expect(after.slice(-3)).toEqual(before.slice(-3));
});

it('fills a line to the width, and leaves a short last line short', () => {
  const measurements = bars(11);
  const systems = layoutSystems(measurements, [staff], breakLines(measurements, { width: 600 }), { width: 600 });
  for (const system of systems.slice(0, -1)) expect(system.width).toBeCloseTo(600, 5);
  expect(systems.at(-1)!.width).toBeLessThan(400);
});

it('puts no more bars on a line than asked', () => {
  expect(breakLines(bars(6, 40), { width: 600, barsPerLine: 2 })).toEqual([0, 2, 4]);
  // Fewer when they don't fit.
  expect(breakLines(bars(3, 400), { width: 600, barsPerLine: 2 })).toEqual([0, 1, 2]);
});

it('starts the first line further to the right, for the names of the parts', () => {
  const options = { width: 600, indent: 150 };
  const measurements = bars(40);
  const starts = breakLines(measurements, options);
  const [line, next] = layoutSystems(measurements, [staff], starts, options);
  const [plain] = layoutSystems(measurements, [staff], breakLines(measurements, { width: 600 }), { width: 600 });
  expect(line.x).toBe(next.x + 150);
  expect(line.width).toBeCloseTo(600);
  expect(next.width).toBeCloseTo(600);
  expect(line.end).toBeLessThan(plain.end);
});
