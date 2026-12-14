import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addSurveyPoints,
  isSurveyPoint,
  labelLayersOf,
  pointMarksOf,
  pointQualityOf,
  readCadFile,
  readDwg,
  readDxf,
  readKeyValues,
  SURVEY_APP,
  surveyPointOf,
  writeDwg,
  writeDxf,
  type CadDocument,
  type ImportedPoint,
} from './index';

// docs/mercator_survey_upload_PRD.md D1: Upload makes a drawing of a survey by filling the new-drawing template.

const template = (): CadDocument => readCadFile(new Uint8Array(readFileSync(join(__dirname, '../templates/new-drawing.dxf')))).document;
const NAMES = { number: 'Point numbers', height: 'Point heights', code: 'Point codes' };
const point = (number: string, x: number, more: Partial<ImportedPoint> = {}): ImportedPoint => ({ number, code: '', height: 12.5, x, y: 170000, ...more });

const drawn = (document: CadDocument) =>
  document
    .modelSpace()!
    .entities.filter(isSurveyPoint)
    .map((insert) => {
      const values = readKeyValues(insert, SURVEY_APP);
      return { ...surveyPointOf(insert), x: insert.insertPoint.x, y: insert.insertPoint.y, quality: pointQualityOf(values), marks: pointMarksOf(values), labels: insert.attributes.map((label) => label.layer?.name) };
    });

describe('addSurveyPoints', () => {
  it.each([
    ['DXF', (document: CadDocument) => readDxf(writeDxf(document).data).document],
    ['DWG', (document: CadDocument) => readDwg(writeDwg(document).data).document],
  ])('fills the template with points that are all there in a %s', (_, roundTrip) => {
    const document = template();
    const points = [point('1', 150000, { code: 'gb', quality: { fixed: null, horizontal: 0.012, vertical: 0.02 } }), point('2', 150001, { height: null, doubts: ['station', 'code'] })];
    expect(addSurveyPoints(document, points, NAMES)).toEqual({ added: 2, renumbered: [], same: [] });

    const read = roundTrip(document);
    const [first, second] = drawn(read);
    expect(first).toMatchObject({ number: '1', code: 'gb', height: 12.5, x: 150000, y: 170000, quality: { fixed: null, horizontal: 0.012, vertical: 0.02 } });
    expect(second).toMatchObject({ number: '2', code: '', height: null, x: 150001, quality: null });
    expect([first.marks.run, first.marks.doubts, second.marks.run, second.marks.doubts]).toEqual([1, undefined, 1, ['station', 'code']]);
    expect(first.labels).toEqual(['Point numbers', 'Point heights', 'Point codes']);
    expect(Object.fromEntries(Object.entries(labelLayersOf(read)).map(([label, layer]) => [label, layer.name]))).toEqual(NAMES);
  });

  it('gives a number that comes twice another one, and adds a point that is there twice once', () => {
    const document = template();
    const points = [point('7', 150000), point('7', 150003), point('8', 150005), point('8', 150005.001), point('', 150009)];
    expect(addSurveyPoints(document, points, NAMES)).toEqual({ added: 4, renumbered: [['7', '1']], same: ['8'] });
    expect(drawn(document).map(({ number }) => number)).toEqual(['7', '1', '8', '2']);
  });

  it('calls points without a code no survey to draw lines of, and takes a free name for a layer', () => {
    const document = template();
    const zero = document.layer('0')!.name;
    addSurveyPoints(document, [point('1', 150000)], { ...NAMES, number: zero });
    expect(drawn(document)[0].marks.run).toBeUndefined();
    expect(labelLayersOf(document).number?.name).toBe('0_');
  });

  it('gives every object a handle of its own', () => {
    const document = template();
    addSurveyPoints(document, [point('1', 150000), point('2', 150001)], NAMES);
    const inserts = document.modelSpace()!.entities.filter(isSurveyPoint);
    const handles = [...inserts, ...inserts.flatMap((insert) => insert.attributes), ...document.layers.entries(), ...document.appIds.entries(), ...document.blockRecords.entries()].map(({ handle }) => handle);
    expect(new Set(handles).size).toBe(handles.length);
    expect(Math.max(...handles)).toBeLessThan(document.header.handleSeed);
  });
});
