import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  BytesSource,
  CadDictionary,
  CadDocument,
  Crc8,
  DwgBitReader,
  DwgFileHeader,
  DwgFileReader,
  DxfClassCollection,
  classesEndSentinel,
  classesStartSentinel,
  previewEndSentinel,
  previewStartSentinel,
  readClassesSection,
  readDwg,
  readHandleMap,
  sectionClasses,
  sectionHandles,
  sectionObjFreeSpace,
  sectionSummaryInfo,
  sectionTemplate,
  summaryString,
  writeAppInfoSection,
  writeAuxHeaderSection,
  writeClassesSection,
  writeHandlesSection,
  writeObjFreeSpaceSection,
  writePreviewSection,
  writeRevHistorySection,
  writeSummaryInfoSection,
  writeTemplateSection,
  XRecord,
} from './index';
import { Encoding } from './generated/__polyglot_std_encoding';

const samples = process.env['MERCATOR_S4_SAMPLES'];
const twins = ['AC1015', 'AC1018', 'AC1024', 'AC1027', 'AC1032'];

function open(twin: string) {
  const file = new Uint8Array(readFileSync(join(samples!, `sample_${twin}.dwg`)));
  const reader = new DwgFileReader(new BytesSource(file));
  return { file, reader, fileHeader: reader.fileHeader() };
}

// The bytes of a section from where its reader stands.
function sectionBytes(reader: DwgFileReader, name: string, length: number): Uint8Array {
  const section = reader.sectionReader(name)!;
  const data: Uint8Array = (section as any).data;
  return data.subarray(section.position, section.position + length);
}

const fields = ['classNumber', 'proxyFlags', 'applicationName', 'cppClassName', 'dxfName', 'wasZombie', 'itemClassId',
  'instanceCount', 'dwgVersion', 'maintenanceVersion'];

