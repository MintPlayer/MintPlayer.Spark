import { lengthScaleOf } from '@mintplayer/mercator-core';
import type { JobField, PointField } from '@mintplayer/mercator-formats';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SourceField } from './field-sources';
import type { PointRow } from './point-rows';
import { PointsHost, typedPointNumber, type PointsPage } from './points-host';

const row = (handle: string, number: string, more: Partial<PointRow> = {}): PointRow => ({ handle, cell: 0, owner: 'A', x: 1.5, y: 2, number, code: 'gb', height: 7.25, layer: '0', ...more });

function setup(selection: string[] = []) {
  const page = {
    send: vi.fn<PointsPage['send']>(),
    mayEdit: vi.fn<PointsPage['mayEdit']>(() => true),
    change: vi.fn<PointsPage['change']>(),
    show: vi.fn<PointsPage['show']>(),
    select: vi.fn<PointsPage['select']>(),
    selection: () => new Set(selection),
    // A drawing in metres, a user who reads millimetres.
    scale: () => lengthScaleOf('mm', 6),
    pointLabels: () => ({ number: 'n', height: 'h', code: 'c' }),
    fieldOf: vi.fn<PointsPage['fieldOf']>(async () => null),
  };
  return { page, host: new PointsHost(page), selection };
}
const points = (put: PointRow[], more: { removed?: string[]; reading?: { done: number; total: number } | null; failed?: boolean } = {}) => ({ type: 'points' as const, put, removed: [], reading: null, failed: false, ...more });

describe('typedPointNumber (surveying PRD D6)', () => {
  it.each([
    ['#123', '123'],
    [' # P12 ', 'P12'],
    ['#12a', '12a'],
    // AutoCAD's absolute coordinates.
    ['#3,4', null],
    ['#3<45', null],
    ['#', null],
    ['123', null],
    ['', null],
  ])('reads %j as %j', (text, number) => expect(typedPointNumber(text)).toBe(number));
});

