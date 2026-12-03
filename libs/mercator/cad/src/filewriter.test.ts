import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  BytesSource,
  Crc32,
  Crc8,
  DwgCheckSumCalculator,
  DwgFileHeaderAC15,
  DwgFileHeaderAC18,
  DwgFileReader,
  DwgFileWriterAC18,
  DwgSectionData,
  fileHeaderEndSentinel,
  objectsOffsetAC15,
  sectionAcDbObjects,
  sectionAppInfo,
  sectionAuxHeader,
  sectionClasses,
  sectionHandles,
  sectionHeader,
  sectionObjFreeSpace,
  sectionPreview,
  sectionRevHistory,
  sectionSummaryInfo,
  sectionTemplate,
  writeFileAC15,
} from './index';

const samples = process.env['MERCATOR_S4_SAMPLES'];
const twin = (name: string) => new Uint8Array(readFileSync(join(samples!, `sample_${name}.dwg`)));

// A fixed pseudo-random sequence, so a failure repeats; `range` makes it compressible.
const noise = (length: number, seed: number, range = 256) => {
  const out = new Uint8Array(length);
  let state = seed >>> 0;
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = (state >>> 24) % range;
  }
  return out;
};
const u32 = (data: Uint8Array, at: number) => new DataView(data.buffer, data.byteOffset).getUint32(at, true);

// Every check a reader could make on an R2004+ container: the metadata's CRC32, and each page's checksums. It is run
// on AutoCAD's own files first, so it checks what AutoCAD writes and not what we think it writes.
function checkContainerAC18(data: Uint8Array, label: string) {
  const metadata = data.slice(0x80, 0x80 + 0x6c);
  Crc32.decryptInPlace(metadata);
  expect(String.fromCharCode(...metadata.subarray(0, 11)), label).toBe('AcFssFcAJMB');
  const stored = u32(metadata, 0x68);
  metadata.fill(0, 0x68, 0x6c);
  expect(Crc32.finish(Crc32.update(Crc32.start(0), metadata, 0, 0x6c)), `${label} metadata CRC`).toBe(stored);
  const header = new DwgFileReader(new BytesSource(data)).fileHeader() as DwgFileHeaderAC18;
  let pages = 0;
  for (const [number, record] of header.records.entries()) {
    const at = record.seeker;
    const type = u32(data, at);
    if (type === 0x4163003b || type === 0x41630e3b) {
      const head = data.slice(at, at + 20);
      const checksum = u32(head, 16);
      head.fill(0, 16, 20);
      const compressed = u32(head, 8);
      const sum = DwgCheckSumCalculator.calculate(DwgCheckSumCalculator.calculate(0, head, 0, 20), data, at + 20, compressed);
      expect(sum, `${label} system page ${number}`).toBe(checksum);
    } else {
      const mask = (0x4164536b ^ at) >>> 0;
      const head = data.slice(at, at + 32);
      const view = new DataView(head.buffer);
      for (let i = 0; i < 32; i += 4) view.setUint32(i, (view.getUint32(i, true) ^ mask) >>> 0, true);
      expect(view.getUint32(0, true), `${label} page ${number} type`).toBe(0x4163043b);
      const compressed = view.getUint32(8, true);
      const checksum = view.getUint32(24, true);
      const oda = view.getUint32(28, true);
      expect(DwgCheckSumCalculator.calculate(0, data, at + 32, compressed), `${label} page ${number} data checksum`).toBe(oda);
      view.setUint32(24, 0, true);
      expect(DwgCheckSumCalculator.calculate(oda, head, 0, 32), `${label} page ${number} checksum`).toBe(checksum);
      pages++;
    }
  }
  return pages;
}

// The R2000 file header's CRC8, from the start of the file, seed 0xC0C1.
function checkContainerAC15(data: Uint8Array, label: string) {
  const count = u32(data, 0x15);
  const end = 0x19 + count * 9;
  expect(Crc8.getCrcValue(0xc0c1, data, 0, end), `${label} header CRC`).toBe(data[end] | (data[end + 1] << 8));
  expect([...data.subarray(end + 2, end + 18)], label).toEqual([...fileHeaderEndSentinel]);
}

// A section's bytes as the reader finds them.
function sectionBytes(reader: DwgFileReader, name: string, length: number) {
  const section = reader.sectionReader(name);
  expect(section, name).not.toBeNull();
  return section!.readBytes(length);
}