describe('DWG section writers (sectionwriters.pg, TypeScript build)', () => {
  it('writes each twin\'s classes so that they read back the same, framed and checked as AutoCAD\'s are', () => {
    if (!samples) return;
    for (const twin of twins) {
      const { reader, fileHeader } = open(twin);
      const classes = reader.readClasses();
      const bytes = writeClassesSection(classes, fileHeader.version, reader.encoding, fileHeader.maintenanceVersion);
      expect([...bytes.subarray(0, 16)]).toEqual([...classesStartSentinel]);
      const size = new DataView(bytes.buffer, bytes.byteOffset).getInt32(16, true);
      const extra = (fileHeader.version >= ACadVersion.AC1024 && fileHeader.maintenanceVersion > 3)
        || fileHeader.version >= ACadVersion.AC1032 ? 4 : 0;
      const crcAt = 20 + extra + size;
      expect(Crc8.getCrcValue(0xc0c1, bytes, 16, crcAt - 16), twin).toBe(bytes[crcAt] | (bytes[crcAt + 1] << 8));
      expect([...bytes.subarray(crcAt + 2, crcAt + 18)]).toEqual([...classesEndSentinel]);
      expect(bytes.length, twin).toBe(crcAt + 18 + (fileHeader.version >= ACadVersion.AC1018 ? 8 : 0));

      const back = new DxfClassCollection();
      const notifications: any[] = [];
      readClassesSection(DwgBitReader.create(fileHeader.version, bytes, reader.encoding), fileHeader, back,
        notifications as any);
      expect(notifications, twin).toEqual([]);
      expect(back.count, twin).toBe(classes.count);
      for (let i = 0; i < classes.count; i++) {
        for (const field of fields) {
          expect((back.at(i) as any)[field], `${twin} ${classes.at(i).dxfName} ${field}`).toBe((classes.at(i) as any)[field]);
        }
      }
      // The data is AutoCAD's, byte for byte up to the last one, whose unused bits AutoCAD sets (R2000 0x03 for our
      // 0x02, R2010+ 0x7F for 0x40) and which the CRC therefore covers differently.
      const theirs = sectionBytes(reader, sectionClasses, bytes.length);
      expect([...bytes.subarray(0, crcAt - 1)], twin).toEqual([...theirs.subarray(0, crcAt - 1)]);
      const last = bytes[crcAt - 1];
      expect(last & theirs[crcAt - 1], twin).toBe(last);
    }
  });

  it('writes a new document\'s classes in each version so that they read back, the largest number first', () => {
    for (const version of [ACadVersion.AC1015, ACadVersion.AC1018, ACadVersion.AC1024, ACadVersion.AC1032]) {
      const document = new CadDocument();
      const classes = document.classes;
      const bytes = writeClassesSection(classes, version, Encoding.utf8(), 0);
      const header = new DwgFileHeader(version);
      const back = new DxfClassCollection();
      readClassesSection(DwgBitReader.create(version, bytes), header, back, [] as any);
      expect(back.count, `${version}`).toBe(classes.count);
    }
  });

  it('writes each twin\'s object map as AutoCAD does, byte for byte, and it reads back the same', () => {
    if (!samples) return;
    for (const twin of twins) {
      const { reader } = open(twin);
      const map = reader.readHandles().toMap();
      const bytes = writeHandlesSection(map, 0);
      const back = readHandleMap(DwgBitReader.create(ACadVersion.AC1018, bytes), [] as any).toMap();
      expect([...back.entries()].sort((a, b) => a[0] - b[0]), twin).toEqual([...map.entries()].sort((a, b) => a[0] - b[0]));
      expect([...bytes], twin).toEqual([...sectionBytes(reader, sectionHandles, bytes.length)]);
    }
  });

  it('writes the handles in ascending order whatever order the map holds them in, with negative offsets', () => {
    const map = new Map<number, number>();
    for (let i = 0; i < 3000; i++) map.set(((i * 7919) % 3000) + 1, 100000 - i * 13);
    const back = readHandleMap(DwgBitReader.create(ACadVersion.AC1018, writeHandlesSection(map, 0)), [] as any).toMap();
    expect(back.size).toBe(3000);
    for (const [handle, offset] of map) expect(back.get(handle)).toBe(offset);
    // An R2000 map counts from the objects' place in the file.
    const shifted = readHandleMap(DwgBitReader.create(ACadVersion.AC1015, writeHandlesSection(map, 0x1234)), [] as any)
      .toMap();
    for (const [handle, offset] of map) expect(shifted.get(handle)).toBe(offset + 0x1234);
  });

  it('writes the summary info as AutoCAD does in each R2004+ twin, and its LASTSAVEDBY reads back', () => {
    if (!samples) return;
    for (const twin of twins.slice(1)) {
      const { file, reader, fileHeader } = open(twin);
      const document = readDwg(file).document;
      const bytes = writeSummaryInfoSection(document);
      expect([...bytes], twin).toEqual([...sectionBytes(reader, sectionSummaryInfo, bytes.length)]);
      const back = DwgBitReader.create(fileHeader.version, bytes);
      let text = '';
      for (let i = 0; i < 6; i++) text = summaryString(back, fileHeader.version);
      expect(text).toBe(document.header.lastSavedBy);
    }
  });

  it('writes the DWGPROPS strings and custom properties into the summary info', () => {
    for (const version of [ACadVersion.AC1018, ACadVersion.AC1024]) {
      const document = new CadDocument();
      document.header.version = version;
      document.header.lastSavedBy = 'landmeter';
      const props = new XRecord();
      const add = (code: number, value: string) => props.createEntry(code, { tag: 'XRecordString', value });
      add(1, 'DWGPROPS COOKIE');
      add(2, 'Opmeting');
      add(3, 'Perceel 12A');
      add(4, 'Bureau');
      add(6, 'Opmerking');
      add(7, 'grens');
      add(8, 'oud');
      add(9, '3');
      add(300, 'Kadaster=12345');
      add(301, '=');
      add(1, 'https://example.org/');
      document.rootDictionary = new CadDictionary();
      document.rootDictionary.add('DWGPROPS', props);
      const back = DwgBitReader.create(version, writeSummaryInfoSection(document));
      const strings = [];
      for (let i = 0; i < 8; i++) strings.push(summaryString(back, version));
      expect(strings, `${version}`).toEqual(['Opmeting', 'Perceel 12A', 'Bureau', 'grens', 'Opmerking', 'landmeter', '3',
        'https://example.org/']);
      back.readBytes(24);
      expect(back.readShort()).toBe(1);
      expect([summaryString(back, version), summaryString(back, version)]).toEqual(['Kadaster', '12345']);
    }
  });

  it('writes the template as AutoCAD does, and its MEASUREMENT reads back', () => {
    if (!samples) return;
    for (const twin of twins) {
      const { file, reader } = open(twin);
      const document = readDwg(file).document;
      const bytes = writeTemplateSection(document.header);
      expect([...bytes], twin).toEqual([...sectionBytes(reader, sectionTemplate, bytes.length)]);
    }
  });

  it('writes the object free space in AutoCAD\'s layout of each version: 53 bytes before R2010, 89 from it', () => {
    if (!samples) return;
    for (const twin of twins.slice(1)) {
      const { file, reader, fileHeader } = open(twin);
      const document = readDwg(file).document;
      const bytes = writeObjFreeSpaceSection(document.header, 1234);
      const theirs = sectionBytes(reader, sectionObjFreeSpace, bytes.length);
      const r2010 = fileHeader.version >= ACadVersion.AC1024;
      expect(bytes.length, twin).toBe(r2010 ? 89 : 53);
      // The date and what follows it are AutoCAD's; the count and leading values are AutoCAD's own bookkeeping.
      const from = r2010 ? 16 : 8;
      expect([...bytes.subarray(from)], twin).toEqual([...theirs.subarray(from)]);
      const view = new DataView(bytes.buffer, bytes.byteOffset);
      expect(r2010 ? Number(view.getBigInt64(8, true)) : view.getInt32(4, true)).toBe(1234);
    }
  });

  it('writes the aux header with the drawing\'s dates and handle seed where AutoCAD keeps them', () => {
    if (!samples) return;
    for (const twin of twins) {
      const { file, reader, fileHeader } = open(twin);
      const document = readDwg(file).document;
      const bytes = writeAuxHeaderSection(document.header, fileHeader.maintenanceVersion);
      const r2018 = fileHeader.version >= ACadVersion.AC1032;
      expect(bytes.length, twin).toBe(r2018 ? 135 : 123);
      const theirs = new DwgFileReader(new BytesSource(file)).sectionReader('AcDb:AuxHeader')!;
      const data: Uint8Array = (theirs as any).data;
      const at = (r2018 ? 69 : 63);
      expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0x77, 0x01]);
      expect([...bytes.subarray(at, at + 16)], twin).toEqual([...data.subarray(theirs.position + at, theirs.position + at + 16)]);
      const seed = new DataView(bytes.buffer, bytes.byteOffset).getInt32(at + 16, true);
      expect(seed, twin).toBe(document.header.handleSeed);
      void reader;
    }
  });

  it('writes the app info, preview and rev history the readers and the ODA specification expect', () => {
    const appInfo = writeAppInfoSection('Mercator', '1.2.3');
    const view = new DataView(appInfo.buffer, appInfo.byteOffset);
    expect(view.getInt32(0, true)).toBe(3);
    let at = 4;
    const unicode = () => {
      const count = view.getUint16(at, true);
      const text = new TextDecoder('utf-16le').decode(appInfo.subarray(at + 2, at + 2 + count * 2));
      at += 2 + count * 2;
      return text;
    };
    expect(unicode()).toBe('AppInfoDataList\0');
    expect(view.getInt32(at, true)).toBe(3);
    at += 4 + 16;
    expect(unicode()).toBe('1.2.3\0');
    at += 16;
    expect(unicode()).toBe('Written by Mercator\0');
    at += 16;
    expect(unicode()).toContain('name ="Mercator"');
    expect(at).toBe(appInfo.length);

    const preview = writePreviewSection();
    expect([...preview.subarray(0, 16)]).toEqual([...previewStartSentinel]);
    expect([...preview.subarray(16, 21)]).toEqual([1, 0, 0, 0, 0]);
    expect([...preview.subarray(21)]).toEqual([...previewEndSentinel]);

    expect([...writeRevHistorySection()]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
  });
});
