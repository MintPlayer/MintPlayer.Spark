import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  Color,
  DwgBitReader,
  DwgBitWriter,
  DwgReferenceType,
  ElapsedTime,
  JulianDate,
  ObjectType,
  Transparency,
  XY,
  XYZ,
  axisZ,
  colorByBlock,
  colorByEntity,
  colorByLayer,
  transparencyByBlock,
  transparencyByLayer,
} from './index';

const versions = [ACadVersion.AC1014, ACadVersion.AC1015, ACadVersion.AC1018, ACadVersion.AC1021, ACadVersion.AC1024];
const name = (version: ACadVersion) => `version ${version}`;

// Writes with a version's writer, pads the last byte, and gives a reader of the same version over the bytes.
function roundTrip(version: ACadVersion, write: (w: DwgBitWriter) => void): DwgBitReader {
  const writer = DwgBitWriter.forVersion(version);
  write(writer);
  writer.writeSpearShift();
  return DwgBitReader.forVersion(version, writer.toBytes());
}

describe('DWG bit writer (bitwriter.pg, TypeScript build)', () => {
  it('writes each bit code so that the reader reads it back, in every version', () => {
    for (const version of versions) {
      const label = name(version);
      const shorts = [0, 1, 255, 256, 257, -1, 300, 32767, -32768];
      const longs = [0, 1, 255, 256, -1, 0x7fffffff, -0x80000000, 123456];
      const longLongs = [0n, 1n, 255n, 256n, 0x123456789abn, 0xffffffffffffffn];
      const doubles = [0, 1, -1, Math.PI, 1e-300, -0];
      const reader = roundTrip(version, w => {
        w.writeBit(true);
        w.writeBit(false);
        w.write2Bits(3);
        for (const s of shorts) w.writeBitShort(s);
        for (const l of longs) w.writeBitLong(l);
        for (const l of longLongs) w.writeBitLongLong(l);
        for (const d of doubles) w.writeBitDouble(d);
        w.writeByte(0xa5);
        w.writeRawShort(-2);
        w.writeRawLong(-3);
        w.writeRawDouble(Math.E);
        w.write2RawDouble(new XY(1.5, -2.5));
        w.write3BitDouble(new XYZ(0, 1, 2.25));
        w.writeBitExtrusion(axisZ);
        w.writeBitExtrusion(new XYZ(0, 0.6, 0.8));
        w.writeBitThickness(0);
        w.writeBitThickness(2.5);
        w.writeDateTime(new JulianDate(2460000, 43200000));
        w.write8BitJulianDate(new JulianDate(2460001, 5));
        w.writeTimeSpan(new ElapsedTime(3, 1500));
      });
      expect(reader.readBit(), label).toBe(true);
      expect(reader.readBit(), label).toBe(false);
      expect(reader.read2Bits(), label).toBe(3);
      for (const s of shorts) expect(reader.readBitShort(), `${label} BS ${s}`).toBe(s);
      for (const l of longs) expect(reader.readBitLong(), `${label} BL ${l}`).toBe(l);
      for (const l of longLongs) expect(reader.readBitLongLong(), `${label} BLL ${l}`).toBe(BigInt.asIntN(64, l));
      for (const d of doubles) expect(Object.is(reader.readBitDouble(), d === -0 ? 0 : d), `${label} BD ${d}`).toBe(true);
      expect(reader.readByte(), label).toBe(0xa5);
      expect(reader.readShort(), label).toBe(-2);
      expect(reader.readRawLong(), label).toBe(-3);
      expect(reader.readDouble(), label).toBe(Math.E);
      expect(reader.read2RawDouble(), label).toEqual(new XY(1.5, -2.5));
      expect(reader.read3BitDouble(), label).toEqual(new XYZ(0, 1, 2.25));
      expect(reader.readBitExtrusion(), label).toEqual(axisZ);
      expect(reader.readBitExtrusion(), label).toEqual(new XYZ(0, 0.6, 0.8));
      expect(reader.readBitThickness(), label).toBe(0);
      expect(reader.readBitThickness(), label).toBe(2.5);
      expect(reader.readDateTime(), label).toEqual(new JulianDate(2460000, 43200000));
      expect(reader.read8BitJulianDate(), label).toEqual(new JulianDate(2460001, 5));
      expect(reader.readTimeSpan(), label).toEqual(new ElapsedTime(3, 1500));
    }
  });

  it('refuses a bit long long of 8 bytes, which its 3-bit count cannot hold', () => {
    const writer = DwgBitWriter.forVersion(ACadVersion.AC1018);
    expect(() => writer.writeBitLongLong(-1n)).toThrow(/at most 7 bytes/);
    expect(() => writer.writeBitLongLong(0x100000000000000n)).toThrow(/at most 7 bytes/);
  });

  it('writes a bit double with a default in its four forms, the value\'s bytes in each', () => {
    const def = 1234.5678;
    const bits = (x: number) => new BigUint64Array(new Float64Array([x]).buffer)[0];
    const from = (b: bigint) => new Float64Array(new BigUint64Array([b]).buffer)[0];
    const lowFour = from((bits(def) & 0xffffffff00000000n) | 0x12345678n);
    const lowSix = from((bits(def) & 0xffff000000000000n) | 0x9abc12345678n);
    const cases: [number, number][] = [[def, 2], [lowFour, 2 + 32], [lowSix, 2 + 48], [-7.25, 2 + 64]];
    for (const [value, size] of cases) {
      const writer = DwgBitWriter.forVersion(ACadVersion.AC1015);
      writer.writeBitDoubleWithDefault(def, value);
      expect(writer.positionInBits(), `${value}`).toBe(size);
      writer.writeSpearShift();
      expect(DwgBitReader.forVersion(ACadVersion.AC1015, writer.toBytes()).readBitDoubleWithDefault(def), `${value}`)
        .toBe(value);
    }
  });

  it('writes a handle reference with its code and the handle\'s bytes, most significant first', () => {
    const handles = [0, 1, 0xff, 0x100, 0x12345, 0x1234567, 0x123456789a, 2 ** 52 - 1];
    const reader = roundTrip(ACadVersion.AC1018, w => {
      for (const h of handles) w.handleReference(DwgReferenceType.HardOwnership, h);
    });
    for (const h of handles) {
      expect(reader.handleReference(), `${h}`).toBe(h);
      expect(reader.referenceType).toBe(DwgReferenceType.HardOwnership);
    }
    const one = DwgBitWriter.forVersion(ACadVersion.AC1018);
    one.handleReference(DwgReferenceType.SoftPointer, 0x1234);
    expect([...one.toBytes()]).toEqual([0x42, 0x12, 0x34]);
  });

  it('writes text in the drawing\'s code page before R2007 and in UTF-16 from it', () => {
    for (const version of versions) {
      const label = name(version);
      const reader = roundTrip(version, w => {
        w.writeVariableText('');
        w.writeVariableText('Muur A');
        w.writeTextUnicode('Laag é');
        w.writeTextUnicode('');
      });
      expect(reader.readVariableText(), label).toBe('');
      expect(reader.readVariableText(), label).toBe('Muur A');
      // Before R2007 in the writer's code page (Windows-1252), which the text names by its DWG index.
      expect(reader.readTextUnicode(), label).toBe('Laag é');
      expect(reader.readTextUnicode(), label).toBe('');
    }
    const r2007 = DwgBitWriter.forVersion(ACadVersion.AC1021);
    r2007.writeVariableText('é');
    // BS 1 (01 and a byte), then the UTF-16 bytes.
    expect(r2007.positionInBits()).toBe(2 + 8 + 16);
  });

  it('writes colors as AutoCAD does: an index before R2004, its method and value from it', () => {
    const colors = [colorByLayer, colorByBlock, Color.fromIndex(1), Color.fromIndex(193), colorByEntity,
      Color.fromRgb(236, 66, 155)];
    const before = roundTrip(ACadVersion.AC1015, w => {
      for (const c of colors.slice(0, 4)) w.writeCmColor(c);
    });
    for (const c of colors.slice(0, 4)) expect(before.readCmColor()).toEqual(c);
    const writer = DwgBitWriter.forVersion(ACadVersion.AC1018);
    for (const c of colors) writer.writeCmColor(c);
    writer.writeSpearShift();
    const reader = DwgBitReader.forVersion(ACadVersion.AC1018, writer.toBytes());
    const methods: number[] = [];
    for (const c of colors) {
      reader.readBitShort();
      methods.push(reader.readBitLong() >>> 0);
      reader.readByte();
    }
    expect(methods.map(m => m.toString(16))).toEqual(
      ['c0000000', 'c1000000', 'c3000001', 'c30000c1', 'c8000000', 'c2ec429b'],
    );
    const again = DwgBitReader.forVersion(ACadVersion.AC1018, writer.toBytes());
    for (const c of colors) expect(again.readCmColor()).toEqual(c);
  });

  it('writes entity colors as AutoCAD does from R2004: flags with an index, a book color without its RGB', () => {
    const cases: [Color, Transparency, boolean, number][] = [
      [colorByBlock, transparencyByLayer, false, 0],
      [colorByLayer, transparencyByLayer, false, 256],
      [Color.fromIndex(7), transparencyByBlock, false, 0x2007],
      [Color.fromRgb(1, 2, 3), transparencyByLayer, false, 0x8000],
      [Color.fromRgb(226, 144, 0), transparencyByLayer, true, 0xc000],
      [Color.fromIndex(3), Transparency.of(60), false, 0x2003],
    ];
    for (const [color, transparency, book, flags] of cases) {
      const writer = DwgBitWriter.forVersion(ACadVersion.AC1018);
      writer.writeEnColor(color, transparency, book);
      writer.writeBit(true);
      writer.writeSpearShift();
      const reader = DwgBitReader.forVersion(ACadVersion.AC1018, writer.toBytes());
      const read = reader.readEnColor();
      const label = `${color.value.toString(16)} ${book}`;
      expect(read.isBookColor, label).toBe(book);
      if (!book) expect(read.color, label).toEqual(color);
      expect(read.transparency, label).toEqual(transparency);
      expect(reader.readBit(), `${label}: the next bit is where it was written`).toBe(true);
      // The flags, and for an index color the index; a true or book color's index is its approximate one.
      const written = DwgBitReader.forVersion(ACadVersion.AC1018, writer.toBytes()).readBitShort() & 0xffff;
      expect(written & 0xff00, label).toBe(flags & 0xff00);
      if ((flags & 0x8000) === 0) expect(written, label).toBe(flags);
      else expect(written & 0xff, label).toBe(color.getApproxIndex());
    }
  });

  it('writes the object type as a bit short before R2010 and in its short forms from it', () => {
    for (const type of [ObjectType.LINE, ObjectType.LAYOUT, 0x1f0, 0x2ef, 0x2f0, 0x7fff]) {
      for (const version of [ACadVersion.AC1018, ACadVersion.AC1024]) {
        const reader = roundTrip(version, w => w.writeObjectType(type));
        expect(reader.readObjectType(), `${name(version)} ${type}`).toBe(type);
      }
    }
  });

  it('writes the string stream\'s size so that the reader finds the text from the end bit', () => {
    // A size from 0x40000000 takes a third short, which neither reader reads; no stream comes near it.
    for (const size of [5, 0x7fff, 0x8000, 0x12345, 0x3fffffff]) {
      const writer = DwgBitWriter.forVersion(ACadVersion.AC1021);
      writer.writeBytes(new Uint8Array(8));
      writer.setPositionByFlag(size);
      writer.writeBit(true);
      const end = writer.positionInBits() - 1;
      writer.writeSpearShift();
      const reader = DwgBitReader.forVersion(ACadVersion.AC1021, writer.toBytes());
      // The reader steps back from the flag over the size's shorts, and subtracts the size.
      expect(reader.setPositionByFlag(end), `${size}`).toBe(end - (size < 0x8000 ? 16 : 32) - size);
    }
  });

  it('joins a merged object as the readers find it: its size, its data and text, then its handles', () => {
    for (const version of versions) {
      const label = name(version);
      const writer = DwgBitWriter.merged(version);
      writer.savePositionForSize();
      writer.writeBitLong(42);
      writer.writeVariableText('Tekst');
      writer.writeBitDouble(2.5);
      writer.handleReference(DwgReferenceType.SoftPointer, 0x1f);
      writer.handleReference(DwgReferenceType.HardOwnership, 0x1234);
      writer.writeSpearShift();
      const data = writer.toBytes();
      const reader = DwgBitReader.forVersion(version, data);
      const size = reader.readRawLong();
      expect(reader.readBitLong(), label).toBe(42);
      let text: DwgBitReader = reader;
      if (version >= ACadVersion.AC1021) {
        text = DwgBitReader.forVersion(version, data);
        text.setPositionByFlag(size - 1);
      }
      expect(text.readVariableText(), label).toBe('Tekst');
      expect(reader.readBitDouble(), label).toBe(2.5);
      // The handles start where the size says the data ends.
      const handles = DwgBitReader.forVersion(version, data);
      handles.setPositionInBits(size);
      expect(writer.savedPositionInBits, label).toBe(size);
      expect(handles.handleReference(), label).toBe(0x1f);
      expect(handles.handleReference(), label).toBe(0x1234);
      expect(handles.referenceType, label).toBe(DwgReferenceType.HardOwnership);
    }
  });
});