describe('DWG file writer (filewriter.pg, TypeScript build)', () => {
  it('checks AutoCAD\'s own containers the way it checks ours', () => {
    if (!samples) return;
    checkContainerAC15(twin('AC1015'), 'sample_AC1015');
    for (const name of ['AC1018', 'AC1024', 'AC1027', 'AC1032']) {
      expect(checkContainerAC18(twin(name), `sample_${name}`)).toBeGreaterThan(40);
    }
  });

  it('writes an R2000 file whose locator records find each section, behind a valid header', () => {
    const sections = [
      DwgSectionData.compressed(sectionHeader, noise(600, 1)),
      DwgSectionData.compressed(sectionClasses, noise(300, 2)),
      DwgSectionData.compressed(sectionAuxHeader, noise(123, 3)),
      DwgSectionData.compressed(sectionPreview, noise(40, 4)),
      DwgSectionData.compressed(sectionAcDbObjects, noise(5000, 5)),
      DwgSectionData.compressed(sectionHandles, noise(200, 6)),
      DwgSectionData.compressed(sectionTemplate, Uint8Array.of(0, 0, 1, 0)),
    ];
    const data = writeFileAC15(ACadVersion.AC1015, 30, sections);
    checkContainerAC15(data, 'ours');
    const reader = new DwgFileReader(new BytesSource(data));
    const header = reader.fileHeader() as DwgFileHeaderAC15;
    expect(header.version).toBe(ACadVersion.AC1015);
    // AuxHeader and the preview come right after the 0x61 bytes of header, as in AutoCAD's twin.
    expect(header.records.get(5)!.seeker).toBe(0x61);
    expect(header.previewAddress).toBe(0x61 + 123);
    expect(objectsOffsetAC15(sections)).toBe(0x61 + 123 + 40 + 600 + 300);
    // No ObjFreeSpace: a record at 0 of size 0, as AutoCAD writes it.
    expect(header.records.get(3)!.seeker).toBe(0);
    expect(header.records.get(3)!.size).toBe(0);
    for (const section of sections.filter(s => s.name !== sectionPreview && s.name !== sectionAcDbObjects)) {
      expect(sectionBytes(reader, section.name, section.data.length), section.name).toEqual(section.data);
    }
  });

  for (const version of [ACadVersion.AC1018, ACadVersion.AC1032]) {
    it(`writes an R2004+ file (version ${version}) whose section map finds each section, its checksums valid`, () => {
      const objects = new Uint8Array(0x7400 * 2 + 0x1000);
      objects.set(noise(0x7400 * 2, 7, 8), 0);
      // The last 0x1000 bytes are zeros: that page is not written, and the reader fills it in.
      const withTail = noise(0x7400 + 10, 8, 16);
      const sections = [
        DwgSectionData.stored(sectionSummaryInfo, noise(63, 9), 0x80),
        DwgSectionData.stored(sectionPreview, noise(1548, 10), 0x400),
        DwgSectionData.stored(sectionAppInfo, noise(718, 11), 0x80),
        DwgSectionData.compressed(sectionRevHistory, Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0)),
        DwgSectionData.compressed(sectionAcDbObjects, objects),
        DwgSectionData.compressed(sectionObjFreeSpace, noise(53, 12)),
        DwgSectionData.compressed(sectionTemplate, new Uint8Array(4)),
        DwgSectionData.compressed(sectionHandles, withTail),
        DwgSectionData.compressed(sectionClasses, noise(3720, 13, 4)),
        DwgSectionData.compressed(sectionAuxHeader, noise(123, 14)),
        DwgSectionData.compressed(sectionHeader, noise(630, 15, 4)),
      ];
      const data = DwgFileWriterAC18.write(version, 104, 30, sections);
      // 12 data pages: the objects' all-zero third page and the template's zeros are left for the reader to fill in.
      expect(checkContainerAC18(data, 'ours')).toBe(12);
      const reader = new DwgFileReader(new BytesSource(data));
      const header = reader.fileHeader() as DwgFileHeaderAC18;
      expect(header.version).toBe(version);
      expect(reader.notifications.length).toBe(0);
      expect(header.maintenanceVersion).toBe(104);
      // AutoCAD's ids, and its system pages: the section map then the page map, after the 12 data pages.
      const ids = [...header.descriptors.values()].map(d => `${d.name}:${d.sectionId}`);
      expect(ids).toEqual([':0', 'AcDb:AppInfo:11', 'AcDb:Preview:10', 'AcDb:SummaryInfo:9', 'AcDb:RevHistory:8',
        'AcDb:AcDbObjects:7', 'AcDb:ObjFreeSpace:6', 'AcDb:Template:5', 'AcDb:Handles:4', 'AcDb:Classes:3',
        'AcDb:AuxHeader:2', 'AcDb:Header:1']);
      expect([header.sectionMapId, header.sectionPageMapId, header.sectionArrayPageSize, header.sectionAmount, header.lastPageId])
        .toEqual([13, 14, 14, 14, 14]);
      expect(header.descriptors.get(sectionTemplate)!.pageCount).toBe(0);
      expect(header.descriptors.get(sectionAcDbObjects)!.pageCount).toBe(2);
      expect(header.descriptors.get(sectionPreview)!.maxPageSize).toBe(2048);
      expect(header.descriptors.get(sectionSummaryInfo)!.maxPageSize).toBe(128);
      // The preview, summary info and app info addresses point at their pages' data.
      const summary = header.descriptors.get(sectionSummaryInfo)!.pages[0];
      expect(summary.seeker).toBe(0x100);
      expect(header.summaryInfoAddr).toBe(0x120);
      expect(header.previewAddress).toBe(header.descriptors.get(sectionPreview)!.pages[0].seeker + 0x20);
      // The second copy of the metadata ends the file.
      expect(Number(header.secondHeaderAddr) + 0x6c).toBe(data.length);
      for (const section of sections) {
        expect(sectionBytes(reader, section.name, section.data.length), section.name).toEqual(section.data);
      }
    });
  }

  it('writes a stored page byte for byte as AutoCAD does: the twin\'s summary info page', () => {
    if (!samples) return;
    const file = twin('AC1018');
    // The twin's first page: the summary info, 128 bytes behind its 32-byte header at 0x100.
    const summary = file.slice(0x120, 0x120 + 128);
    const data = DwgFileWriterAC18.write(ACadVersion.AC1018, 104, 30, [DwgSectionData.stored(sectionSummaryInfo, summary, 0x80)]);
    expect([...data.subarray(0x100, 0x100 + 160)]).toEqual([...file.subarray(0x100, 0x100 + 160)]);
  });

  it('refuses the versions it does not write: R14 and R2007', () => {
    expect(() => writeFileAC15(ACadVersion.AC1014, 30, [])).toThrow(/not supported/);
    expect(() => DwgFileWriterAC18.write(ACadVersion.AC1021, 0, 30, [])).toThrow(/not supported/);
  });
});
