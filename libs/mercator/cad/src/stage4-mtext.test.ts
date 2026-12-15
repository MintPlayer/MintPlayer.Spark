import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACadVersion, BackgroundFillFlags, CadDocument, Color, ColumnType, MText, XYZ, readDwg, readDxf, writeDwg, writeDxf } from './index';

// An MTEXT's extents, background mask and columns as typed fields (annotation and plotting PRD D21), invented values.

const template = () => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;

const made = (columns: boolean): CadDocument => {
  const document = template();
  const text = new MText();
  text.value = 'Invented text';
  text.insertPoint = new XYZ(3, 4, 0);
  text.rectangleWidth = 12;
  text.height = 2;
  text.extentsWidth = 9.5;
  text.extentsHeight = 4.25;
  text.backgroundFillFlags = BackgroundFillFlags.UseBackgroundFillColor;
  text.backgroundColor = Color.fromIndex(3);
  text.backgroundScale = 1.5;
  if (columns) {
    text.columnData.columnType = ColumnType.DynamicColumns;
    text.columnData.width = 5;
    text.columnData.gutter = 0.5;
    text.columnData.heights.push(7, 8);
  }
  text.owner = document.modelSpace()!;
  document.modelSpace()!.entities.push(text);
  return document;
};

const find = (document: CadDocument): MText => document.modelSpace()!.entities.find((entity) => entity instanceof MText) as MText;

describe('MTEXT extents, mask and columns', () => {
  const dwgVersions = [ACadVersion.AC1015, ACadVersion.AC1018, ACadVersion.AC1024, ACadVersion.AC1027, ACadVersion.AC1032];
  const dxfVersions = [ACadVersion.AC1015, ACadVersion.AC1018, ACadVersion.AC1021, ACadVersion.AC1024, ACadVersion.AC1027, ACadVersion.AC1032];

  for (const version of dwgVersions) {
    it(`keeps the extents and mask through DWG ${version}`, () => {
      const document = made(false);
      document.header.version = version;
      const text = find(readDwg(writeDwg(document).data).document);
      expect([text.extentsWidth, text.extentsHeight]).toEqual([9.5, 4.25]);
      if (version >= ACadVersion.AC1018) {
        expect([text.backgroundFillFlags, text.backgroundColor.index, text.backgroundScale]).toEqual([BackgroundFillFlags.UseBackgroundFillColor, 3, 1.5]);
      }
    });
  }

  it('keeps the columns through DWG R2018', () => {
    const document = made(true);
    document.header.version = ACadVersion.AC1032;
    const text = find(readDwg(writeDwg(document).data).document);
    expect([text.columnData.columnType, text.columnData.width, text.columnData.gutter, [...text.columnData.heights]])
      .toEqual([ColumnType.DynamicColumns, 5, 0.5, [7, 8]]);
  });

  for (const version of dxfVersions) {
    it(`keeps the extents, mask and columns through DXF ${version}`, () => {
      const document = made(true);
      document.header.version = version;
      const text = find(readDxf(writeDxf(document).data).document);
      expect([text.extentsWidth, text.extentsHeight]).toEqual([9.5, 4.25]);
      expect([text.columnData.columnType, text.columnData.width, text.columnData.gutter, [...text.columnData.heights]])
        .toEqual([ColumnType.DynamicColumns, 5, 0.5, [7, 8]]);
      if (version >= ACadVersion.AC1018) {
        expect([text.backgroundFillFlags, text.backgroundColor.index, text.backgroundScale]).toEqual([BackgroundFillFlags.UseBackgroundFillColor, 3, 1.5]);
      }
    });
  }
});
