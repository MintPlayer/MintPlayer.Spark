import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACadVersion, DwgWriterConfiguration, DxfWriterConfiguration, readDwg, readDxf, writeDwg, writeDxf } from './index';
import { unzip } from './testing/zip';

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

describe('S4 conformance (TypeScript build)', () => {
  const golden = readFileSync(join(conformance, 's4-written.golden.txt'), 'utf8').replace(/\r\n/g, '\n').trimEnd().split('\n');

  it('has a golden line for the targets below, and for no other', () => {
    expect([...new Set(golden.map((line) => line.split(' | ')[1]))].sort()).toEqual(targets.map(([target]) => target).sort());
  });

  // A test for each target: all 294 files in one took 10 to 18 s on CI, and past its 30 s when every project ran beside it (2026-12-31).
  it.each(targets)('writes every sample as %s to the bytes the C# build writes', (target, version, dwg) => {
    const samples = [...unzip(readFileSync(join(conformance, 's4-samples.zip')))].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    expect(samples.length).toBe(42);
    const lines: string[] = [];
    for (const [name, bytes] of samples) {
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
    // Line by line, so a failure names the files that differ.
    expect(lines).toEqual(golden.filter((line) => line.split(' | ')[1] === target));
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
