import { describe, expect, it } from 'vitest';
import { openCloudFile, readCloudPiece } from './open';
import { memoryFile, pointsOf, problemOf, textFile } from './testing';

const open = async (text: string) => (await openCloudFile(memoryFile(textFile(text))))[0];
const read = (text: string) => pointsOf(textFile(text));

describe('openText', () => {
  it('reads places alone, in the steps that they are written in', async () => {
    const text = '104532.12 189000.5 7.25\n104533 189001 -7\n';
    const { kind, points, scale, offset, has, pieces } = await open(text);
    expect({ kind, points, scale, offset, has, pieces }).toEqual({
      kind: 'text',
      points: null,
      scale: [0.01, 0.01, 0.01],
      offset: [104532, 189001, 7],
      has: { brightness: false, kind: false, colors: false },
      pieces: 1,
    });
    expect(await read(text)).toEqual(['104532.120 189000.500 7.250   ', '104533.000 189001.000 -7.000   ']);
  });

  it('reads a PTS file: its count, then brightness and colour', async () => {
    const text = '2\r\n1.5 2.5 3.5 -2048 255 128 0\r\n1.6 2.6 3.6 2047 0 0 9\r\n';
    expect((await open(text)).points).toBe(2);
    expect(await read(text)).toEqual(['1.500 2.500 3.500 0  255,128,0', '1.600 2.600 3.600 65535  0,0,9']);
  });

  it('sees which columns are the colour', async () => {
    expect(await read('1.5 2.5 3.5 10 20 30\n')).toEqual(['1.500 2.500 3.500   10,20,30']);
    expect(await read('1.5 2.5 3.5 10 20 30 0.5\n')).toEqual(['1.500 2.500 3.500 32768  10,20,30']);
    // Directions of a surface, and no colours.
    expect(await read('1.5 2.5 3.5 0.6 0 -0.8\n')).toEqual(['1.500 2.500 3.500   ']);
  });

  it('goes by the names of the columns when they are there', async () => {
    expect(await read('//Y X Z Red Green Blue\n1 2 3.5 0.0 1.0 0.5\n')).toEqual(['2.000 1.000 3.500   0,255,128']);
  });

  it('takes any separator, and commas in the numbers', async () => {
    const same = ['1.500 2.250 -3.000   '];
    for (const line of ['1.5,2.25,-3', '1.5;2.25;-3', ' 1.5\t2.25\t-3 ', '1,5;2,25;-3', '1,5 2,25 -3', '1.5e0 225e-2 -0.3E1', '\uFEFF1.5 2.25 -3']) expect(await read(`${line}\n`), line).toEqual(same);
  });

  it('passes over lines that are no points', async () => {
    expect(await read('# made by hand\n1 2 3\n\nnothing\n4 5\n4 five 6\n7 8 9')).toEqual(['1.000 2.000 3.000   ', '7.000 8.000 9.000   ']);
  });

  it('reads every line once, in whichever piece it begins', async () => {
    // 5.4 MB: two pieces, with a line over the end of the first.
    const lines = Array.from({ length: 200_000 }, (_, i) => `${1000 + i * 0.25} ${(i % 1000) + 0.125} 12.345678\n`);
    const file = memoryFile(textFile(lines.join('')));
    const [part] = await openCloudFile(file);
    expect(part.pieces).toBe(2);
    let next = 0;
    for (let piece = 0; piece < 2; piece++) {
      const { count, x, y } = await readCloudPiece(file, part, piece);
      for (let i = 0; i < count; i++, next++)
        if (Math.abs(x[i] * part.scale[0] + part.offset[0] - 1000 - next * 0.25) > 1e-6 || Math.abs(y[i] * part.scale[1] + part.offset[1] - (next % 1000) - 0.125) > 1e-6) throw new Error(`Line ${next} is wrong.`);
    }
    expect(next).toBe(200_000);
  });

  it('counts the points that are too far away to keep', async () => {
    const near = '1.12345 2.12345 3.12345\n'.repeat(9000);
    const file = memoryFile(textFile(`${near}900000000 2 3\n${near}`));
    const [part] = await openCloudFile(file);
    const { count, lost } = await readCloudPiece(file, part, 0);
    expect([part.scale[0], count, lost]).toEqual([1e-5, 18_000, 1]);
  });

  it('says that something else is no list of points', async () => {
    expect(await problemOf(textFile('Dear reader,\nthere are 3 points here\nand 2 there.\n'))).toBe('kind');
    expect(await problemOf(Uint8Array.of(80, 75, 3, 4, 0, 0, 0, 0, 1))).toBe('kind');
    expect(await problemOf(new Uint8Array(0))).toBe('empty');
  });
});
