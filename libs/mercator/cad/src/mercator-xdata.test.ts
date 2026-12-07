import { describe, expect, it } from 'vitest';
import { AppId, ExtendedData } from './generated/cadobject';
import { Line } from './generated/entities/line';
import { COMMENT_APP, readKeyValues, readText, splitText, STYLE_APP, writeKeyValues, writeText, XDATA_STRING_BYTES } from './mercator-xdata';

describe('Mercator xdata (styles PRD §3)', () => {
  it('writes key/value pairs and reads them back, a boolean as a boolean', () => {
    const line = new Line();
    writeKeyValues(line, STYLE_APP, { kind: 'symbol', size: 2.5, rotatable: true, north: false });
    const values = readKeyValues(line, STYLE_APP);
    expect([...values]).toEqual([
      ['kind', 'symbol'],
      ['size', 2.5],
      ['rotatable', true],
      ['north', false],
    ]);
  });

  it('keeps other applications\' data and takes its own group away when empty', () => {
    const line = new Line();
    line.extendedData = [new ExtendedData(new AppId('OTHER'), [{ tag: 'ExtendedDataString', value: 'x' }])];
    writeKeyValues(line, STYLE_APP, { role: 'hotspot' });
    expect(line.extendedData?.map((data) => data.appId.name)).toEqual(['OTHER', STYLE_APP]);
    writeKeyValues(line, STYLE_APP, {});
    expect(line.extendedData?.map((data) => data.appId.name)).toEqual(['OTHER']);
  });

  it('splits a long comment at 255 bytes of UTF-8, never inside a character, and joins it back', () => {
    const text = 'é'.repeat(200) + 'a'.repeat(300);
    const pieces = splitText(text);
    for (const piece of pieces) expect(new TextEncoder().encode(piece).length).toBeLessThanOrEqual(XDATA_STRING_BYTES);
    expect(pieces.join('')).toBe(text);
    const line = new Line();
    writeText(line, COMMENT_APP, text);
    expect(readText(line, COMMENT_APP)).toBe(text);
    writeText(line, COMMENT_APP, '');
    expect(line.extendedData).toBeNull();
  });
});
