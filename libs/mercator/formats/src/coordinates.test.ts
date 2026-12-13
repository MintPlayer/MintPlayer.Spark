import { describe, expect, it } from 'vitest';
import { detectListFormat, fieldsOf, isFixed, listFormatFor, readCoordinateList, withColumn, type ListFormat } from './coordinates';

// Coordinate lists in the shapes found in real surveys (docs/mercator_surveying_PRD.md F1, F4), with made-up points.

const list = (...lines: string[]): string => lines.join('\r\n');
const read = (text: string) => readCoordinateList(text, detectListFormat(text));
const short = (text: string) => read(text).points.map(({ number, x, y, z, code }) => [number, x, y, z, code]);

describe('detectListFormat', () => {
  it('reads the usual list: number, X, Y, Z, code, without a header', () => {
    const text = list('1,150000.123,170000.456,12.345,ml s', '2,150001.5,170001.25,12.4,ml', '3,150002,170002,12.5,');
    expect(detectListFormat(text)).toEqual({ separator: ',', decimal: '.', header: 0, columns: ['number', 'x', 'y', 'z', 'code'] });
    expect(short(text)).toEqual([
      ['1', 150000.123, 170000.456, 12.345, 'ml s'],
      ['2', 150001.5, 170001.25, 12.4, 'ml'],
      ['3', 150002, 170002, 12.5, ''],
    ]);
  });

  it("takes Pythagoras' header, whose first word starts with a colon", () => {
    const format = detectListFormat(list(':Nr,X,Y,Z,Commentaar', 'A1,150000.1,170000.2,5.5,gb'));
    expect(format).toMatchObject({ header: 1, columns: ['number', 'x', 'y', 'z', 'code'] });
  });

  it('puts N in Y and O in X, as the header says', () => {
    const text = list(':Puntnummer\tN\tO\tZ', '1\t170000.1\t150000.2\t5.5', '2\t170001.1\t150001.2\t5.6');
    expect(detectListFormat(text).columns).toEqual(['number', 'y', 'x', 'z']);
    expect(short(text)[0]).toEqual(['1', 150000.2, 170000.1, 5.5, '']);
  });

  it('reads a lone N before X and Y as the number', () => {
    expect(detectListFormat(list('N°;X;Y;Z', '1;1.5;2.5;3.5')).columns).toEqual(['number', 'x', 'y', 'z']);
    expect(detectListFormat(list('Nº;X;Y;Z', '1;1.5;2.5;3.5')).columns).toEqual(['number', 'x', 'y', 'z']);
  });

  it('reads French words with their accents and units', () => {
    expect(detectListFormat(list('Numéro;Est (m);Nord (m);Hauteur (m);Remarque', '1;1,5;2,5;3,5;mur')).columns).toEqual(['number', 'x', 'y', 'z', 'code']);
  });

  it('reads a decimal comma behind a semicolon, a tab or a space', () => {
    for (const separator of [';', '\t', ' '] as const) {
      const text = ['1', '100,25', '200,5', '7,125', 'gb'].join(separator);
      expect(detectListFormat(list(text, text))).toMatchObject({ separator, decimal: ',' });
      expect(short(text)).toEqual([['1', 100.25, 200.5, 7.125, 'gb']]);
    }
  });

  it('takes a space as separator when commas are decimals, also without a number', () => {
    const text = list('100,5 200,5 1,5', '101,5 201,5 1,6');
    expect(detectListFormat(text)).toEqual({ separator: ' ', decimal: ',', header: 0, columns: ['x', 'y', 'z'] });
  });

  it('keeps a code with a space whole, and the empty fields between tabs', () => {
    const text = list('1\t100.5\t200.5\t\tml s', '2\t101.5\t201.5\t\tml');
    expect(detectListFormat(text).separator).toBe('\t');
    expect(short(text)[0]).toEqual(['1', 100.5, 200.5, null, 'ml s']);
  });

  it('finds the codes behind the empty column the header gives them', () => {
    const text = list(':Puntnummer\tX\tY\tZ\tCommentaar', '1\t100.5\t200.5\t3.5\t\t\tgbs', '2\t101.5\t201.5\t3.5\t\t\tgb');
    expect(detectListFormat(text).columns).toEqual(['number', 'x', 'y', 'z', 'skip', 'skip', 'code']);
    expect(short(text)[0][4]).toBe('gbs');
  });

  it('takes whole numbers behind the coordinates as codes of numbered points, and not as the colours of a point cloud', () => {
    expect(detectListFormat(list('1,100.5,200.5,3.5,12', '2,101.5,201.5,3.5,14')).columns[4]).toBe('code');
    expect(detectListFormat(list('100.5 200.5 3.5 12 40 60', '101.5 201.5 3.5 14 41 61')).columns).toEqual(['x', 'y', 'z', 'skip', 'skip', 'skip']);
  });

  it('gives no X and Y for a list of angles and distances', () => {
    const text = list(':Puntnummer\tH\tV\tD', '1\t100.12345\t99.12345\t12.345');
    expect(detectListFormat(text).columns).toEqual(['number', 'skip', 'skip', 'skip']);
    expect(read(text)).toEqual({ points: [], bad: [] });
  });

  it('counts every line above the first point, and tells the columns from the one that names them', () => {
    const text = list('Job:test,Version:a', '', 'Name,East,North,Elevation', 'P1,1.5,2.5,3.5');
    expect(detectListFormat(text)).toMatchObject({ header: 3, columns: ['number', 'x', 'y', 'z'] });
  });

  it('is no header when the first point has a fault in it', () => {
    const text = list('1,1OO.5,200.5,3.5', '2,101.5,201.5,3.5', '3,102.5,202.5,3.5');
    expect(detectListFormat(text).header).toBe(0);
    expect(read(text).bad).toEqual([{ line: 1, text: '1,1OO.5,200.5,3.5', problem: 'x', value: '1OO.5' }]);
  });

  it('tells the columns anew for another separator', () => {
    const text = list('1;100,5;200,5', '2;101,5;201,5');
    expect(listFormatFor(text, ';', ',')).toEqual(detectListFormat(text));
    expect(listFormatFor(text, '\t', ',').columns).not.toContain('x');
  });

  it('answers for an empty text', () => {
    expect(read('')).toEqual({ points: [], bad: [] });
  });
});

