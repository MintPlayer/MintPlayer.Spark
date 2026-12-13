import { describe, expect, it } from 'vitest';
import { AttributeEntity, BlockRecord, Insert, keptSurvey, PartEncoder, PointIndex, pointsAmong, setSurveyPoint, surveyOfCell, surveyToKeep, XYZ, type CellSurvey, type IndexedPoint, type Operation, type RecordObject, type SurveyPoint } from './index';

const space = Object.assign(new BlockRecord('*Model_Space'), { handle: 0x1f });
const block = Object.assign(new BlockRecord('SURVEYPOINT'), { handle: 0x30 });

const point = (handle: number, data: Partial<SurveyPoint>, at: readonly [number, number] = [0, 0]): Insert => {
  const insert = new Insert();
  insert.handle = handle;
  insert.owner = space;
  insert.block = block;
  insert.insertPoint = new XYZ(at[0], at[1], 0);
  setSurveyPoint(insert, { number: '', ...data }, { height: 1, layers: {} });
  return insert;
};
const recordsOf = (insert: Insert): [string, RecordObject][] => new PartEncoder().entity(insert, 1);
// As an imported point is stored: each attribute a record with a handle.
const withHandles = (insert: Insert, first: number): Insert => {
  insert.attributes.forEach((attribute, i) => {
    attribute.handle = first + i;
    attribute.owner = insert;
  });
  return insert;
};
const textOf = (...records: [string, RecordObject][]): string => records.map((record) => JSON.stringify(record)).join('\n') + '\n';
const putting = (insert: Insert): Operation[] => recordsOf(insert).map(([handle, record]) => ({ op: 'put', handle, record }));
const numbers = (index: PointIndex): string[] => index.all().map((p) => p.number);
const only = (points: readonly IndexedPoint[]): CellSurvey => ({ points, lines: [] });

describe('reading the points of a cell (D3)', () => {
  it('finds a point whose attributes are records of their own, and one that holds them itself', () => {
    const imported = withHandles(point(0x100, { number: '12', code: 'gb', height: 7.5 }, [10, 20]), 0x101);
    const drawn = point(0x200, { number: '13' }, [11, 21]);
    const tree = new Insert();
    tree.handle = 0x300;
    tree.owner = space;
    tree.block = block;
    const text = textOf(...recordsOf(imported), ['250', { $t: 'Line', owner: { $h: '1F' } }], ...recordsOf(drawn), ...recordsOf(tree));
    expect(recordsOf(imported)).toHaveLength(4);
    expect(surveyOfCell(text, '1F:r').points).toEqual([
      { handle: '100', owner: '1F', cell: '1F:r', x: 10, y: 20, number: '12', code: 'gb', height: 7.5, layer: '' },
      { handle: '200', owner: '1F', cell: '1F:r', x: 11, y: 21, number: '13', code: '', height: null, layer: '' },
    ]);
  });

  it('takes the height from the text of a point that lies at 0', () => {
    const flat = point(0x100, { number: '1', height: 4 });
    flat.insertPoint = new XYZ(0, 0, 0);
    expect(pointsAmong(recordsOf(flat), null)[0].height).toBe(4);
  });

  it('is not confused by a text that looks like a record', () => {
    const attribute = Object.assign(new AttributeEntity(), { tagName: 'Comment', value: '"$t":"Insert"' });
    const one = point(0x100, { number: '1' });
    one.attributes.push(attribute);
    expect(surveyOfCell(textOf(...recordsOf(one)), 'c').points[0].code).toBe('"$t":"Insert"');
  });
});

