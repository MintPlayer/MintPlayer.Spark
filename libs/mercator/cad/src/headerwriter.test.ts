import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  BytesSource,
  CadDocument,
  CadHeader,
  Crc8,
  DwgBitReader,
  DwgFileHeader,
  DwgFileReader,
  DwgHeaderHandles,
  DwgHeaderReader,
  DwgHeaderWriter,
  headerEndSentinel,
  headerStartSentinel,
  readDwg,
  sectionHeader,
} from './index';
import { Encoding } from './generated/__polyglot_std_encoding';

const samples = process.env['MERCATOR_S4_SAMPLES'];

// The handles AutoCAD fills from objects the model does not keep (the material ByLayer and two visual styles); the
// writer finds them by name, and writes 0 when the drawing has none.
const notKept = ['cmaterial', 'interfereobjvs', 'interferevpvs'];

function readBack(bytes: Uint8Array, version: ACadVersion, maintenanceVersion: number, encoding?: Encoding) {
  const fileHeader = new DwgFileHeader(version);
  fileHeader.maintenanceVersion = maintenanceVersion;
  const header = new CadHeader();
  const handles = new DwgHeaderHandles();
  const notifications: any[] = [];
  new DwgHeaderReader(DwgBitReader.create(version, bytes, encoding), fileHeader, header, handles, notifications as any).read();
  return { header, handles, notifications };
}

// The CRC8 after the size and data, seed 0xC0C1, between the two sentinels.
function checkFrame(bytes: Uint8Array) {
  expect([...bytes.subarray(0, 16)]).toEqual([...headerStartSentinel]);
  expect([...bytes.subarray(bytes.length - 16)]).toEqual([...headerEndSentinel]);
  const crcAt = bytes.length - 18;
  expect(Crc8.getCrcValue(0xc0c1, bytes, 16, crcAt - 16)).toBe(bytes[crcAt] | (bytes[crcAt + 1] << 8));
}

describe('DWG header writer (headerwriter.pg, TypeScript build)', () => {
  it('writes each twin\'s header so that it reads back the same, its handles too, behind a valid CRC', () => {
    if (!samples) return;
    for (const twin of ['AC1015', 'AC1018', 'AC1024', 'AC1027', 'AC1032']) {
      const file = new Uint8Array(readFileSync(join(samples, `sample_${twin}.dwg`)));
      const fileReader = new DwgFileReader(new BytesSource(file));
      const fileHeader = fileReader.fileHeader();
      const original = new CadHeader();
      const originalHandles = fileReader.readHeader(original);
      // AutoCAD's own section passes the same frame check.
      const head = fileReader.sectionReader(sectionHeader)!.readBytes(24);
      const size = new DataView(head.buffer, head.byteOffset).getInt32(16, true);
      const extra = (fileHeader.version >= ACadVersion.AC1024 && fileHeader.maintenanceVersion > 3)
        || fileHeader.version >= ACadVersion.AC1032 ? 4 : 0;
      checkFrame(fileReader.sectionReader(sectionHeader)!.readBytes(16 + 4 + extra + size + 2 + 16));
      const document = readDwg(file).document;
      const bytes = new DwgHeaderWriter(document, fileReader.encoding, fileHeader.maintenanceVersion,
        originalHandles.viewportEntityHeaderControlObject ?? 0).write();
      checkFrame(bytes);
      const back = readBack(bytes, fileHeader.version, fileHeader.maintenanceVersion, fileReader.encoding);
      expect(back.notifications, twin).toEqual([]);
      expect(back.header, twin).toEqual(original);
      for (const key of Object.keys(originalHandles)) {
        if (notKept.includes(key)) continue;
        expect((back.handles as any)[key], `${twin} ${key}`).toBe((originalHandles as any)[key]);
      }
    }
  });

  it('writes a new document\'s header in each version so that it reads back the same', () => {
    for (const version of [ACadVersion.AC1015, ACadVersion.AC1018, ACadVersion.AC1024, ACadVersion.AC1027, ACadVersion.AC1032]) {
      const document = new CadDocument();
      document.header.version = version;
      document.header.menuFileName = 'acad';
      document.header.projectName = 'Opmeting é';
      for (const maintenance of [0, 226]) {
        const bytes = new DwgHeaderWriter(document, Encoding.utf8(), maintenance, 0).write();
        checkFrame(bytes);
        const back = readBack(bytes, version, maintenance, Encoding.utf8());
        expect(back.notifications, `${version}`).toEqual([]);
        const expected = Object.assign(new CadHeader(), document.header);
        // PROJECTNAME is an R2004+ variable.
        if (version < ACadVersion.AC1018) expected.projectName = '';
        expect(back.header, `${version} ${maintenance}`).toEqual(expected);
      }
    }
  });

  it('writes AutoCAD\'s values where the reader keeps none: the terminated texts and the undocumented R2007+ values', () => {
    const document = new CadDocument();
    document.header.version = ACadVersion.AC1018;
    const bytes = new DwgHeaderWriter(document, Encoding.utf8(), 104, 0).write();
    // After the size (RL at 16), the data: BD 412148564080.0 (2 + 64 bits), three BD 1.0 (2 bits each), then TV "m"
    // as BS 2 (01, then 8 bits), 'm' and its terminating 0, as AutoCAD writes it.
    const reader = DwgBitReader.create(ACadVersion.AC1018, bytes);
    reader.position = 20;
    expect(reader.readBitDouble()).toBe(412148564080.0);
    for (let i = 0; i < 3; i++) expect(reader.readBitDouble()).toBe(1);
    expect(reader.readBitShort()).toBe(2);
    expect(reader.readByte()).toBe(0x6d);
    expect(reader.readByte()).toBe(0);
    // Three empty texts, then BL 0 and BL 0 (ACadSharp writes 24 first).
    for (let i = 0; i < 3; i++) expect(reader.readBitShort()).toBe(0);
    expect(reader.readBitLong()).toBe(0);
    expect(reader.readBitLong()).toBe(0);
  });
});