describe('readCoordinateList', () => {
  const format: ListFormat = { separator: ',', decimal: '.', header: 0, columns: ['number', 'x', 'y', 'z', 'code'] };

  it('tells every line it cannot read, with the reason', () => {
    const text = list('1,1.5,2.5,3.5', '2,x,2.5,3.5', '3,1.5,,3.5', '4,1.5,2.5,3.5m', '5,1.5', '', '6,1.5,2.5,0');
    const { points, bad } = readCoordinateList(text, format);
    expect(points.map((p) => [p.line, p.number, p.z])).toEqual([[1, '1', 3.5], [7, '6', 0]]);
    expect(bad.map((b) => [b.line, b.problem, b.value])).toEqual([[2, 'x', 'x'], [3, 'y', ''], [4, 'z', '3.5m'], [5, 'short', '']]);
  });

  it('takes a corrected line in place of the own, and leaves out an emptied one', () => {
    const text = list('1,1.5,2.5', '2,x,2.5', '3,y,2.5');
    const { points, bad } = readCoordinateList(text, format, new Map([[2, '2,7.5,2.5'], [3, ' ']]));
    expect(points.map((p) => [p.line, p.x])).toEqual([[1, 1.5], [2, 7.5]]);
    expect(bad).toEqual([]);
  });

  it('skips a comment, but not a point whose number starts with a sign', () => {
    const { points, bad } = readCoordinateList(list('#made by hand', '#12,1.5,2.5', ':end'), format);
    expect(points.map((p) => p.number)).toEqual(['#12']);
    expect(bad).toEqual([]);
  });

  it('reads no point as thousands in a list with a decimal comma', () => {
    const { bad } = readCoordinateList('1;1.234,5;2,5', { ...format, separator: ';', decimal: ',' });
    expect(bad).toMatchObject([{ problem: 'x', value: '1.234,5' }]);
  });

  it('reads X and Z as the drawing x and y, as a facade asks', () => {
    const columns = withColumn(format.columns, 3, 'y');
    expect(columns).toEqual(['number', 'x', 'skip', 'y', 'code']);
    expect(readCoordinateList('1,1.5,2.5,3.5,gb', { ...format, columns }).points[0]).toMatchObject({ x: 1.5, y: 3.5, z: null, code: 'gb' });
  });

  it('reads the quality behind the code, where each field names itself', () => {
    const text = list('1,100.5,200.5,3.5,gb,HSDV:0.012,VSDV:0.020,STATUS:FIXED,SATS:18', '2,101.5,201.5,3.5,gb,HSDV:0.412,VSDV:0.620,STATUS:FLOAT,SATS:7');
    expect(detectListFormat(text).columns).toEqual(['number', 'x', 'y', 'z', 'code', 'horizontal', 'vertical', 'solution', 'skip']);
    expect(read(text).points.map((p) => p.quality)).toEqual([
      { fixed: true, horizontal: 0.012, vertical: 0.02 },
      { fixed: false, horizontal: 0.412, vertical: 0.62 },
    ]);
  });
});

describe('fieldsOf', () => {
  it('reads a field in quotes with the separator in it', () => {
    expect(fieldsOf('"1","a, ""b""",2.5', ',')).toEqual(['1', 'a, "b"', '2.5']);
  });

  it('takes a non-breaking space as white space', () => {
    expect(fieldsOf('1  2.5 3.5', ' ')).toEqual(['1', '2.5', '3.5']);
  });
});

describe('isFixed', () => {
  it.each([
    ['FIXED', true],
    ['STATUS:FIXED', true],
    ['RTK Fix', true],
    ['Float', false],
    ['DGPS', false],
    ['no fix', false],
    ['', null],
    ['4', null],
  ])('reads %j as %j', (text, fixed) => expect(isFixed(text)).toBe(fixed));
});
