import {
  AppId,
  BlockRecord,
  blockModelSpaceName,
  blockPaperSpaceName,
  CadDocument,
  Layer,
  LineType,
  referenceKey,
  toRecords,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { documentInMemory, drawingInMemory, type CellRecords, type DrawingInMemory } from './drawing-in-memory';

/** The handle of the model space of `surveyHost`'s drawing. */
export const MODEL_SPACE = '1F';

/** The worker's side of an open drawing, for the specs of what it does, and what it did. */
export type SurveyHost = DrawingInMemory;

const ROOT = '1E';

/** The host over a document that is already made (a template, say), for the specs that write the drawing to a file and read it back. */
export const surveyHostOver = documentInMemory;

/** The handle of the paper space of `surveyHostWithSheet`'s drawing: a sheet whose unit is a millimetre, as a sheet with no plot settings is. */
export const PAPER_SPACE = '2F';

/** The same drawing with a sheet beside the model space: a second layout, for the specs of what a command does on a sheet (print spaces round). */
export function surveyHostWithSheet(...layers: string[]): SurveyHost {
  const host = hostFor(layers, true);
  host.view.layoutOwners = [MODEL_SPACE, PAPER_SPACE];
  host.view.sheetOwners = new Set([PAPER_SPACE]);
  return { ...host, freshDocument: async () => host.view.builder.entities([]).document };
}

/** A drawing with the layer 0, the ones named, and nothing in its model space; the host as the worker builds it. */
export function surveyHost(...layers: string[]): SurveyHost {
  return hostFor(layers, false);
}

function hostFor(layers: string[], sheet: boolean): SurveyHost {
  const document = new CadDocument();
  const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
  tables.forEach((table, i) => (table.handle = 1 + i));
  const acad = new AppId('ACAD');
  acad.handle = 0x10;
  document.appIds.add(acad);
  ['0', ...layers].forEach((name, i) => {
    const layer = new Layer(name);
    layer.handle = 0x11 + i;
    document.layers.add(layer);
  });
  ['ByBlock', 'ByLayer', 'Continuous'].forEach((name, i) => {
    const lineType = new LineType(name);
    lineType.handle = 0x1a + i;
    document.lineTypes.add(lineType);
  });
  const model = new BlockRecord(blockModelSpaceName);
  model.handle = Number.parseInt(MODEL_SPACE, 16);
  document.blockRecords.add(model);
  if (sheet) {
    const paper = new BlockRecord(blockPaperSpaceName);
    paper.handle = Number.parseInt(PAPER_SPACE, 16);
    document.blockRecords.add(paper);
  }

  const all = toRecords(document);
  // The dictionary in which a drawing keeps what is of the whole drawing.
  const root: RecordObject = { $t: 'CadDictionary', name: 'Root' };
  return drawingInMemory({ schema: all.schema, document: all.document, records: new Map([...all.records, [ROOT, root]]) }, new Map(), 0x100, [MODEL_SPACE], ROOT);
}

/**
 * The same drawing as it opens again after a save: what the session drew is in the cells now, the shapes of each block record in one
 * of its own, and nothing is an edit any more.
 */
export function reopened(host: SurveyHost): SurveyHost {
  const { head, blocks } = host.view.builder.currentRecords();
  const records = new Map<string, RecordObject>();
  const cells = new Map<string, CellRecords>();
  for (const [handle, record] of [...head.records, ...blocks]) {
    const owner = typeof record['$k'] === 'number' ? referenceKey(record['owner']) : undefined;
    if (owner === undefined) {
      records.set(handle, record);
      continue;
    }
    const name = `${owner}:0:0:0`;
    cells.set(name, [...(cells.get(name) ?? []), [handle, record]]);
  }
  return drawingInMemory({ ...head, records }, cells, host.view.seed.take(), host.view.layoutOwners, host.view.rootHandle);
}
