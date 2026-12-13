import { describe, expect, it } from 'vitest';
import { decodeText, detectEncoding, isBinary } from './file-text';

const utf16 = (text: string, bom: boolean, big = false): Uint8Array => {
  const codes = [...(bom ? '﻿' : ''), ...text].map((c) => c.charCodeAt(0));
  return new Uint8Array(codes.flatMap((code) => (big ? [code >> 8, code & 0xff] : [code & 0xff, code >> 8])));
};
const read = (bytes: Uint8Array): string => decodeText(bytes, detectEncoding(bytes));

describe('the characters of a survey file', () => {
  it('reads UTF-8, with and without a byte order mark', () => {
    expect(read(new TextEncoder().encode('1;Hoek façade'))).toBe('1;Hoek façade');
    expect(read(new TextEncoder().encode('﻿1;façade'))).toBe('1;façade');
  });

  it('reads what is no UTF-8 as Windows-1252', () => {
    const bytes = new Uint8Array([0x31, 0x3b, 0x66, 0x61, 0xe7, 0x61, 0x64, 0x65, 0x80]);
    expect(detectEncoding(bytes)).toBe('windows-1252');
    expect(read(bytes)).toBe('1;façade€');
  });

  it('reads UTF-16 in both orders, also without a byte order mark', () => {
    for (const [bom, big] of [[true, false], [true, true], [false, false], [false, true]] as const) expect(read(utf16('1;2.5;é', bom, big))).toBe('1;2.5;é');
  });

  it('knows a file that is no text', () => {
    expect(isBinary('1,2.5\r\n2,3.5\t\u001a')).toBe(false);
    expect(isBinary('\u0001\u0000job')).toBe(true);
  });
});
