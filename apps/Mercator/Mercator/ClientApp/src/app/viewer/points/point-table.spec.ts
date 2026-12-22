import type { PointField } from '@mintplayer/mercator-formats';
import { describe, expect, it } from 'vitest';
import type { PointRow } from './point-rows';
import { PointTable, type PointQuery } from './point-table';

const row = (handle: string, number: string, more: Partial<PointRow> = {}): PointRow => ({ handle, cell: 0, owner: 'A', x: 0, y: 0, number, code: '', height: null, layer: '0', ...more });
const query = (more: Partial<PointQuery> = {}): PointQuery => ({ owner: 'A', text: '', twice: false, notFixed: false, sort: { column: 'number', descending: false }, ...more });

function tableOf(...rows: PointRow[]): PointTable {
  const table = new PointTable();
  table.apply(rows, []);
  return table;
}
const handles = (table: PointTable, more: Partial<PointQuery> = {}): string => table.rows(query(more)).map((found) => found.handle).join(' ');

describe('PointTable (surveying PRD D4)', () => {
  it('sorts numbers as they are counted, the points without one last, either way', () => {
    const table = tableOf(row('1', '10'), row('2', ''), row('3', '9'), row('4', 'P2'), row('5', 'P10'));
    expect(handles(table)).toBe('3 1 4 5 2');
    expect(handles(table, { sort: { column: 'number', descending: true } })).toBe('5 4 1 3 2');
  });

  it('sorts by height and code, equal ones by their number, those without one last', () => {
    const table = tableOf(row('1', '3', { height: 5, code: 'gb' }), row('2', '2', { height: 5 }), row('3', '1'), row('4', '4', { height: -1, code: 'as' }));
    expect(handles(table, { sort: { column: 'height', descending: false } })).toBe('4 2 1 3');
    expect(handles(table, { sort: { column: 'height', descending: true } })).toBe('1 2 4 3');
    expect(handles(table, { sort: { column: 'code', descending: false } })).toBe('4 1 3 2');
  });

  it('gives a sketch’s points in the order they were drawn, whatever order they came in', () => {
    const table = tableOf(row('1A', '1'), row('9', '2'), row('100', '3'), row('10', '4', { owner: 'B' }));
    expect(table.inOrder('A').map(({ handle }) => handle)).toEqual(['9', '1A', '100']);
  });

  it('finds a text in the number and the code, whatever its case', () => {
    const table = tableOf(row('1', '12', { code: 'Gbs' }), row('2', '21'), row('3', '3', { code: 'ml' }));
    expect(handles(table, { text: ' 2 ' })).toBe('1 2');
    expect(handles(table, { text: 'GB' })).toBe('1');
    expect(handles(table, { text: 'x' })).toBe('');
  });

  it('knows the numbers that are used twice in one sketch, and follows each change', () => {
    const table = tableOf(row('1', '7'), row('2', '7'), row('3', '8'), row('4', ''), row('5', ''), row('6', '8', { owner: 'B' }));
    expect(table.counts('A')).toMatchObject({ points: 5, twice: 2 });
    expect(handles(table, { twice: true })).toBe('1 2');
    table.apply([row('2', '8')], []);
    expect(handles(table, { twice: true })).toBe('2 3');
    table.apply([], ['3', 'FF']);
    expect(table.counts('A')).toMatchObject({ points: 4, twice: 0 });
    expect(table.get('3')).toBeUndefined();
  });

  it('lists only the points of the sketch that is asked for', () => {
    const table = tableOf(row('1', '1'), row('2', '2', { owner: 'B' }));
    expect(handles(table, { owner: 'B' })).toBe('2');
    table.clear();
    expect(table.counts('B')).toEqual({ points: 0, twice: 0, measured: 0, notFixed: 0, doubtful: 0, timed: 0 });
  });

  it('finds the points without a fixed solution, and sorts by the precision, those nobody knows last (D30)', () => {
    const quality = (fixed: boolean, horizontal: number) => ({ quality: { fixed, horizontal, vertical: null } });
    const table = tableOf(row('1', '1', quality(false, 0.01)), row('2', '2'), row('3', '3', quality(true, 0.03)), row('4', '4', quality(true, 0.02)));
    expect(table.counts('A')).toEqual({ points: 4, twice: 0, measured: 3, notFixed: 1, doubtful: 0, timed: 0 });
    expect(handles(table, { notFixed: true })).toBe('1');
    expect(handles(table, { sort: { column: 'quality', descending: false } })).toBe('4 3 1 2');
    expect(handles(table, { sort: { column: 'quality', descending: true } })).toBe('1 3 4 2');
  });

  it('counts the points with a mark, and lists only those when asked (survey upload PRD D11)', () => {
    const table = tableOf(row('1', '1', { doubts: ['station'] }), row('2', '2'), row('3', '3', { doubts: ['code', 'kind'] }), row('4', '4', { owner: 'B', doubts: ['kind'] }), row('5', '5', { doubts: [] }));
    expect(table.counts('A')).toMatchObject({ points: 4, doubtful: 2 });
    expect(handles(table, { doubtful: true })).toBe('1 3');
    expect(handles(table, { doubtful: true, text: '3' })).toBe('3');
    expect(handles(table)).toBe('1 2 3 5');
    // "Checked": the worker tells of the points without their marks.
    table.apply([row('1', '1'), row('3', '3')], []);
    expect(table.counts('A').doubtful).toBe(0);
    expect(handles(table, { doubtful: true })).toBe('');
  });

  it('sorts by when a point was measured and finds a text in its attributes, by its field data (field notes PRD D51)', () => {
    const field = (record: number, measured: number | null, value: string | number | null): PointField => ({
      record,
      attributes: [{ code: 'TREE', name: 'Kind', kind: 'text', value }],
      attributesByName: false,
      notes: [],
      measured: measured === null ? null : { local: measured, zone: -60 },
      gps: null,
      setOut: null,
      photographs: [],
    });
    const fields = new Map([
      [10, field(10, 300, 'Oak')],
      [20, field(20, 100, 'Beech')],
      [30, field(30, null, 2.5)],
    ]);
    const table = new PointTable((found) => (found.source === undefined ? undefined : fields.get(found.source.record)));
    const linked = (handle: string, record: number): PointRow => row(handle, handle, { source: { source: 'a'.repeat(32), record } });
    table.apply([linked('1', 10), linked('2', 20), linked('3', 30), row('4', '4')], []);
    expect(table.counts('A').timed).toBe(2);
    // Those without a time last, whichever way; among them, by their number the way it is sorted, as equal heights are.
    expect(handles(table, { sort: { column: 'measured', descending: false } })).toBe('2 1 3 4');
    expect(handles(table, { sort: { column: 'measured', descending: true } })).toBe('1 2 4 3');
    expect(handles(table, { text: 'oak' })).toBe('1');
    expect(handles(table, { text: '2.5' })).toBe('3');
  });
});
