import { DEFAULT_DRAWING_SCALE } from './drawing-scale';
import { BlockRecord } from './generated/blocks/blockrecord';
import { AppId } from './generated/cadobject';
import type { CadDocument } from './generated/document';
import { Layer } from './generated/tables/layer';
import { LAYER_APP, SURVEY_APP } from './mercator-xdata';
import { nextNumber } from './point-numbers';
import { planPointImport, type ImportedPoint, type PointImportPlan } from './point-import';
import {
  labelLayersOf,
  markLabelLayer,
  POINT_LABELS,
  pointLabelHeight,
  setPointMarks,
  setPointQuality,
  SURVEY_POINT_BLOCK,
  surveyPointInsert,
  surveyPointShapes,
  type PointLabel,
  type PointLabelStyle,
} from './survey-points';

// A drawing made of a survey (docs/mercator_survey_upload_PRD.md D1): the points go into a document that has none, such as the
// new-drawing template, which is then written and imported as any drawing. An open drawing gets them through a command instead, which
// knows what is in it and can be undone (the viewer's import of points).

/** Points this close stand at the same place, in metres: one point in two files, whose last decimals were rounded twice. */
const SAME_PLACE = 0.005;

/** What became of the numbers, for who reads the result: the import in an open drawing says the same. */
export type SurveyDrawn = Pick<PointImportPlan, 'renumbered' | 'same'> & { readonly added: number };

/**
 * Adds the points to the model space of a document without points, in metres, with their marks and their labels on layers of their own,
 * which `names` calls. A number that comes twice is given another, and a point that is there twice comes once. The points with a code
 * are one survey: the lines of their codes are drawn from them as one.
 */
export function addSurveyPoints(document: CadDocument, points: readonly ImportedPoint[], names: Readonly<Record<PointLabel, string>>): SurveyDrawn {
  const space = document.modelSpace();
  const layer = document.layer('0');
  if (space === null || space === undefined || layer === null || layer === undefined) throw new Error('The document has no model space, or no layer 0.');
  let seed = document.header.handleSeed;
  const take = (): number => seed++;

  // Both file formats drop the data of an application id the drawing doesn't register.
  for (const app of [SURVEY_APP, LAYER_APP]) {
    if (!document.appIds.entries().some(({ name }) => name === app)) document.appIds.add(Object.assign(new AppId(app), { handle: take() }));
  }
  const taken = new Set(document.layers.entries().map(({ name }) => name.toLowerCase()));
  const held = labelLayersOf(document);
  for (const label of POINT_LABELS) {
    if (held[label] !== undefined) continue;
    let name = names[label];
    while (taken.has(name.toLowerCase())) name += '_';
    taken.add(name.toLowerCase());
    const made = Object.assign(new Layer(name), { handle: take() });
    markLabelLayer(made, label);
    document.layers.add(made);
  }
  const style: PointLabelStyle = { height: pointLabelHeight(DEFAULT_DRAWING_SCALE), layers: labelLayersOf(document) };
  const block = Object.assign(new BlockRecord(SURVEY_POINT_BLOCK), { handle: take() });
  document.blockRecords.add(block);
  for (const shape of surveyPointShapes({ height: style.height, layers: {} })) block.entities.push(Object.assign(shape, { handle: take(), owner: block, layer }));

  const { add, renumbered, same } = planPointImport(points, 'renumber', {
    held: () => [],
    has: () => false,
    next: (isTaken) => nextNumber(points.at(-1)?.number ?? '', isTaken),
    editable: () => false,
    tolerance: SAME_PLACE,
  });
  const run = add.some(({ code }) => code !== '') ? 1 : null;
  for (const point of add) {
    const insert = Object.assign(surveyPointInsert(point, [point.x, point.y], block, style), { handle: take(), owner: space, layer });
    for (const label of insert.attributes) Object.assign(label, { handle: take(), owner: insert });
    setPointQuality(insert, point.quality ?? null);
    setPointMarks(insert, { run, doubts: point.doubts ?? null });
    space.entities.push(insert);
  }
  document.header.handleSeed = seed;
  return { added: add.length, renumbered, same };
}
