import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACadVersion, CadDocument, PdfUnderlay, PdfUnderlayDefinition, UnderlayDisplayFlags, XY, XYZ, addPdfUnderlay, readDwg, readDxf, writeDwg, writeDxf } from './index';

// An underlay's clip, fade, contrast and flags (annotation and plotting PRD D26), through DWG and DXF, invented values.

const template = () => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
const versions = [ACadVersion.AC1015, ACadVersion.AC1018, ACadVersion.AC1024, ACadVersion.AC1027, ACadVersion.AC1032];

const made = (): CadDocument => {
  const document = template();
  const underlay = addPdfUnderlay(document, document.modelSpace()!, 'invented-sheet.pdf', '2', new XYZ(5, 6, 0), 0.5)!;
  underlay.fade = 30;
  underlay.contrast = 70;
  underlay.flags = UnderlayDisplayFlags.ShowUnderlay | UnderlayDisplayFlags.ClippingOn | UnderlayDisplayFlags.Monochrome;
  underlay.rotation = 0.25;
  underlay.clipBoundaryVertices.push(new XY(1, 2), new XY(11, 2), new XY(11, 12), new XY(1, 12));
  return document;
};

const check = (document: CadDocument) => {
  const underlay = document.modelSpace()!.entities.find((entity) => entity instanceof PdfUnderlay) as PdfUnderlay;
  expect([underlay.fade, underlay.contrast, underlay.flags, underlay.rotation, underlay.xScale]).toEqual([
    30, 70, UnderlayDisplayFlags.ShowUnderlay | UnderlayDisplayFlags.ClippingOn | UnderlayDisplayFlags.Monochrome, 0.25, 0.5,
  ]);
  expect(underlay.clipBoundaryVertices.map((v) => [v.x, v.y])).toEqual([[1, 2], [11, 2], [11, 12], [1, 12]]);
  const definition = underlay.definition as PdfUnderlayDefinition;
  expect([definition.file, definition.page]).toEqual(['invented-sheet.pdf', '2']);
};

describe('PDF underlay settings', () => {
  for (const version of versions) {
    it(`survive DWG ${version}`, () => {
      const document = made();
      document.header.version = version;
      check(readDwg(writeDwg(document).data).document);
    });
    it(`survive DXF ${version}`, () => {
      const document = made();
      document.header.version = version;
      check(readDxf(writeDxf(document).data).document);
    });
  }
});
