import { parseCoordinateList, toPointEntities } from './coordinates';

describe('parseCoordinateList', () => {
  it('reads comma-separated points with a header', () => {
    const result = parseCoordinateList('nr,x,y,z,code\n1,152345.678,171234.567,23.45,GR\n2,152350.000,171240.100,,PAAL\n');
    expect(result.delimiter).toBe(',');
    expect(result.decimal).toBe('.');
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([
      { number: '1', x: 152345.678, y: 171234.567, z: 23.45, code: 'GR', line: 2 },
      { number: '2', x: 152350, y: 171240.1, code: 'PAAL', line: 3 },
    ]);
  });

  it('reads semicolons with decimal commas, as Belgian locales write them', () => {
    const result = parseCoordinateList('101;152345,678;171234,567;23,45;GR\r\n102;152346,001;171235,002;23,50;GR');
    expect(result.delimiter).toBe(';');
    expect(result.decimal).toBe(',');
    expect(result.rows.map((r) => [r.number, r.x, r.y, r.z])).toEqual([
      ['101', 152345.678, 171234.567, 23.45],
      ['102', 152346.001, 171235.002, 23.5],
    ]);
  });

  it('reads tabs and runs of spaces, and skips blank lines and comments', () => {
    expect(parseCoordinateList('1\t10.5\t20.25\n').rows[0]).toMatchObject({ x: 10.5, y: 20.25 });
    const spaced = parseCoordinateList('# survey 2026\n\n  7   152000.10    171000.20   12.30  BOOM\n');
    expect(spaced.delimiter).toBe(' ');
    expect(spaced.rows).toEqual([{ number: '7', x: 152000.1, y: 171000.2, z: 12.3, code: 'BOOM', line: 3 }]);
  });

  it('takes the columns in any order', () => {
    const result = parseCoordinateList('GR,171234.5,152345.5,P1', { columns: ['code', 'y', 'x', 'number'] });
    expect(result.rows[0]).toEqual({ number: 'P1', x: 152345.5, y: 171234.5, code: 'GR', line: 1 });
  });

  it('reports rows it cannot read with their line instead of dropping them', () => {
    const result = parseCoordinateList('1,10,20\n2,abc,20\n3,10,20,high\n4,11,21');
    expect(result.rows.map((r) => r.number)).toEqual(['1', '4']);
    expect(result.errors).toEqual([
      { line: 2, message: 'No coordinates in "2,abc,20"' },
      { line: 3, message: 'The height in "3,10,20,high" is not a number' },
    ]);
  });
});

describe('toPointEntities', () => {
  it('makes survey points with their number, code and height', () => {
    const { rows } = parseCoordinateList('1,10,20,5,GR\n2,11,21');
    expect(toPointEntities(rows)).toEqual([
      { type: 'point', layer: 'PUNTEN', at: [10, 20, 5], number: '1', code: 'GR' },
      { type: 'point', layer: 'PUNTEN', at: [11, 21], number: '2' },
    ]);
  });
});
