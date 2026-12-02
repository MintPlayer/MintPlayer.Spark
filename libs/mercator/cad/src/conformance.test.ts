import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ACadVersion, DwgWriterConfiguration, DxfWriterConfiguration, readDwg, readDxf, writeDwg, writeDxf } from './index';

// S4's conformance check (docs/mercator_PRD.md D9): the TypeScript build writes every sample of the S4 corpus, as each
// target D9 offers, to the same bytes as the C# build. AcadRoundTripTests (apps/Mercator/Mercator.Tests) writes the
// golden from the C# build (SPARK_UPDATE_GOLDEN=1) and checks what those files keep.
const conformance = join(__dirname, '..', 'conformance');

const targets: [string, ACadVersion, boolean][] = [
  ['DWG R2000', ACadVersion.AC1015, true],
  ['DWG 2004', ACadVersion.AC1018, true],
  ['DWG 2010', ACadVersion.AC1024, true],
  ['DWG 2013', ACadVersion.AC1027, true],
  ['DWG 2018', ACadVersion.AC1032, true],
  ['DXF R2000', ACadVersion.AC1015, false],
  ['DXF 2018', ACadVersion.AC1032, false],
];

// A zip's entries by name: its central directory, each entry stored (0) or deflated (8).
function unzip(zip: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(at + 10);
    const compressedSize = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const data = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const stored = zip.subarray(data, data + compressedSize);
    entries.set(name, method === 0 ? Buffer.from(stored) : inflateRawSync(stored));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

describe('S4 conformance (TypeScript build)', () => {
  it('writes every sample, as every target, to the bytes the C# build writes', () => {
    const samples = [...unzip(readFileSync(join(conformance, 's4-samples.zip')))].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    expect(samples.length).toBe(42);
    const lines: string[] = [];
    for (const [name, bytes] of samples) {
      for (const [target, version, dwg] of targets) {
        // A fresh read per target: a writer may change the document it writes.
        const document = readDxf(new Uint8Array(bytes)).document;
        document.header.version = version;
        let written: Uint8Array;
        try {
          written = dwg ? writeDwg(document, new DwgWriterConfiguration()).data
            : writeDxf(document, false, new DxfWriterConfiguration()).data;
        } catch {
          continue;
        }
        lines.push(`${name} | ${target} | ${written.length} | ${createHash('sha256').update(written).digest('hex')}`);
      }
    }
    const golden = readFileSync(join(conformance, 's4-written.golden.txt'), 'utf8').replace(/\r\n/g, '\n');
    // Line by line, so a failure names the files that differ.
    expect(lines).toEqual(golden.trimEnd().split('\n'));
  });

  it('repairs the samples whose header names a missing entry, so that their DWG keeps every name', () => {
    // 33 of the 42 name $DIMSTYLE ISO-25 without the style (ezdxf's minimal setup); the owner's real files name none
    // (headerrepair.test.ts, PRD §5.6). Before the repair our DWG writer wrote a null handle for it.
    const names = (h: any) => [h.currentLayerName, h.currentLineTypeName, h.currentTextStyleName,
      h.currentDimensionStyleName, h.dimensionTextStyleName].map((n: string) => n.toUpperCase());
    let repaired = 0;
    for (const [name, bytes] of unzip(readFileSync(join(conformance, 's4-samples.zip')))) {
      const read = readDxf(new Uint8Array(bytes));
      if (read.notifications.some(n => n.message.startsWith("The header's"))) repaired++;
      const back = readDwg(writeDwg(read.document, new DwgWriterConfiguration()).data);
      expect([name, ...names(back.document.header)]).toEqual([name, ...names(read.document.header)]);
      expect([name, back.notifications.some(n => n.message.startsWith("The header's"))]).toEqual([name, false]);
    }
    expect(repaired).toBe(33);
  });
});