describe('the index (D3, D5)', () => {
  const loaded = (): PointIndex => {
    const index = new PointIndex();
    index.load('a', 1, only(pointsAmong([...recordsOf(point(0x100, { number: '1' })), ...recordsOf(point(0x102, { number: '3' }))], 'a')));
    index.load('b', 1, only(pointsAmong(recordsOf(point(0x101, { number: '2' })), 'b')));
    return index;
  };

  it('gives the points in the order they were drawn, whatever cell they are in, and finds one by its number', () => {
    const index = loaded();
    expect(index.size).toBe(3);
    expect(numbers(index)).toEqual(['1', '2', '3']);
    expect(index.byNumber('2').map((p) => [p.handle, p.cell])).toEqual([['101', 'b']]);
    expect(index.byNumber('9')).toEqual([]);
  });

  it('reads a cell again only at another version, and takes its points in place of the ones it held', () => {
    const index = loaded();
    expect(index.missing([['a', 1], ['b', 2], ['c', 1]])).toEqual(['b', 'c']);
    index.load('b', 2, only(pointsAmong(recordsOf(point(0x110, { number: '20' })), 'b')));
    expect(numbers(index)).toEqual(['1', '3', '20']);
    index.forget('a');
    expect(numbers(index)).toEqual(['20']);
  });

  it('follows an edit, its undo and its save without reading a cell', () => {
    const index = loaded();
    const changed = point(0x100, { number: '1A' }, [5, 5]);
    expect(index.note(putting(changed))).toBe(true);
    expect(index.byNumber('1')).toEqual([]);
    expect(index.byNumber('1A')[0]).toMatchObject({ x: 5, cell: 'a' });
    index.saved('a', 2);
    expect(index.missing([['a', 2]])).toEqual([]);
    expect(index.note([{ op: 'remove', handle: '100' }])).toBe(true);
    expect(numbers(index)).toEqual(['2', '3']);
    expect(index.note(putting(point(0x100, { number: '1' })))).toBe(true);
    expect(numbers(index)).toEqual(['1', '2', '3']);
    expect(index.note([{ op: 'put', handle: '500', record: { $t: 'Line' } }])).toBe(false);
  });

  it('keeps what the session changed when the cell that held it before is read later', () => {
    const index = new PointIndex();
    index.note(putting(point(0x100, { number: 'new' })));
    index.note([{ op: 'remove', handle: '102' }]);
    index.load('a', 1, only(pointsAmong([...recordsOf(point(0x100, { number: 'old' })), ...recordsOf(point(0x102, { number: '3' }))], 'a')));
    expect(numbers(index)).toEqual(['new']);
  });

  it('holds two points with one number, and lets go of one', () => {
    const index = loaded();
    index.note(putting(point(0x200, { number: '2' })));
    expect(index.byNumber('2').map((p) => p.handle)).toEqual(['101', '200']);
    index.note([{ op: 'remove', handle: '101' }]);
    expect(index.byNumber('2').map((p) => p.handle)).toEqual(['200']);
  });

  it('follows an imported point whose attributes are records of their own', () => {
    const index = new PointIndex();
    const imported = withHandles(point(0x100, { number: '12', code: 'gb' }), 0x101);
    index.note(putting(imported));
    // A grip moves the point: the command may put the INSERT alone.
    imported.insertPoint = new XYZ(9, 9, 0);
    index.note(putting(imported).filter((operation) => operation.op === 'put' && operation.handle === '100'));
    expect(index.byNumber('12')[0]).toMatchObject({ x: 9, code: 'gb' });
  });

  it('tells what changed since it was asked last', () => {
    const index = loaded();
    const numbersOf = ({ put }: { put: readonly { number: string }[] }) => put.map((p) => p.number).sort();
    expect(numbersOf(index.takeChanges())).toEqual(['1', '2', '3']);
    expect(index.takeChanges()).toEqual({ put: [], removed: [] });
    index.note([...putting(point(0x200, { number: '9' })), { op: 'remove', handle: '101' }]);
    const changes = index.takeChanges();
    expect([numbersOf(changes), changes.removed]).toEqual([['9'], ['101']]);
  });

  it('reads the points a browser kept as the cell has them', () => {
    const points = pointsAmong(recordsOf(point(0x100, { number: 'P09', code: 'gb', height: 12.5 }, [1.25, 2])), '17:a');
    expect(keptSurvey(surveyToKeep(only(points)), '17:a')).toEqual(only(points));
  });

  it('numbers the next point after the one drawn last, past the numbers that exist', () => {
    const index = loaded();
    expect(index.next()).toBe('4');
    index.note(putting(point(0x200, { number: '1' })));
    expect(index.next()).toBe('4');
    index.note(putting(point(0x201, { number: 'P09' })));
    index.note(putting(point(0x202, { number: '' })));
    expect(index.next()).toBe('P10');
    expect(new PointIndex().next()).toBe('1');
  });
});