describe('PointsHost (surveying PRD D4)', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('asks for the points once the drawing is open and the window too, and again for a drawing opened anew', () => {
    const { page, host } = setup();
    host.watch(true);
    expect(page.send).not.toHaveBeenCalled();
    host.opened();
    expect(page.send).toHaveBeenLastCalledWith({ type: 'watchPoints', on: true });
    host.receive(points([row('1', '1')]));
    host.opened();
    expect(host.table.get('1')).toBeUndefined();
    expect(page.send).toHaveBeenCalledTimes(2);
    host.watch(false);
    expect(page.send).toHaveBeenLastCalledWith({ type: 'watchPoints', on: false });
  });

  it('follows now and then while the points are read, and at once when they are', () => {
    const { host } = setup();
    const before = host.revision();
    host.receive(points([row('1', '1')], { reading: { done: 8, total: 20 } }));
    host.receive(points([row('2', '2')], { reading: { done: 16, total: 20 } }));
    expect(host.revision()).toBe(before);
    expect(host.reading()).toEqual({ done: 16, total: 20 });
    vi.runAllTimers();
    expect(host.revision()).toBe(before + 1);
    host.receive(points([row('3', '3')]));
    expect(host.revision()).toBe(before + 2);
    expect(host.reading()).toBeNull();
  });

  it('marks the selected points, and no other shapes', () => {
    const { host, selection } = setup(['1', 'LINE']);
    host.receive(points([row('1', '1'), row('2', '2')]));
    expect(host.selected()).toEqual([]);
    host.watch(true);
    expect(host.selected()).toEqual(['1']);
    selection.push('2');
    host.selectionChanged();
    expect(host.selected()).toEqual(['1', '2']);
  });

  it('finds a point by its number in the worker', async () => {
    const { page, host } = setup();
    const first = host.find('1');
    const second = host.find('2');
    expect(page.send.mock.calls.map(([request]) => request)).toEqual([{ type: 'findPoints', seq: 1, number: '1' }, { type: 'findPoints', seq: 2, number: '2' }]);
    host.receive({ type: 'pointsFound', seq: 2, points: [row('2', '2')] });
    host.receive({ type: 'pointsFound', seq: 1, points: [] });
    expect((await second).map((point) => point.handle)).toEqual(['2']);
    expect(await first).toEqual([]);
  });

  it('shows and takes heights in the user’s unit', () => {
    const { page, host } = setup();
    const point = row('1', '1');
    expect([host.text(point, 'height'), host.text(point, 'x')].map(parseFloat)).toEqual([7250, 1500]);
    expect(host.text(row('2', '', { height: null }), 'height')).toBe('');
    expect(host.change(point, 'height', '8000')).toBe(true);
    expect(page.change).toHaveBeenLastCalledWith(point, { key: 'pointHeight', value: 8 });
    expect(host.change(point, 'height', '')).toBe(true);
    expect(page.change).toHaveBeenLastCalledWith(point, { key: 'pointHeight', value: '' });
    page.change.mockClear();
    expect(host.change(point, 'height', 'high')).toBe(false);
    expect(page.change).not.toHaveBeenCalled();
  });

  it('keeps the list in its order for a change made in it, and sorts it for any other', () => {
    const { host } = setup();
    const point = row('1', '1');
    host.receive(points([point, row('2', '2')]));
    const before = host.order();
    host.change(point, 'number', '9');
    host.receive(points([row('1', '9')]));
    expect([host.order(), host.table.get('1')?.number]).toEqual([before, '9']);
    // Taken back with undo: no change of the list's own.
    host.receive(points([point]));
    expect(host.order()).toBe(before + 1);
    host.change(point, 'number', '9');
    host.receive(points([row('1', '9'), row('2', '3')]));
    expect(host.order()).toBe(before + 2);
  });

  describe('the marks (survey upload PRD D11)', () => {
    const labels = { number: 'n', height: 'h', code: 'c' };

    it('"Checked" takes the marks off the marked points among those given, as one change', () => {
      const { page, host } = setup();
      host.check([row('1', '1', { doubts: ['station'] }), row('2', '2'), row('3', '3', { doubts: ['kind', 'code'] })]);
      expect(page.send).toHaveBeenCalledOnce();
      expect(page.send).toHaveBeenCalledWith({ type: 'changeCodes', name: 'checkPoints', pointLabels: labels, changes: [{ handle: '1', doubts: [] }, { handle: '3', doubts: [] }] });
    });

    it('"Checked" does nothing without a marked point, or when no layer of them can be changed', () => {
      const { page, host } = setup();
      host.check([row('1', '1')]);
      page.mayEdit.mockReturnValue(false);
      host.check([row('2', '2', { doubts: ['kind'] })]);
      expect(page.send).not.toHaveBeenCalled();
    });

    it('a new code takes the doubt about the code away, in the same step, and the others stay', () => {
      const { page, host } = setup();
      host.change(row('1', '1', { doubts: ['station', 'code'] }), 'code', 'ml');
      expect(page.change).not.toHaveBeenCalled();
      expect(page.send).toHaveBeenCalledWith({ type: 'changeCodes', name: 'changeCode', pointLabels: labels, changes: [{ handle: '1', code: 'ml', doubts: ['station'] }] });
    });

    it('a code on a point without a doubt about it is an ordinary change', () => {
      const { page, host } = setup();
      host.change(row('1', '1', { doubts: ['station'] }), 'code', 'ml');
      host.change(row('2', '2', { doubts: ['code'] }), 'number', '9');
      expect(page.send).not.toHaveBeenCalled();
      expect(page.change.mock.calls.map(([, change]) => change)).toEqual([{ key: 'comment', value: 'ml' }, { key: 'pointNumber', value: '9' }]);
    });

    it('lists the marked points alone, once the notice sends the user here, and starts anew with a drawing', () => {
      const { page, host } = setup();
      host.countDoubts('A');
      expect(page.send).toHaveBeenLastCalledWith({ type: 'countDoubts', owner: 'A' });
      host.receive({ type: 'doubtsCounted', owner: 'A', count: 3 });
      expect(host.doubtNotice()).toBe(3);
      host.showDoubtful();
      expect([host.onlyDoubtful(), host.doubtNotice()]).toEqual([true, 0]);
      host.receive({ type: 'doubtsCounted', owner: 'A', count: 2 });
      host.opened();
      expect([host.onlyDoubtful(), host.doubtNotice()]).toEqual([false, 0]);
    });
  });

  it('reads each source its points name once, and shows when a point was measured and what it is marked with (field notes PRD D51)', async () => {
    const { page, host } = setup();
    const source = 'a'.repeat(32);
    const point: PointField = {
      record: 10,
      attributes: [],
      attributesByName: false,
      notes: ['Behind the fence'],
      measured: { local: (Date.UTC(2026, 2, 14, 10, 32, 5) - Date.UTC(1980, 0, 1)) / 1000, zone: -60 },
      gps: null,
      setOut: null,
      photographs: [],
    };
    const read: SourceField = { name: 'Street.job', field: { points: new Map([[10, point]]), notes: new Map(), unreadAttributes: 0 } satisfies JobField, photographs: new Map() };
    page.fieldOf.mockResolvedValue(read);
    host.opened();
    const linked = row('1', '1', { source: { source, record: 10 } });
    host.receive(points([linked, row('2', '2', { source: { source, record: 20 } }), row('3', '3')]));
    expect(page.fieldOf.mock.calls).toEqual([[source]]);
    // The read comes back later (the timers are fake here: their turn lets it through).
    await vi.advanceTimersByTimeAsync(0);
    expect(host.text(linked, 'measured')).toBe('2026-03-14 10:32:05');
    expect(host.marks(linked)).toEqual({ notes: true, photographs: false });
    expect(host.marks(row('3', '3'))).toEqual({ notes: false, photographs: false });
    // Told again of a point of the same source: it isn't read again, until a job is kept.
    host.receive(points([linked]));
    expect(page.fieldOf).toHaveBeenCalledTimes(1);
    host.refreshFields();
    expect(page.fieldOf).toHaveBeenCalledTimes(2);
  });

  it('changes the number and the code, and nothing when the text is the same', () => {
    const { page, host } = setup();
    const point = row('1', '1');
    host.change(point, 'number', ' 12 ');
    host.change(point, 'code', 'ml');
    host.change(point, 'code', 'gb');
    expect(page.change.mock.calls.map(([, change]) => change)).toEqual([{ key: 'pointNumber', value: '12' }, { key: 'comment', value: 'ml' }]);
  });
});
