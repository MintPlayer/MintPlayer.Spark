import { describe, expect, it } from 'vitest';
import { e57File, fixture, memoryFile, packedBits, pointsOf, problemOf } from '../testing';
import { openE57 } from './e57';
import { readXml } from './xml';

const PLACE = (['X', 'Y', 'Z'] as const).map((axis) => `<cartesian${axis} type="ScaledInteger" minimum="-1000" maximum="500000" scale="0.001" offset="10"/>`).join('');
/** 19 bits hold 0 to 501,000. */
const place = (metres: readonly number[]): Uint8Array => packedBits(metres.map((value) => Math.round((value - 10) * 1000) + 1000), 19);

describe('openE57', () => {
  it('gives each scan as a part of its own', async () => {
    const parts = await openE57(memoryFile(fixture('two-scans.e57')));
    expect(parts.map(({ kind, points, pieces, has }) => ({ kind, points, pieces, has }))).toEqual([
      { kind: 'e57', points: 2, pieces: 1, has: { brightness: true, kind: false, colors: true } },
      { kind: 'e57', points: 4, pieces: 1, has: { brightness: true, kind: false, colors: true } },
    ]);
    expect(await pointsOf(fixture('two-scans.e57'))).toMatchSnapshot();
  });

  it('reads whole numbers of any number of bits, over the ends of packets', async () => {
    const some = Array.from({ length: 1000 }, (_, i) => i);
    const [xs, ys, zs] = [some.map((i) => 10 + i / 10), some.map((i) => 400 - i / 8), some.map((i) => 9 + (i % 7) / 100)];
    const file = e57File({ prototype: PLACE, count: 1000, streams: [xs, ys, zs].map(place) }, 101);
    expect(await pointsOf(file)).toEqual(some.map((i) => `${xs[i].toFixed(3)} ${ys[i].toFixed(3)} ${zs[i].toFixed(3)}   `));
    const [part] = await openE57(memoryFile(file));
    expect(part.name).toBe('Hall & stairs');
  });

  it('puts a scan where its pose says, and leaves out points without a place', async () => {
    // A quarter turn to the left, then 1000 east, 2000 north and 30 up.
    const pose = `<pose type="Structure"><rotation type="Structure"><w type="Float">${Math.SQRT1_2}</w><x type="Float"/><y type="Float"/><z type="Float">${Math.SQRT1_2}</z></rotation>
      <translation type="Structure"><x type="Float">1000</x><y type="Float">2000</y><z type="Float">30</z></translation></pose>`;
    const prototype = `${PLACE}<cartesianInvalidState type="Integer" minimum="0" maximum="2"/><intensity type="Integer" minimum="0" maximum="255"/>`;
    const streams = [...[[11, 12, 13], [20, 20, 20], [10, 10, 10]].map(place), packedBits([0, 2, 0], 2), Uint8Array.of(0, 128, 255)];
    expect(await pointsOf(e57File({ prototype, count: 3, around: pose, streams }, 64))).toEqual(['980.000 2011.000 40.000 0  ', '980.000 2013.000 40.000 65535  ']);
  });

  it('sees how bright the brightest is, when the file does not say', async () => {
    const floats = (...values: number[]): Uint8Array => new Uint8Array(Float32Array.from(values).buffer);
    const bright = async (...values: number[]): Promise<string[]> => {
      const streams = [...[[11, 12], [20, 20], [10, 10]].map(place), floats(...values)];
      const file = e57File({ prototype: `${PLACE}<intensity type="Float" precision="single"/>`, count: 2, streams }, 64);
      return (await pointsOf(file)).map((point) => point.split(' ')[3]);
    };
    expect(await bright(0.5, 1)).toEqual(['32768', '65535']);
    expect(await bright(51, 200)).toEqual(['13107', '51400']);
    expect(await bright(7, 7)).toEqual(['', '']);
  });

  it('reads points as a distance and two directions', async () => {
    const prototype = '<sphericalRange type="Float"/><sphericalAzimuth type="Float"/><sphericalElevation type="Float"/>';
    const doubles = (...values: number[]): Uint8Array => new Uint8Array(Float64Array.from(values).buffer);
    // The last one is where nothing came back.
    const streams = [doubles(10, 10, 10, 0), doubles(0, Math.PI / 2, 0, 1), doubles(0, 0, Math.PI / 6, 0)];
    expect(await pointsOf(e57File({ prototype, count: 4, streams }, 64))).toEqual(['10.000 0.000 0.000   ', '0.000 10.000 0.000   ', '8.660 0.000 5.000   ']);
  });

  it('says what is wrong with a file', async () => {
    const good = fixture('two-scans.e57');
    const damaged = good.slice();
    damaged[200] ^= 1;
    expect(await problemOf(damaged)).toBe('damaged');
    expect(await problemOf(good.slice(0, 3000))).toBe('damaged');
    const streams = [[11], [20], [10]].map(place);
    expect(await problemOf(e57File({ prototype: PLACE, count: 0, streams }, 64))).toBe('empty');
    expect(await problemOf(e57File({ prototype: PLACE, count: 9, streams }, 64))).toBe('damaged');
    expect(await problemOf(e57File({ prototype: PLACE.replace('cartesianX', 'range'), count: 1, streams }, 64))).toBe('unsupported');
  });
});

describe('readXml', () => {
  it('reads elements, attributes and text', () => {
    const root = readXml(`<?xml version="1.0"?>\n<!-- a note -->\n<a one='1' x:two="&lt;2&#33;"><b/>be<![CDATA[<yond>]]>&amp;<b>c</b></a>\n`)!;
    expect([root.name, root.attributes.get('x:two'), root.text, root.children.map((child) => child.text)]).toEqual(['a', '<2!', 'be<yond>&', ['', 'c']]);
  });

  it('refuses what is not well formed', () => {
    for (const text of ['', 'words', '<a>', '<a></b>', '<a/><b/>', '<a b=c/>', '</a>']) expect(readXml(text), text).toBeNull();
  });
});
