import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  AppId,
  BlockRecord,
  COMMENT_APP,
  Insert,
  keptSurvey,
  Line,
  PartEncoder,
  PointIndex,
  pointQualityOf,
  readDwg,
  readDxf,
  readKeyValues,
  readText,
  setPointQuality,
  surveyOfCell,
  surveyToKeep,
  setSurveyPoint,
  SURVEY_APP,
  writeDwg,
  writeDxf,
  writeText,
  XYZ,
  type CadDocument,
  type CadObject,
  type Entity,
  type PointQuality,
} from './index';

// How well a point was measured (docs/mercator_surveying_PRD.md D30): extended data on its INSERT.

const QUALITY: PointQuality = { fixed: false, horizontal: 0.012, vertical: 0.02 };

/** A new drawing that registers the application id `name`. */
function drawing(name: string): { document: CadDocument; app: AppId } {
  const { document } = readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf'))));
  document.header.handleSeed = 0x20000;
  document.header.version = ACadVersion.AC1032;
  const app = Object.assign(new AppId(name), { handle: 0x10001 });
  document.appIds.add(app);
  return { document, app };
}

/** Adds an entity to the model space, on the layer 0. */
function draw(document: CadDocument, entity: Entity): void {
  const space = document.modelSpace()!;
  entity.owner = space;
  entity.layer = document.layers.get('0')!;
  space.entities.push(entity);
}

function survey(quality: PointQuality | null): { document: CadDocument; insert: Insert; app: AppId } {
  const { document, app } = drawing(SURVEY_APP);
  const block = Object.assign(new BlockRecord('SURVEYPOINT'), { handle: 0x10002 });
  document.blockRecords.add(block);
  const insert = new Insert();
  insert.handle = 0x10003;
  insert.block = block;
  insert.insertPoint = new XYZ(10, 20, 0);
  setSurveyPoint(insert, { number: '7', code: 'gb', height: null }, { height: 1, layers: {} });
  setPointQuality(insert, quality);
  insert.attributes.forEach((attribute, i) => Object.assign(attribute, { handle: 0x10004 + i, owner: insert, layer: document.layers.get('0') }));
  draw(document, insert);
  return { document, insert, app };
}

const formats: [string, (document: CadDocument) => CadDocument][] = [
  ['DWG', (document) => readDwg(writeDwg(document).data).document],
  ['DXF', (document) => readDxf(writeDxf(document).data).document],
];

describe('the quality of a survey point', () => {
  it('leaves out what the file did not say, and takes the group away without any', () => {
    const { insert } = survey({ fixed: null, horizontal: 0.01, vertical: null });
    expect([...readKeyValues(insert, SURVEY_APP)]).toEqual([['horizontal', 0.01]]);
    expect(pointQualityOf(readKeyValues(insert, SURVEY_APP))).toEqual({ fixed: null, horizontal: 0.01, vertical: null });
    setPointQuality(insert, null);
    expect(pointQualityOf(readKeyValues(insert, SURVEY_APP))).toBeNull();
  });

  it.each(formats)('is there again in a %s', (_, roundTrip) => {
    const read = roundTrip(survey(QUALITY).document).modelSpace()!.entities[0];
    expect(pointQualityOf(readKeyValues(read, SURVEY_APP))).toEqual(QUALITY);
  });

  it('is in the index, by the name of its application id, and in what is kept of a cell', () => {
    const { insert, app } = survey(QUALITY);
    const names = new Map([[app.handle.toString(16), SURVEY_APP]]);
    const records = new PartEncoder().entity(insert, 1);
    const text = records.map((record) => JSON.stringify(record)).join('\n');
    const kept = surveyOfCell(text, 'c', names);
    expect(kept.points[0].quality).toEqual(QUALITY);
    expect(keptSurvey(surveyToKeep(kept), 'c')).toEqual(kept);

    const index = new PointIndex(() => names);
    index.note(records.map(([handle, record]) => ({ op: 'put', handle, record })));
    expect(index.byNumber('7')[0].quality).toEqual(QUALITY);
  });
});

// A comment on a shape is written under an application id too: the writers find the table's record by its name.
describe('a comment on a shape', () => {
  it.each(formats)('is there again in a %s', (_, roundTrip) => {
    const { document } = drawing(COMMENT_APP);
    const line = new Line();
    line.handle = 0x10003;
    line.endPoint = new XYZ(1, 0, 0);
    writeText(line, COMMENT_APP, 'a pole');
    draw(document, line);
    expect(readText(roundTrip(document).modelSpace()!.entities[0] as CadObject, COMMENT_APP)).toBe('a pole');
  });

  it('is left out of a DWG that does not register its application, which keeps the rest', () => {
    const { document } = drawing('OTHER');
    const line = new Line();
    line.handle = 0x10003;
    line.endPoint = new XYZ(1, 0, 0);
    writeText(line, COMMENT_APP, 'a pole');
    writeText(line, 'OTHER', 'kept');
    draw(document, line);
    const read = readDwg(writeDwg(document).data).document.modelSpace()!.entities[0];
    expect(read.extendedData?.map((data) => data.appId.name)).toEqual(['OTHER']);
  });
});
