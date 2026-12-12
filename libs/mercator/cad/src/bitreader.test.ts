import {
  ACadVersion,
  DwgBitReader,
  DwgBitReaderAC15,
  DwgBitReaderAC18,
  DwgBitReaderAC21,
  DwgBitReaderAC24,
  DwgReferenceType,
  ObjectType,
  Transparency,
  XYZ,
  axisZ,
  colorByBlock,
  colorByLayer,
  transparencyByLayer,
} from './index';

// Bit strings, most significant bit first as the DWG stores them; spaces are for reading only.
const b8 = (n: number) => (n & 0xff).toString(2).padStart(8, '0');
const le = (value: number | bigint, count: number) => {
  let v = BigInt.asUintN(count * 8, BigInt(value));
  let s = '';
  for (let i = 0; i < count; i++) {
    s += b8(Number(v & 0xffn));
    v >>= 8n;
  }
  return s;
};
const f64Bytes = (x: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x, true);
  return new Uint8Array(view.buffer);
};
const f64 = (x: number) => [...f64Bytes(x)].map(b8).join('');
const ascii = (text: string) => [...text].map(c => b8(c.charCodeAt(0))).join('');
// Packs the bits into whole bytes, the last one padded with zeros.
const pack = (...parts: string[]) => {
  const s = parts.join('').replace(/\s/g, '');
  const out = new Uint8Array(Math.ceil(s.length / 8));
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '1') out[i >> 3] |= 0x80 >> (i & 7);
  }
  return out;
};
const reader = (...parts: string[]) => new DwgBitReader(pack(...parts));

