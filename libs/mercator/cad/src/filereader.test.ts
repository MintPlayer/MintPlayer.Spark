import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACadVersion,
  DwgFileHeaderAC15,
  DwgFileHeaderAC18,
  DwgFileReader,
  classesStartSentinel,
  decryptFileMetadata,
  headerStartSentinel,
  sectionAcDbObjects,
  sectionClasses,
  sectionHandles,
  sectionHeader,
  versionFromName,
} from './index';

const ascii = (text: string) => Uint8Array.from(text, c => c.charCodeAt(0));
const file = (version: string, length = 0x100) => {
  const data = new Uint8Array(length);
  data.set(ascii(version), 0);
  return data;
};

describe('DWG file reader (filereader.pg, TypeScript build)', () => {
  it('decrypts the R2004 metadata with the sequence the ODA specification lists', () => {
    const data = new Uint8Array(16);
    decryptFileMetadata(data);
    expect([...data]).toEqual([
      0x29, 0x23, 0xbe, 0x84, 0xe1, 0x6c, 0xd6, 0xae, 0x52, 0x90, 0x49, 0xf1, 0xf1, 0xbb, 0xe9, 0xeb,
    ]);
  });

  it('reads the version names, ignoring ASCII case', () => {
    expect(versionFromName('AC1032')).toBe(ACadVersion.AC1032);
    expect(versionFromName('ac1015')).toBe(ACadVersion.AC1015);
    expect(versionFromName('MC0.0')).toBe(ACadVersion.MC0_0);
    expect(versionFromName('AC9999')).toBe(ACadVersion.Unknown);
  });

  it('refuses an unknown version, R12 and earlier, and (for now) R2007', () => {
    expect(() => new DwgFileReader(file('PK\u0003\u0004..')).fileHeader()).toThrow('not a DWG drawing of a known version');
    expect(() => new DwgFileReader(file('AC1009')).fileHeader()).toThrow('File version not supported: 9');
    expect(() => new DwgFileReader(file('AC1021')).fileHeader()).toThrow('R2007 (AC1021) is not supported yet');
  });

  // Real drawings: every .dwg under MERCATOR_S4_SAMPLES (spike S4's public samples), as AcadRoundTripTests reads them.
  const samples = process.env['MERCATOR_S4_SAMPLES'];
  const dwgs = samples
    ? (readdirSync(samples, { recursive: true }) as string[]).filter(f => f.toLowerCase().endsWith('.dwg')).sort()
    : [];

  it.skipIf(!samples)('finds the sections of every public sample DWG', () => {
    expect(dwgs.length).toBeGreaterThan(0);
    for (const name of dwgs) {
      const reader = new DwgFileReader(readFileSync(join(samples!, name)));
      const version = new TextDecoder('ascii').decode(reader.data.subarray(0, 6));
      if (version === 'AC1021') {
        expect(() => reader.fileHeader(), name).toThrow('not supported yet');
        continue;
      }
      const header = reader.fileHeader();
      expect(header, name).toBeInstanceOf(DwgFileHeaderAC15);
      for (const [section, sentinel] of [
        [sectionHeader, headerStartSentinel],
        [sectionClasses, classesStartSentinel],
      ] as const) {
        const sectionReader = reader.sectionReader(section);
        expect(sectionReader, `${name} ${section}`).not.toBeNull();
        expect([...sectionReader!.readSentinel()], `${name} ${section}`).toEqual(sentinel);
      }
      expect(reader.sectionReader(sectionHandles), `${name} handles`).not.toBeNull();
      if (header instanceof DwgFileHeaderAC18) {
        expect(reader.sectionReader(sectionAcDbObjects), `${name} objects`).not.toBeNull();
      }
      expect(reader.notifications, name).toEqual([]);
    }
  });

  it.skipIf(!samples)('reads the classes and the object map of every public sample DWG', () => {
    for (const name of dwgs) {
      const reader = new DwgFileReader(readFileSync(join(samples!, name)));
      if (new TextDecoder('ascii').decode(reader.data.subarray(0, 6)) === 'AC1021') {
        continue;
      }
      const header = reader.fileHeader();

      // Every drawing since R14 has custom classes: the ones of its objects (DICTIONARYVAR, XRECORD, LAYOUT, ...).
      const classes = reader.readClasses();
      expect(classes.count, name).toBeGreaterThan(0);
      for (let i = 0; i < classes.count; i++) {
        const dxfClass = classes.at(i);
        expect(dxfClass.dxfName, `${name} class ${i}`).toMatch(/^[A-Za-z0-9_]+$/);
        expect(dxfClass.classNumber, `${name} ${dxfClass.dxfName}`).toBeGreaterThanOrEqual(500);
        expect([0x1f2, 0x1f3], `${name} ${dxfClass.dxfName}`).toContain(dxfClass.itemClassId);
        expect(classes.getByClassNumber(dxfClass.classNumber), `${name} ${dxfClass.dxfName}`).toBe(dxfClass);
      }
      expect(classes.getByName('dictionaryvar'), name).not.toBeNull();

      // The object map: handle 1 is the block control object; every object starts inside the objects' bytes.
      const handles = reader.readHandles();
      expect(handles.size, name).toBeGreaterThan(10);
      expect(handles.has(1), name).toBe(true);
      const objectsLength =
        header instanceof DwgFileHeaderAC18 ? reader.sectionReader(sectionAcDbObjects)!.length : reader.data.length;
      for (const [handle, location] of handles) {
        expect(location >= 0 && location < objectsLength, `${name} handle ${handle} at ${location}`).toBe(true);
      }
      expect(reader.notifications, name).toEqual([]);
    }
  });
});
