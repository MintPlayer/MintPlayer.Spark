import { isSurveyPoint, labelLayersOf, LwPolyline, pointMarksOf, pointQualityOf, readDwg, readDxf, readKeyValues, SURVEY_APP, surveyCodesOf, surveyPointOf, toRecords, writeDwg, writeDxf, type CadDocument, type ImportedPoint } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { newDrawingBytes } from '../../repo-files-test-kit';
import { NO_USES } from '../styles/style-uses';
import { hexOf } from '../styles/styles-host';
import { documentInMemory, documentOfMemory } from './drawing-in-memory';
import { importPoints } from './import-points';
import { codeLibrary, keptOf } from './survey-codes.testing';

// docs/mercator_survey_upload_PRD.md D1 and docs/mercator_field_data_PRD.md D5: Upload fills the new-drawing template as the import window fills an open
// drawing, and all of it is in the file that is written.

const NAMES = { number: 'Point numbers', height: 'Point heights', code: 'Point codes' };
const point = (number: string, x: number, more: Partial<ImportedPoint> = {}): ImportedPoint => ({ number, code: '', height: 12.5, x, y: 170000, ...more });

async function filled(points: readonly ImportedPoint[], codes: ReturnType<typeof codeLibrary> | null = null): Promise<CadDocument> {
  const { host, model } = documentInMemory(readDxf(newDrawingBytes()).document);
  const draw = codes === null ? null : { codes: keptOf(codes, []), uses: NO_USES };
  await importPoints(host, { type: 'importPoints', seq: 1, owner: model, points, existing: 'renumber', draw, current: [], pointLabels: NAMES });
  return documentOfMemory(host);
}

describe('a drawing in memory', () => {
  it.each([
    ['DXF', (document: CadDocument) => readDxf(writeDxf(document).data).document],
    ['DWG', (document: CadDocument) => readDwg(writeDwg(document).data).document],
  ])('has its points, their marks and the lines of their codes in a %s', async (_, roundTrip) => {
    const points = [
      point('1', 150000, { code: 'gbs', quality: { fixed: null, horizontal: 0.012, vertical: 0.02 } }),
      point('2', 150001, { code: 'gb', doubts: ['station', 'code'] }),
      point('3', 150002, { code: 'gbe', y: 170005 }),
      point('4', 150009, { height: null }),
    ];
    const read = roundTrip(await filled(points, codeLibrary('Office', 'gb')));
    const shapes = read.modelSpace()!.entities;
    const drawn = shapes.filter(isSurveyPoint).map((insert) => {
      const values = readKeyValues(insert, SURVEY_APP);
      return { ...surveyPointOf(insert), x: insert.insertPoint.x, quality: pointQualityOf(values), marks: pointMarksOf(values), labels: insert.attributes.map((label) => label.layer?.name) };
    });
    expect(drawn[0]).toMatchObject({ number: '1', code: 'gbs', height: 12.5, x: 150000, quality: { fixed: null, horizontal: 0.012, vertical: 0.02 }, marks: { run: 1 } });
    expect(drawn[1]).toMatchObject({ number: '2', quality: null, marks: { run: 1, doubts: ['station', 'code'] } });
    expect(drawn[3]).toMatchObject({ number: '4', height: null });
    expect(drawn[0].labels).toEqual(['Point numbers', 'Point heights', 'Point codes']);
    expect(Object.fromEntries(Object.entries(labelLayersOf(read)).map(([label, layer]) => [label, layer.name]))).toEqual(NAMES);

    const [line] = shapes.filter((shape) => shape instanceof LwPolyline);
    expect(line.vertices.map(({ location }) => [location.x, location.y])).toEqual([[150000, 170000], [150001, 170000], [150002, 170005]]);
    // The drawing keeps the codes it was drawn with, so its lines can be drawn again (surveying PRD D16).
    expect(surveyCodesOf(toRecords(read).records, hexOf(read.rootDictionary!.handle))).toMatchObject([{ name: 'Office', runs: [1] }]);
  });

  it('gives a number that comes twice another one, and adds a point that is there twice once', async () => {
    const document = await filled([point('7', 150000), point('7', 150003), point('8', 150005), point('8', 150005.001), point('', 150009)]);
    const numbers = document.modelSpace()!.entities.filter(isSurveyPoint).map((insert) => surveyPointOf(insert)!.number);
    expect(numbers).toHaveLength(4);
    expect(new Set(numbers).size).toBe(4);
    expect(numbers).toEqual(expect.arrayContaining(['7', '8']));
  });
});