describe('DWG bit reader (bitreader.pg, TypeScript build)', () => {
  it('reads single bits and 2-bit codes across byte boundaries', () => {
    // Seven single bits leave bitShift at 7, so the next BB takes the last bit of byte 0 and the first of byte 1.
    const r = reader('1010110', '11', '0110');
    expect([...Array(7)].map(() => r.readBit())).toEqual([true, false, true, false, true, true, false]);
    expect(r.read2Bits()).toBe(3);
    expect(r.read2Bits()).toBe(1);
    expect(r.read2Bits()).toBe(2);
    expect(r.positionInBits()).toBe(13);
  });

  it('reads whole bytes and byte runs through a partial shift', () => {
    const r = reader('1', b8(0xaa), ascii('abc'), le(0x1234, 2), le(-2, 4));
    expect(r.readBit()).toBe(true);
    expect(r.readByte()).toBe(0xaa);
    expect(String.fromCharCode(...r.readBytes(3))).toBe('abc');
    expect(r.readShort()).toBe(0x1234);
    expect(r.readInt()).toBe(-2);
    expect(r.positionInBits()).toBe(1 + 8 + 24 + 16 + 32);
  });

  it('reads a raw double and a ULong through a shift', () => {
    const r = reader('011', f64(-123.25), le(0x0102030405060708n, 8));
    r.readBit();
    r.readBit();
    r.readBit();
    expect(r.readDouble()).toBe(-123.25);
    expect(r.readULong()).toBe(0x0102030405060708n);
  });

  it('reads every BitShort code (BS)', () => {
    const r = reader('00', le(-300, 2), '01', b8(0xff), '10', '11');
    expect(r.readBitShort()).toBe(-300);
    expect(r.readBitShort()).toBe(255);
    expect(r.readBitShort()).toBe(0);
    expect(r.readBitShort()).toBe(256);
  });

  it('reads every BitLong code (BL) and refuses 11', () => {
    const r = reader('00', le(-70000, 4), '01', b8(0x80), '10', '11');
    expect(r.readBitLong()).toBe(-70000);
    expect(r.readBitLong()).toBe(128);
    expect(r.readBitLong()).toBe(0);
    expect(() => r.readBitLong()).toThrow('Failed to read ReadBitLong');
  });

  it('reads a BitLongLong (BLL): a 3-bit byte count, least significant byte first', () => {
    const r = reader('011', b8(0x01), b8(0x02), b8(0x03), '000');
    expect(r.readBitLongLong()).toBe(0x030201n);
    expect(r.readBitLongLong()).toBe(0n);
  });

  it('reads every BitDouble code (BD) and refuses 11', () => {
    const r = reader('00', f64(Math.PI), '01', '10', '11');
    expect(r.readBitDouble()).toBe(Math.PI);
    expect(r.readBitDouble()).toBe(1.0);
    expect(r.readBitDouble()).toBe(0.0);
    expect(() => r.readBitDouble()).toThrow('Failed to read ReadBitDouble');
  });

  it('patches the default of a BitDoubleWithDefault (DD)', () => {
    const def = 1234.5678;
    const patched = (at: number[], values: number[]) => {
      const bytes = f64Bytes(def);
      at.forEach((index, i) => (bytes[index] = values[i]));
      return new DataView(bytes.buffer).getFloat64(0, true);
    };
    const r = reader(
      '00',
      '01', b8(0x11), b8(0x22), b8(0x33), b8(0x44),
      '10', b8(0x55), b8(0x66), b8(0x11), b8(0x22), b8(0x33), b8(0x44),
      '11', f64(-0.5),
    );
    expect(r.readBitDoubleWithDefault(def)).toBe(def);
    expect(r.readBitDoubleWithDefault(def)).toBe(patched([0, 1, 2, 3], [0x11, 0x22, 0x33, 0x44]));
    expect(r.readBitDoubleWithDefault(def)).toBe(patched([4, 5, 0, 1, 2, 3], [0x55, 0x66, 0x11, 0x22, 0x33, 0x44]));
    expect(r.readBitDoubleWithDefault(def)).toBe(-0.5);
  });

  it('reads 3BD points and the R13/R14 extrusion and thickness without a default bit', () => {
    const r = reader('01', '10', '00', f64(2.5), '10', '10', '01', '01');
    expect(r.read3BitDouble()).toEqual(new XYZ(1, 0, 2.5));
    expect(r.readBitExtrusion()).toEqual(new XYZ(0, 0, 1));
    expect(r.readBitThickness()).toBe(1);
  });

  it('gives R2000 the default bits of the extrusion (BE) and thickness (BT)', () => {
    const r = new DwgBitReaderAC15(pack('1', '0', '10', '01', '10', '1', '0', '01'));
    expect(r.readBitExtrusion()).toBe(axisZ);
    expect(r.readBitExtrusion()).toEqual(new XYZ(0, 1, 0));
    expect(r.readBitThickness()).toBe(0);
    expect(r.readBitThickness()).toBe(1);
  });

  it('reads handle references with their reference type', () => {
    const r = reader(
      b8(0x32), b8(0x01), b8(0x02), // code 3, two bytes, most significant first: 0x0102
      b8(0x40), // code 4, no bytes: handle 0
      b8(0x60), // code 6: reference + 1
      b8(0x80), // code 8: reference - 1
      b8(0xa1), b8(0x05), // code 0xA: reference + 5
      b8(0xc1), b8(0x05), // code 0xC: reference - 5
      b8(0x70), // code 7: invalid
    );
    expect(r.handleReference()).toBe(0x0102);
    expect(r.referenceType).toBe(DwgReferenceType.HardOwnership);
    expect(r.handleReference()).toBe(0);
    // ACadSharp keeps only the code's low two bits, so code 4 reads as Undefined.
    expect(r.referenceType).toBe(DwgReferenceType.Undefined);
    expect(r.handleReference(100)).toBe(101);
    expect(r.handleReference(100)).toBe(99);
    expect(r.handleReference(100)).toBe(105);
    expect(r.handleReference(100)).toBe(95);
    expect(() => r.handleReference(100)).toThrow('invalid reference code with value: 7');
  });

  it('reads handles up to 2^53 - 1 and refuses larger ones (i53)', () => {
    const seven = (first: number) => [b8(0x57), b8(first), ...Array(6).fill(b8(0xff))];
    expect(reader(...seven(0x1f)).handleReference()).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => reader(...seven(0x20)).handleReference()).toThrow('Arithmetic operation resulted in an overflow.');
  });

  it('reads modular chars, signed modular chars and modular shorts', () => {
    const r = reader(
      b8(0x82), b8(0x24), // MC: 2 + 36 * 128
      b8(0x05), b8(0x45), // signed MC, one byte: 5 and -5
      b8(0x82), b8(0x41), // signed MC, two bytes: -(2 + 1 * 128)
      b8(0x31), b8(0x00), // MS: 0x31
      b8(0x01), b8(0x80), b8(0x02), b8(0x00), // MS, two pairs: 1 + (2 << 15)
    );
    expect(r.readModularChar()).toBe(4610);
    expect(r.readSignedModularChar()).toBe(5);
    expect(r.readSignedModularChar()).toBe(-5);
    expect(r.readSignedModularChar()).toBe(-130);
    expect(r.readModularShort()).toBe(0x31);
    expect(r.readModularShort()).toBe(65537);
  });

  it('reads a signed modular char through a shift', () => {
    const r = reader('1', b8(0x82), b8(0x41));
    r.readBit();
    expect(r.readSignedModularChar()).toBe(-130);
  });

  it('decodes TU text before R2007 in the code page its index names', () => {
    // Index 30 is Windows-1252, 29 Windows-1251: the same byte 0xE9 is é and й.
    const r = reader(le(3, 2), b8(30), ascii('ca'), b8(0xe9), le(1, 2), b8(29), b8(0xe9), le(0, 2), b8(30));
    expect(r.readTextUnicode()).toBe('caé');
    expect(r.readTextUnicode()).toBe('й');
    expect(r.readTextUnicode()).toBe('');
  });

  it('decodes TV text in the drawing encoding and drops NUL characters', () => {
    const r = reader('01', b8(4), ascii('a'), b8(0), ascii('bc'), '10');
    expect(r.readVariableText()).toBe('abc');
    expect(r.readVariableText()).toBe('');
  });

  it('decodes R2007 text as UTF-16LE, its length in characters', () => {
    const utf16 = (text: string) => [...text].map(c => le(c.charCodeAt(0), 2)).join('');
    const r = new DwgBitReaderAC21(pack('01', b8(2), utf16('hé'), le(2, 2), utf16('ok')));
    expect(r.readVariableText()).toBe('hé');
    expect(r.readTextUnicode()).toBe('ok');
  });

  it('reads CMC and ENC colors as an index before R2004', () => {
    const r = reader('01', b8(7), '01', b8(1));
    expect(r.readCmColor().index).toBe(7);
    const enc = r.readEnColor();
    expect(enc.color.index).toBe(1);
    expect(enc.transparency).toBe(transparencyByLayer);
  });

  it('reads R2004 CMC colors: true color, index, ByLayer, with names skipped', () => {
    const r = new DwgBitReaderAC18(
      pack(
        '10', '00', le(0xc2ff8000, 4), b8(0),
        '10', '00', le(0xc3000005, 4), b8(3), '01', b8(1), ascii('x'), '01', b8(1), ascii('y'),
        '10', '00', le(0xc0000000, 4), b8(0),
      ),
    );
    const trueColor = r.readCmColor();
    expect(trueColor.isTrueColor).toBe(true);
    expect([trueColor.r, trueColor.g, trueColor.b]).toEqual([0xff, 0x80, 0x00]);
    expect(r.readCmColor().index).toBe(5);
    expect(r.readCmColor()).toBe(colorByLayer);
  });

  it('reads R2004 ENC colors: empty, index with transparency, true color, book color', () => {
    const r = new DwgBitReaderAC18(
      pack(
        '10',
        '00', le(0x2005, 2), '00', le(0x7f, 4),
        '00', le(0x8000, 2), '00', le(0x00112233, 4),
        '00', le(0x4000, 2),
      ),
    );
    // Size 0: index 0, ByBlock, with no transparency, which is ByLayer as for any color without 0x2000 (ACadSharp's
    // makes it opaque; the DXF twins hold no 440 for those entities).
    const empty = r.readEnColor();
    expect(empty.color.equals(colorByBlock)).toBe(true);
    expect(empty.transparency).toBe(transparencyByLayer);
    const indexed = r.readEnColor();
    expect(indexed.color.index).toBe(5);
    expect(indexed.transparency.equals(new Transparency(50))).toBe(true);
    const rgb = r.readEnColor();
    expect([rgb.color.r, rgb.color.g, rgb.color.b]).toEqual([0x11, 0x22, 0x33]);
    expect(rgb.transparency).toBe(transparencyByLayer);
    const book = r.readEnColor();
    expect(book.isBookColor).toBe(true);
    expect(book.color).toBe(colorByBlock);
  });

  it('reads the object type as a BS before R2010 and as a 2-bit code after', () => {
    expect(reader('01', b8(19)).readObjectType()).toBe(ObjectType.LINE);
    const r = new DwgBitReaderAC24(pack('00', b8(19), '01', b8(0x03), '10', le(0x1f2, 2)));
    expect(r.readObjectType()).toBe(ObjectType.LINE);
    expect(r.readObjectType()).toBe(ObjectType.ACAD_PROXY_OBJECT);
    expect(r.readObjectType()).toBe(ObjectType.ACAD_PROXY_ENTITY);
  });

  it('finds the string stream from its flag bit, with and without the high size', () => {
    // The flag is the first bit of byte 10; the size (in bits) is the short in bytes 8-9.
    const small = new Uint8Array(11);
    small.set([0x20, 0x00, 0x80], 8);
    const r = new DwgBitReader(small);
    expect(r.setPositionByFlag(80)).toBe(32);
    expect(r.positionInBits()).toBe(32);
    expect(r.isEmpty).toBe(false);

    // 0x8000 set: the high size is the short 16 bits further back, worth 32768 bits each.
    const large = new Uint8Array(8001);
    large.set([0x01, 0x00, 0x10, 0x80, 0x80], 7996);
    const big = new DwgBitReader(large);
    expect(big.setPositionByFlag(64000)).toBe(63968 - (0x10 + 32768));

    const none = new DwgBitReader(new Uint8Array(11));
    expect(none.setPositionByFlag(80)).toBe(80);
    expect(none.isEmpty).toBe(true);
    expect(none.position).toBe(11);
  });

  it('moves by bits and resets the shift', () => {
    const r = reader(b8(0x00), b8(0x10), b8(0x34), b8(0x12));
    r.setPositionInBits(11);
    expect(r.readBit()).toBe(true);
    expect(r.positionInBits()).toBe(12);
    expect(r.resetShift()).toBe(0x1234);
    expect(r.bitShift).toBe(0);
  });

  it('picks the reader of each version and refuses R12 and earlier', () => {
    const data = new Uint8Array(1);
    expect(DwgBitReader.create(ACadVersion.AC1014, data)).toBeInstanceOf(DwgBitReader);
    expect(DwgBitReader.create(ACadVersion.AC1015, data)).toBeInstanceOf(DwgBitReaderAC15);
    expect(DwgBitReader.create(ACadVersion.AC1018, data)).toBeInstanceOf(DwgBitReaderAC18);
    expect(DwgBitReader.create(ACadVersion.AC1021, data)).toBeInstanceOf(DwgBitReaderAC21);
    expect(DwgBitReader.create(ACadVersion.AC1032, data)).toBeInstanceOf(DwgBitReaderAC24);
    expect(() => DwgBitReader.create(ACadVersion.AC1009, data)).toThrow('File version not supported: 9');
  });
});
